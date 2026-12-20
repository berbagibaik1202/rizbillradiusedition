import express from 'express';
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';
import pool from '../db.js';
import radiusService from '../radiusService.js';
import { dbDateToISO } from '../utils.js';

const router = express.Router();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PPPoE_SYNC_WORKER_PATH = path.join(__dirname, '../jobs/pppoeSyncWorker.js');
const PPPoE_SYNC_JOB_POLL_INTERVAL_MS = 5000;
const PPPoE_SYNC_JOB_STATUSES = {
    QUEUED: 'queued',
    RUNNING: 'running',
    COMPLETED: 'completed',
    FAILED: 'failed',
};

let pppoeSyncSchedulerStarted = false;
let pppoeSyncWorkerRunning = false;
const isLightweightRuntime = process.env.CPANEL_LIGHTWEIGHT === 'true'
    || process.env.DISABLE_BACKGROUND_SERVICES === 'true'
    || process.env.DISABLE_PPPoE_BACKGROUND_REFRESH === 'true';

const formatPppoeSyncJob = (job) => {
    if (!job) return null;
    return {
        ...job,
        processed_count: Number(job.processed_count || 0),
        progress_percent: Number(job.progress_percent || 0),
        created_at: job.created_at ? dbDateToISO(job.created_at) : null,
        updated_at: job.updated_at ? dbDateToISO(job.updated_at) : null,
        started_at: job.started_at ? dbDateToISO(job.started_at) : null,
        finished_at: job.finished_at ? dbDateToISO(job.finished_at) : null,
    };
};

const getPppoeSyncJobById = async (jobId) => {
    const [rows] = await pool.query(
        'SELECT * FROM pppoe_sync_jobs WHERE id = ? LIMIT 1',
        [jobId]
    );
    return rows.length > 0 ? rows[0] : null;
};

const getActivePppoeSyncJob = async () => {
    try {
        await pool.query(
            `UPDATE pppoe_sync_jobs
             SET status = ?, error_message = ?, message = ?, updated_at = NOW(), finished_at = NOW()
             WHERE status IN (?, ?) AND updated_at < (NOW() - INTERVAL 10 MINUTE)`,
            [
                PPPoE_SYNC_JOB_STATUSES.FAILED,
                'PPPoE sync job timed out.',
                'PPPoE sync job timed out after 10 minutes.',
                PPPoE_SYNC_JOB_STATUSES.QUEUED,
                PPPoE_SYNC_JOB_STATUSES.RUNNING,
            ]
        );
    } catch (_) {}

    const [rows] = await pool.query(
        `SELECT * FROM pppoe_sync_jobs
         WHERE status IN (?, ?)
         ORDER BY created_at DESC
         LIMIT 1`,
        [PPPoE_SYNC_JOB_STATUSES.QUEUED, PPPoE_SYNC_JOB_STATUSES.RUNNING]
    );
    return rows.length > 0 ? rows[0] : null;
};

const getNextQueuedPppoeSyncJob = async () => {
    const [rows] = await pool.query(
        `SELECT * FROM pppoe_sync_jobs
         WHERE status = ?
         ORDER BY created_at ASC
         LIMIT 1`,
        [PPPoE_SYNC_JOB_STATUSES.QUEUED]
    );
    return rows.length > 0 ? rows[0] : null;
};

const createPppoeSyncJob = async () => {
    const id = randomUUID();
    await pool.query(
        `INSERT INTO pppoe_sync_jobs (id, status, processed_count, progress_percent, message)
         VALUES (?, ?, 0, 0, ?)`,
        [id, PPPoE_SYNC_JOB_STATUSES.QUEUED, 'Queued for processing']
    );
    return getPppoeSyncJobById(id);
};

const updatePppoeSyncJob = async (jobId, fields = {}) => {
    const keys = Object.keys(fields);
    if (keys.length === 0) return;

    const assignments = keys.map((key) => `\`${key}\` = ?`).join(', ');
    const values = keys.map((key) => fields[key]);
    values.push(jobId);

    await pool.query(
        `UPDATE pppoe_sync_jobs SET ${assignments} WHERE id = ?`,
        values
    );
};

const claimPppoeSyncJob = async (jobId) => {
    const [result] = await pool.query(
        `UPDATE pppoe_sync_jobs
         SET status = ?, started_at = COALESCE(started_at, NOW()), message = ?, updated_at = NOW()
         WHERE id = ? AND status = ?`,
        [PPPoE_SYNC_JOB_STATUSES.RUNNING, 'PPPoE sync worker starting...', jobId, PPPoE_SYNC_JOB_STATUSES.QUEUED]
    );

    return result.affectedRows > 0;
};

const finalizePppoeSyncJob = async (jobId, status, fields = {}) => {
    await updatePppoeSyncJob(jobId, {
        status,
        progress_percent: status === PPPoE_SYNC_JOB_STATUSES.COMPLETED ? 100 : Number(fields.progress_percent || 0),
        finished_at: fields.finished_at || new Date(),
        updated_at: new Date(),
        ...fields,
    });
};

const launchPppoeSyncWorker = (jobId) => {
    const child = spawn(process.execPath, [PPPoE_SYNC_WORKER_PATH, jobId], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
    });

    child.unref();
    return child;
};

const processPppoeSyncQueue = async () => {
    const nextJob = await getNextQueuedPppoeSyncJob();
    if (!nextJob) {
        return;
    }

    try {
        const claimed = await claimPppoeSyncJob(nextJob.id);
        if (!claimed) {
            return;
        }

        launchPppoeSyncWorker(nextJob.id);
    } catch (error) {
        console.error('[PPPoE Job] Failed to launch sync worker:', error);
        await finalizePppoeSyncJob(nextJob.id, PPPoE_SYNC_JOB_STATUSES.FAILED, {
            error_message: error.message || 'Failed to launch PPPoE sync worker.',
            message: error.message || 'Failed to launch PPPoE sync worker.',
        });
    }
};

export const startPppoeSyncJobScheduler = () => {
    if (isLightweightRuntime) {
        console.warn('[PPPoE Job] PPPoE sync scheduler disabled by runtime flag.');
        return;
    }

    if (pppoeSyncSchedulerStarted) return;
    pppoeSyncSchedulerStarted = true;

    pool.query(
        `UPDATE pppoe_sync_jobs
         SET status = ?, message = ?, updated_at = NOW()
         WHERE status = ?`,
        [PPPoE_SYNC_JOB_STATUSES.QUEUED, 'Recovered after service restart', PPPoE_SYNC_JOB_STATUSES.RUNNING]
    ).catch((error) => {
        console.error('[PPPoE Job] Failed to recover running jobs on startup:', error);
    });

    const tick = () => {
        processPppoeSyncQueue().catch((error) => {
            console.error('[PPPoE Job] Scheduler tick failed:', error);
        });
    };

    tick();
    setInterval(tick, PPPoE_SYNC_JOB_POLL_INTERVAL_MS);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chunkArray = (items, size = 100) => {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size));
    }
    return chunks;
};

const formatActivePppoeUsers = (users) => {
    if (!Array.isArray(users)) return [];
    return users.map(user => ({
        id: user['.id'],
        name: user.name,
        service: user.service,
        callerId: user['caller-id'],
        address: user.address,
        uptime: user.uptime,
    }));
};

// --- PPPoE Active Connections (Live from RADIUS radacct) ---
router.get('/active', async (req, res) => {
    try {
        const activeUsers = await radiusService.getActivePppoeSessions();
        res.json(activeUsers);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to fetch active PPPoE connections.' });
    }
});

router.post('/active/:id/kick', async (req, res) => {
    try {
        const activeId = decodeURIComponent(req.params.id || '');
        await radiusService.kickRadiusSessionById(activeId);

        // Give NAS a moment to send Acct-Stop
        await new Promise(resolve => setTimeout(resolve, 1000));
        const activeUsers = await radiusService.getActivePppoeSessions();
        res.json(activeUsers);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to kick user.' });
    }
});


// --- PPPoE Users (Cached in DB, provisioned in FreeRADIUS) ---

// GET all PPPoE users (automatically merged with live FreeRADIUS radcheck/radusergroup)
router.get('/users', async (req, res) => {
    try {
        const includeActive = ['1', 'true', 'yes'].includes(String(req.query.includeActive || '').toLowerCase());

        const [[dbUsers], [hotspotVoucherRows], [hotspotUserRows]] = await Promise.all([
            pool.query('SELECT id, name, password, service, profile, comment, disabled FROM pppoe_users ORDER BY name ASC'),
            pool.query('SELECT username FROM hotspot_vouchers').catch(() => [[]]),
            pool.query('SELECT name FROM hotspot_users').catch(() => [[]]),
        ]);

        const hotspotSet = new Set([
            ...(hotspotVoucherRows || []).map((r) => String(r?.username || '').trim().toLowerCase()),
            ...(hotspotUserRows || []).map((r) => String(r?.name || '').trim().toLowerCase()),
        ].filter(Boolean));

        const mergedMap = new Map();
        for (const u of dbUsers) {
            const key = String(u.name || '').trim().toLowerCase();
            if (!key) continue;
            mergedMap.set(key, {
                id: String(u.id || u.name),
                name: String(u.name).trim(),
                password: u.password || '',
                service: u.service || 'pppoe',
                profile: u.profile || '',
                comment: u.comment || '',
                disabled: u.disabled === 1 || u.disabled === true,
            });
        }

        // Auto-pull users from FreeRADIUS so manual "Sync with Router" is no longer needed
        let radiusOnline = true;
        try {
            const radiusUsers = await radiusService.listRadiusUsers();
            for (const ru of radiusUsers) {
                const cleanName = String(ru.name || '').trim();
                const key = cleanName.toLowerCase();
                if (!key || hotspotSet.has(key)) continue;

                const existing = mergedMap.get(key);
                if (!existing) {
                    mergedMap.set(key, {
                        id: cleanName,
                        name: cleanName,
                        password: ru.password || '',
                        service: 'pppoe',
                        profile: ru.profile || '',
                        comment: '',
                        disabled: Boolean(ru.disabled),
                        active: Boolean(ru.active),
                    });
                    // Persist newly discovered RADIUS user into local pppoe_users cache
                    await pool.query(
                        `INSERT IGNORE INTO pppoe_users (id, name, password, service, profile, comment, disabled)
                         VALUES (?, ?, ?, 'pppoe', ?, '', ?)`,
                        [cleanName, cleanName, ru.password || '', ru.profile || '', ru.disabled ? 1 : 0]
                    ).catch(() => {});
                } else {
                    if (ru.profile && ru.profile !== 'default') existing.profile = ru.profile;
                    existing.disabled = Boolean(ru.disabled);
                    if (includeActive) existing.active = Boolean(ru.active);
                }
            }
        } catch (radErr) {
            radiusOnline = false;
            console.warn('[PPPoE Users] Auto-fetch from RADIUS failed (serving local DB cache):', radErr.message);
        }

        const resultUsers = Array.from(mergedMap.values()).sort((a, b) => a.name.localeCompare(b.name));

        if (!includeActive) {
            res.setHeader('X-Router-Online', radiusOnline ? 'true' : 'false');
            return res.json(resultUsers);
        }

        const activeConnections = radiusOnline ? await radiusService.getActivePppoeSessions().catch(() => []) : [];
        const activeUsernames = new Set(activeConnections.map((c) => c.name));

        res.setHeader('X-Router-Online', radiusOnline ? 'true' : 'false');
        return res.json(
            resultUsers.map((user) => ({
                ...user,
                active: activeUsernames.has(user.name),
            }))
        );
    } catch (error) {
        console.error("Get PPPoE Users Error:", error);
        res.status(500).json({ message: error.message || 'Failed to fetch PPPoE users.' });
    }
});

// POST a new user (RADIUS and DB)
router.post('/users', async (req, res) => {
    const connection = await pool.getConnection();
    try {
        const username = String(req.body?.name || '').trim();
        const password = String(req.body?.password || '').trim();
        const profile = String(req.body?.profile || '').trim();
        if (!username) {
            return res.status(400).json({ message: 'Username PPPoE wajib diisi.' });
        }

        await connection.beginTransaction();
        await radiusService.syncPppoeUserToRadius({
            username,
            password,
            groupname: profile || undefined,
        });

        const newUser = {
            id: username,
            name: username,
            password,
            service: 'pppoe',
            profile,
            comment: req.body.comment || '',
            disabled: 0,
        };
        await connection.query(
            `INSERT INTO pppoe_users (id, name, password, service, profile, comment, disabled)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                 id = VALUES(id),
                 password = VALUES(password),
                 service = VALUES(service),
                 profile = VALUES(profile),
                 comment = VALUES(comment),
                 disabled = VALUES(disabled)`,
            [newUser.id, newUser.name, newUser.password, newUser.service, newUser.profile, newUser.comment, newUser.disabled]
        );
        await connection.commit();

        const [allUsers] = await pool.query('SELECT * FROM pppoe_users');
        res.status(201).json(allUsers.map(u => ({ ...u, disabled: u.disabled === 1 })));
    } catch (error) {
        await connection.rollback();
        console.error("Add PPPoE User Error:", error);
        res.status(500).json({ message: error.message || 'Failed to add PPPoE user.' });
    } finally {
        connection.release();
    }
});

// PUT update a user (RADIUS and DB)
router.put('/users/:id', async (req, res) => {
    try {
        const [[existing]] = await pool.query('SELECT * FROM pppoe_users WHERE id = ? OR name = ? LIMIT 1', [req.params.id, req.params.id]);
        const oldUsername = existing?.name || req.params.id;
        const { name, password, profile, comment } = req.body;
        const newUsername = String(name || oldUsername).trim();

        if (oldUsername && newUsername && oldUsername !== newUsername) {
            await radiusService.deleteRadiusUser(oldUsername);
        }

        await radiusService.syncPppoeUserToRadius({
            username: newUsername,
            password: password || existing?.password || undefined,
            groupname: profile || existing?.profile || undefined,
        });

        if (profile && existing?.profile && profile !== existing.profile) {
            await radiusService.disconnectRadiusUser(newUsername);
        }

        const fieldsToUpdate = { name: newUsername, profile, comment };
        if (password) fieldsToUpdate.password = password;

        await pool.query('UPDATE pppoe_users SET ? WHERE id = ?', [fieldsToUpdate, existing?.id || req.params.id]);

        const [allUsers] = await pool.query('SELECT * FROM pppoe_users');
        res.json(allUsers.map(u => ({ ...u, disabled: u.disabled === 1 })));
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to update PPPoE user.' });
    }
});

// DELETE a single user (RADIUS and DB)
router.delete('/users/:id', async (req, res) => {
    try {
        const [[existing]] = await pool.query('SELECT name FROM pppoe_users WHERE id = ? OR name = ? LIMIT 1', [req.params.id, req.params.id]);
        const username = existing?.name || req.params.id;
        await radiusService.deleteRadiusUser(username);
        await pool.query('DELETE FROM pppoe_users WHERE id = ? OR name = ?', [req.params.id, username]);

        const [allUsers] = await pool.query('SELECT * FROM pppoe_users');
        res.json(allUsers.map(u => ({ ...u, disabled: u.disabled === 1 })));
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to delete PPPoE user.' });
    }
});


// POST reconnect a user (CoA Disconnect via RADIUS, then refetch from DB)
router.post('/users/:username/reconnect', async (req, res) => {
    try {
        await radiusService.disconnectRadiusUser(req.params.username);
        await new Promise(resolve => setTimeout(resolve, 1500));

        const [dbUsers] = await pool.query('SELECT * FROM pppoe_users');
        const activeConnections = await radiusService.getActivePppoeSessions();
        const activeUsernames = new Set(activeConnections.map(c => c.name));
        const mergedUsers = dbUsers.map(user => ({
            ...user,
            disabled: user.disabled === 1,
            active: activeUsernames.has(user.name)
        }));
        res.json(mergedUsers);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to reconnect user.' });
    }
});


// POST enable/disable a single user (RADIUS and DB)
router.post('/users/:id/:action(enable|disable)', async (req, res) => {
    const { id, action } = req.params;
    try {
        const [[existing]] = await pool.query('SELECT id, name FROM pppoe_users WHERE id = ? OR name = ? LIMIT 1', [id, id]);
        const username = existing?.name || id;
        const isDisabled = action === 'disable';
        if (isDisabled) {
            await radiusService.disableRadiusUser(username);
        } else if (action === 'enable') {
            await radiusService.enableRadiusUser(username);
        } else {
            return res.status(400).json({ message: 'Invalid action.' });
        }
        await pool.query('UPDATE pppoe_users SET disabled = ? WHERE id = ? OR name = ?', [isDisabled ? 1 : 0, existing?.id || id, username]);

        const [allUsers] = await pool.query('SELECT * FROM pppoe_users');
        res.json(allUsers.map(u => ({ ...u, disabled: u.disabled === 1 })));
    } catch (error) {
        res.status(500).json({ message: error.message || `Failed to ${action} user.` });
    }
});


// POST bulk action (enable/disable in RADIUS and DB)
router.post('/users/bulk-action', async (req, res) => {
    const { action, ids } = req.body;
    if (!['enable', 'disable'].includes(action) || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ message: 'A valid action and an array of user IDs are required.' });
    }
    try {
        const isDisabled = action === 'disable';
        const [rows] = await pool.query('SELECT id, name FROM pppoe_users WHERE id IN (?)', [ids]);
        const usernames = rows.length > 0 ? rows.map((r) => r.name) : ids;
        for (const username of usernames) {
            if (isDisabled) {
                await radiusService.disableRadiusUser(username);
            } else {
                await radiusService.enableRadiusUser(username);
            }
        }
        await pool.query('UPDATE pppoe_users SET disabled = ? WHERE id IN (?)', [isDisabled ? 1 : 0, ids]);

        const [allUsers] = await pool.query('SELECT * FROM pppoe_users');
        res.json(allUsers.map(u => ({ ...u, disabled: u.disabled === 1 })));
    } catch (error) {
        res.status(500).json({ message: error.message || `Failed to perform bulk ${action}.` });
    }
});

// POST for bulk-delete users (RADIUS and DB)
router.post('/users/bulk-delete', async (req, res) => {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ message: 'An array of user IDs is required for bulk deletion.' });
    }
    try {
        const [rows] = await pool.query('SELECT id, name FROM pppoe_users WHERE id IN (?)', [ids]);
        const usernames = rows.length > 0 ? rows.map((r) => r.name) : ids;
        for (const username of usernames) {
            await radiusService.deleteRadiusUser(username);
        }
        await pool.query('DELETE FROM pppoe_users WHERE id IN (?)', [ids]);

        const [allUsers] = await pool.query('SELECT * FROM pppoe_users');
        res.json(allUsers.map(u => ({ ...u, disabled: u.disabled === 1 })));
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to perform bulk delete.' });
    }
});

// GET export PPPoE users as MikroTik .rsc script or CSV
router.get('/users/export', async (req, res) => {
    try {
        const format = String(req.query.format || 'rsc').toLowerCase() === 'csv' ? 'csv' : 'rsc';

        const [dbUsers] = await pool.query(
            'SELECT name, password, service, profile, comment, disabled FROM pppoe_users ORDER BY name ASC'
        );

        // Merge with live RADIUS radcheck/radusergroup/radreply so exported passwords, profiles & static IPs are complete
        const mergedMap = new Map();
        for (const u of dbUsers) {
            const key = String(u.name || '').trim().toLowerCase();
            if (!key) continue;
            mergedMap.set(key, {
                name: String(u.name).trim(),
                password: String(u.password || ''),
                service: String(u.service || 'pppoe'),
                profile: String(u.profile || 'default'),
                comment: String(u.comment || ''),
                remoteAddress: '',
                disabled: u.disabled === 1 || u.disabled === true,
            });
        }

        try {
            const rPool = await radiusService.getRadiusPool();
            const [radUsers] = await Promise.all([
                radiusService.listRadiusUsers(),
            ]);
            const [ipRows] = await rPool.query(
                "SELECT username, value FROM radreply WHERE attribute = 'Framed-IP-Address'"
            );
            const ipMap = new Map(ipRows.map((r) => [String(r.username || '').trim().toLowerCase(), String(r.value || '').trim()]));

            for (const ru of radUsers) {
                const key = String(ru.name || '').trim().toLowerCase();
                if (!key) continue;
                const existing = mergedMap.get(key);
                if (existing) {
                    if (!existing.password && ru.password) existing.password = ru.password;
                    if ((!existing.profile || existing.profile === 'default') && ru.profile) existing.profile = ru.profile;
                    if (ru.disabled) existing.disabled = true;
                    if (ipMap.has(key)) existing.remoteAddress = ipMap.get(key);
                } else {
                    mergedMap.set(key, {
                        name: ru.name,
                        password: ru.password || '',
                        service: 'pppoe',
                        profile: ru.profile || 'default',
                        comment: '',
                        remoteAddress: ipMap.get(key) || '',
                        disabled: Boolean(ru.disabled),
                    });
                }
            }
        } catch (radErr) {
            console.warn('[PPPoE Export] RADIUS merge skipped (using local DB):', radErr.message);
        }

        const usersToExport = Array.from(mergedMap.values()).sort((a, b) => a.name.localeCompare(b.name));
        const dateStamp = new Date().toISOString().slice(0, 10);

        if (format === 'csv') {
            const csvText = radiusService.exportPppoeUsersToCsv(usersToExport);
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="pppoe-users-${dateStamp}.csv"`);
            return res.send(csvText);
        }

        const rscText = radiusService.exportPppoeUsersToMikrotikRsc(usersToExport);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="pppoe-users-mikrotik-${dateStamp}.rsc"`);
        return res.send(rscText);
    } catch (error) {
        console.error('[PPPoE Export] Error:', error);
        res.status(500).json({ message: error.message || 'Failed to export PPPoE users.' });
    }
});

// POST preview parsed PPPoE backup (.rsc / CSV / JSON) before importing to RADIUS
router.post('/users/import-preview', async (req, res) => {
    try {
        const { content = '', format = 'auto' } = req.body || {};
        const parsed = radiusService.parseMikrotikPppoeImport(content, format);
        const profiles = Array.from(new Set(parsed.map((u) => u.profile).filter(Boolean))).sort();
        const withoutPassword = parsed.filter((u) => !u.password).length;

        res.json({
            success: true,
            total: parsed.length,
            profiles,
            withoutPassword,
            preview: parsed.slice(0, 50),
        });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message || 'Gagal membaca file backup PPPoE.' });
    }
});

// POST import PPPoE users (.rsc / CSV / JSON) directly into FreeRADIUS + local pppoe_users
router.post('/users/import-radius', async (req, res) => {
    try {
        const {
            content = '',
            format = 'auto',
            defaultProfile = '',
            skipExisting = false,
            autoCreateProfiles = true,
        } = req.body || {};

        const parsed = radiusService.parseMikrotikPppoeImport(content, format);
        if (parsed.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Tidak ada user PPPoE yang ditemukan dari data backup. Pastikan format .rsc, CSV, atau JSON benar.',
            });
        }

        await radiusService.ensureRadiusSchema();

        const [existingRows] = await pool.query('SELECT name FROM pppoe_users');
        const existingSet = new Set(existingRows.map((r) => String(r.name || '').trim().toLowerCase()));

        if (autoCreateProfiles) {
            const existingProfiles = await radiusService.listRadiusProfiles().catch(() => []);
            const existingProfileSet = new Set(existingProfiles.map((p) => String(p.name || '').trim().toLowerCase()));
            const neededProfiles = Array.from(new Set(
                parsed.map((u) => u.profile || defaultProfile || 'default').filter(Boolean)
            ));
            for (const prof of neededProfiles) {
                if (!existingProfileSet.has(prof.toLowerCase())) {
                    await radiusService.upsertRadiusProfile({ name: prof });
                    existingProfileSet.add(prof.toLowerCase());
                }
            }
        }

        let imported = 0;
        let skipped = 0;
        let failed = 0;
        const errors = [];

        for (const item of parsed) {
            const lowerName = item.name.toLowerCase();
            if (skipExisting && existingSet.has(lowerName)) {
                skipped += 1;
                continue;
            }

            const targetProfile = item.profile || String(defaultProfile || '').trim() || 'default';
            try {
                await radiusService.syncPppoeUserToRadius({
                    username: item.name,
                    password: item.password || undefined,
                    groupname: targetProfile || undefined,
                    framedIp: item.remoteAddress || null,
                });

                if (item.disabled) {
                    await radiusService.disableRadiusUser(item.name);
                } else {
                    await radiusService.enableRadiusUser(item.name);
                }

                await pool.query(
                    `INSERT INTO pppoe_users (id, name, password, service, profile, comment, disabled)
                     VALUES (?, ?, ?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE
                         password = IF(VALUES(password) <> '', VALUES(password), password),
                         service = VALUES(service),
                         profile = IF(VALUES(profile) <> '', VALUES(profile), profile),
                         comment = IF(VALUES(comment) <> '', VALUES(comment), comment),
                         disabled = VALUES(disabled)`,
                    [item.name, item.name, item.password || '', item.service || 'pppoe', targetProfile, item.comment || '', item.disabled ? 1 : 0]
                );

                existingSet.add(lowerName);
                imported += 1;
            } catch (err) {
                failed += 1;
                if (errors.length < 20) {
                    errors.push(`${item.name}: ${err.message}`);
                }
            }
        }

        res.json({
            success: true,
            totalParsed: parsed.length,
            imported,
            skipped,
            failed,
            errors,
            message: `Import selesai: ${imported} berhasil masuk ke RADIUS, ${skipped} dilewati, ${failed} gagal.`,
        });
    } catch (error) {
        console.error('[PPPoE Import RADIUS] Error:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal mengimport PPPoE user ke RADIUS.' });
    }
});

// --- Sync (The core of the new logic) ---
router.get('/sync/jobs/active', async (req, res) => {
    try {
        const job = await getActivePppoeSyncJob();
        if (!job) {
            return res.json({ success: true, job: null });
        }

        return res.json({ success: true, job: formatPppoeSyncJob(job) });
    } catch (error) {
        console.error('[PPPoE Sync] Error fetching active job:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch active PPPoE sync job.',
        });
    }
});

router.get('/sync/jobs/:jobId', async (req, res) => {
    try {
        const job = await getPppoeSyncJobById(req.params.jobId);
        if (!job) {
            return res.status(404).json({
                success: false,
                message: 'PPPoE sync job not found.',
            });
        }

        return res.json({ success: true, job: formatPppoeSyncJob(job) });
    } catch (error) {
        console.error('[PPPoE Sync] Error fetching job status:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch PPPoE sync job status.',
        });
    }
});

router.post('/sync', async (req, res) => {
    console.log('[PPPoE Sync] Enqueue sync job request...');
    try {
        const activeJob = await getActivePppoeSyncJob();
        if (activeJob) {
            return res.status(200).json({
                success: true,
                started: false,
                message: 'PPPoE sync job is already running.',
                job: formatPppoeSyncJob(activeJob),
            });
        }

        const job = await createPppoeSyncJob();

        setImmediate(() => {
            processPppoeSyncQueue().catch((err) => {
                console.error('[PPPoE Sync] Error while starting queued job:', err);
            });
        });

        return res.status(202).json({
            success: true,
            started: true,
            message: 'PPPoE sync job queued and will run in the background.',
            job: formatPppoeSyncJob(job),
        });
    } catch (error) {
        console.error('[PPPoE Sync] Fatal error while enqueueing sync job:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to enqueue PPPoE sync job.',
        });
    }
});

const runPppoeSyncJob = async () => {
    throw new Error('PPPoE sync execution has been moved to backend/jobs/pppoeSyncWorker.js.');
};

// --- PPPoE Profiles (Managed via RADIUS radgroupreply, excluding Hotspot profiles) ---
const listPppoeOnlyProfiles = async () => {
    const [profiles, [hotspotRows]] = await Promise.all([
        radiusService.listRadiusProfiles(),
        pool.query('SELECT name FROM hotspot_profiles').catch(() => [[]]),
    ]);
    const hotspotSet = new Set(
        (hotspotRows || []).map((r) => String(r?.name || '').trim().toLowerCase()).filter(Boolean)
    );
    return profiles.filter((p) => !hotspotSet.has(String(p?.name || '').trim().toLowerCase()));
};

router.get('/profiles', async (req, res) => {
    try {
        const profiles = await listPppoeOnlyProfiles();
        res.json(profiles);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to fetch PPPoE profiles.' });
    }
});

router.post('/profiles', async (req, res) => {
    try {
        await radiusService.upsertRadiusProfile(req.body || {});
        res.status(201).json(await listPppoeOnlyProfiles());
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.put('/profiles/:id', async (req, res) => {
    try {
        const oldName = decodeURIComponent(req.params.id || '').trim();
        const nextName = String(req.body?.name || oldName).trim();
        if (oldName && nextName && oldName !== nextName) {
            await radiusService.deleteRadiusProfile(oldName);
        }
        await radiusService.upsertRadiusProfile({ ...(req.body || {}), name: nextName });
        res.json(await listPppoeOnlyProfiles());
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.delete('/profiles/:id', async (req, res) => {
    try {
        const name = decodeURIComponent(req.params.id || '').trim();
        await radiusService.deleteRadiusProfile(name);
        res.json(await listPppoeOnlyProfiles());
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// --- Dynamic RADIUS IP Pools (FreeRADIUS sqlippool / radippool) ---
router.get('/ip-pools', async (req, res) => {
    try {
        const pools = await radiusService.listRadiusIpPools();
        res.json(pools);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Gagal memuat RADIUS IP Pool.' });
    }
});

router.post('/ip-pools', async (req, res) => {
    try {
        const { poolName, startIp, endIp, replace } = req.body || {};
        await radiusService.createRadiusIpPool({ poolName, startIp, endIp, replace: Boolean(replace) });
        res.status(201).json(await radiusService.listRadiusIpPools());
    } catch (error) {
        res.status(400).json({ message: error.message || 'Gagal membuat RADIUS IP Pool.' });
    }
});

router.post('/ip-pools/:poolName/release', async (req, res) => {
    try {
        const poolName = decodeURIComponent(req.params.poolName || '').trim();
        const result = await radiusService.releaseRadiusIpPoolLeases(poolName);
        const pools = await radiusService.listRadiusIpPools();
        res.json({ success: true, ...result, pools });
    } catch (error) {
        res.status(400).json({ message: error.message || 'Gagal melepaskan lease IP Pool.' });
    }
});

router.delete('/ip-pools/:poolName', async (req, res) => {
    try {
        const poolName = decodeURIComponent(req.params.poolName || '').trim();
        await radiusService.deleteRadiusIpPool(poolName);
        res.json(await radiusService.listRadiusIpPools());
    } catch (error) {
        res.status(500).json({ message: error.message || 'Gagal menghapus RADIUS IP Pool.' });
    }
});


export default router;
