import express from 'express';
import pool from '../db.js';
import { getSettings } from '../utils.js';
import radiusService from '../radiusService.js';
import { runSoftReminderSync } from '../cronJobs.js';

const router = express.Router();

const requireAdmin = (req, res, next) => {
    if (req.user?.role !== 'admin') {
        return res.status(403).json({ message: 'Forbidden: Admin access required.' });
    }
    next();
};

router.use(requireAdmin);

// GET /api/radius/runtime-info - Report active UDP RADIUS ports for this instance
router.get('/runtime-info', async (req, res) => {
    const info = radiusService.getLocalRadiusPorts();
    res.json({ success: true, ...info });
});

// POST /api/radius/test-connection
router.post('/test-connection', async (req, res) => {
    try {
        const overrideSettings = req.body?.radiusSettings || null;
        const result = await radiusService.testRadiusConnection(overrideSettings);
        res.json({
            ...result,
            message: result.schemaReady
                ? `Koneksi RADIUS DB berhasil! (${result.nasCount} NAS, ${result.userCount} user, ${result.activeSessions} sesi aktif)`
                : 'Koneksi RADIUS DB berhasil, tetapi tabel FreeRADIUS belum lengkap. Klik "Inisialisasi Skema RADIUS".',
        });
    } catch (error) {
        console.error('[RADIUS API] Test connection failed:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal terhubung ke RADIUS DB.' });
    }
});

// POST /api/radius/init-schema
router.post('/init-schema', async (req, res) => {
    try {
        const overrideSettings = req.body?.radiusSettings || null;
        const result = await radiusService.ensureRadiusSchema(overrideSettings);
        await radiusService.ensureIsolirGroup(overrideSettings);
        res.json({
            success: true,
            ...result,
            message: 'Skema database FreeRADIUS & grup ISOLIR berhasil diinisialisasi.',
        });
    } catch (error) {
        console.error('[RADIUS API] Init schema failed:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal membuat skema RADIUS.' });
    }
});

// GET /api/radius/nas - List all NAS routers
router.get('/nas', async (req, res) => {
    try {
        const nasList = await radiusService.listNas();
        res.json({ success: true, nas: nasList });
    } catch (error) {
        console.error('[RADIUS API] Failed listing NAS:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal memuat daftar NAS.' });
    }
});

// POST /api/radius/nas - Create or update NAS router & return ROS v6/v7 setup scripts
router.post('/nas', async (req, res) => {
    try {
        const nas = await radiusService.upsertNas(req.body || {});
        const settings = await getSettings();
        const cfg = radiusService.normalizeRadiusSettings(settings?.radius);
        const radiusServerIp = String(req.body?.radiusServerIp || settings?.app?.baseUrl?.replace(/^https?:\/\//, '').replace(/[:/].*$/, '') || '<IP-SERVER-RADIUS>').trim();
        const scripts = radiusService.generateMikrotikRadiusScriptsBundle({
            radiusServerIp,
            radiusSecret: nas.secret,
            nasIp: nas.nasname,
            coaPort: nas.ports || cfg.defaultCoaPort,
            isolirProfileName: cfg.isolirProfileName,
            isolirPoolName: cfg.isolirPoolName,
            isolirAddressList: cfg.isolirAddressList,
            isolirRateLimit: cfg.isolirRateLimit,
            isolirRedirectHost: cfg.isolirRedirectUrl || settings?.app?.baseUrl?.replace(/^https?:\/\//, '').replace(/\/.*$/, '') || '<IP-BILLING>',
        });
        res.status(201).json({ success: true, nas, scripts, message: `NAS ${nas.nasname} berhasil disimpan.` });
    } catch (error) {
        console.error('[RADIUS API] Failed saving NAS:', error);
        res.status(400).json({ success: false, message: error.message || 'Gagal menyimpan NAS.' });
    }
});

// PUT /api/radius/nas/:id - Update NAS router
router.put('/nas/:id', async (req, res) => {
    try {
        const nas = await radiusService.upsertNas({ ...(req.body || {}), id: Number(req.params.id) });
        res.json({ success: true, nas, message: `NAS ${nas.nasname} berhasil diperbarui.` });
    } catch (error) {
        console.error('[RADIUS API] Failed updating NAS:', error);
        res.status(400).json({ success: false, message: error.message || 'Gagal memperbarui NAS.' });
    }
});

// DELETE /api/radius/nas/:id - Delete NAS router
router.delete('/nas/:id', async (req, res) => {
    try {
        await radiusService.deleteNas(Number(req.params.id));
        res.json({ success: true, message: 'NAS berhasil dihapus.' });
    } catch (error) {
        console.error('[RADIUS API] Failed deleting NAS:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal menghapus NAS.' });
    }
});

// POST /api/radius/sync-all - Sync isolir group, packages, and PPPoE customers to RADIUS
router.post('/sync-all', async (req, res) => {
    try {
        const settings = await getSettings();
        const cfg = radiusService.normalizeRadiusSettings(settings?.radius);
        await radiusService.ensureRadiusSchema(cfg);
        await radiusService.ensureIsolirGroup(cfg);

        const [packages] = await pool.query('SELECT id, name, speed, pppoeProfile FROM packages');
        let syncedPackages = 0;
        for (const pkg of packages) {
            await radiusService.syncPackageToRadius(pkg, cfg);
            syncedPackages += 1;
        }

        const [customers] = await pool.query(`
            SELECT c.id, c.status, c.pppoeUsername, p.name AS packageName, p.pppoeProfile,
                   pu.password AS pppoePassword
            FROM customers c
            LEFT JOIN packages p ON c.packageId = p.id
            LEFT JOIN pppoe_users pu ON pu.name = c.pppoeUsername
            WHERE c.pppoeUsername IS NOT NULL AND TRIM(c.pppoeUsername) <> ''
        `);

        let syncedCustomers = 0;
        const syncedUsernames = new Set();
        for (const cust of customers) {
            const statusLower = String(cust.status || '').trim().toLowerCase();
            const isSuspended = statusLower === 'suspended';
            const isInactive = statusLower === 'inactive';
            const groupname = isSuspended
                ? cfg.isolirGroupName
                : String(cust.pppoeProfile || cust.packageName || '').trim();

            await radiusService.syncPppoeUserToRadius({
                username: cust.pppoeUsername,
                password: cust.pppoePassword || null,
                groupname: groupname || null,
            }, cfg);

            if (isInactive) {
                await radiusService.disableRadiusUser(cust.pppoeUsername, cfg);
            } else {
                await radiusService.enableRadiusUser(cust.pppoeUsername, cfg);
            }
            syncedUsernames.add(String(cust.pppoeUsername).trim().toLowerCase());
            syncedCustomers += 1;
        }

        // Also sync standalone users in pppoe_users that are not yet linked to a customer
        const [standaloneUsers] = await pool.query(
            "SELECT name, password, profile, disabled FROM pppoe_users WHERE name IS NOT NULL AND TRIM(name) <> ''"
        );
        let syncedStandalone = 0;
        for (const u of standaloneUsers) {
            const cleanName = String(u.name || '').trim();
            if (!cleanName || syncedUsernames.has(cleanName.toLowerCase())) continue;
            await radiusService.syncPppoeUserToRadius({
                username: cleanName,
                password: u.password || null,
                groupname: String(u.profile || '').trim() || null,
            }, cfg);
            if (u.disabled === 1 || u.disabled === true) {
                await radiusService.disableRadiusUser(cleanName, cfg);
            } else {
                await radiusService.enableRadiusUser(cleanName, cfg);
            }
            syncedStandalone += 1;
        }

        const totalSyncedUsers = syncedCustomers + syncedStandalone;
        res.json({
            success: true,
            syncedPackages,
            syncedCustomers,
            syncedStandalone,
            message: `Sinkronisasi RADIUS selesai: ${syncedPackages} paket & ${totalSyncedUsers} user PPPoE (${syncedCustomers} pelanggan + ${syncedStandalone} user PPPoE) berhasil disinkronkan.`,
        });
    } catch (error) {
        console.error('[RADIUS API] Sync-all failed:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal sinkronisasi ke RADIUS.' });
    }
});

// GET /api/radius/sessions - Active online sessions from radacct
router.get('/sessions', async (req, res) => {
    try {
        const nasIp = typeof req.query.nasIp === 'string' && req.query.nasIp.trim() ? req.query.nasIp.trim() : null;
        const sessions = await radiusService.getActiveRadiusSessions({ nasIp });
        res.json({ success: true, sessions });
    } catch (error) {
        console.error('[RADIUS API] Failed loading sessions:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal memuat sesi aktif RADIUS.' });
    }
});

// POST /api/radius/sessions/disconnect - CoA Disconnect user
router.post('/sessions/disconnect', async (req, res) => {
    try {
        const username = String(req.body?.username || '').trim();
        if (!username) {
            return res.status(400).json({ success: false, message: 'Username wajib diisi.' });
        }
        const results = await radiusService.disconnectRadiusUser(username);
        const anySuccess = results.some((r) => r.success);
        res.json({
            success: anySuccess,
            results,
            message: anySuccess
                ? `CoA Disconnect berhasil dikirim untuk ${username}.`
                : `CoA Disconnect dikirim ke ${results.length} NAS, namun belum menerima ACK (cek port 3799 & secret NAS).`,
        });
    } catch (error) {
        console.error('[RADIUS API] CoA Disconnect failed:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal mengirim CoA Disconnect.' });
    }
});

// POST /api/radius/vouchers/generate - Create Hotspot vouchers directly in RADIUS
router.post('/vouchers/generate', async (req, res) => {
    try {
        const {
            count = 1,
            prefix = 'VC',
            rateLimit = '',
            sessionTimeoutSec = 3600,
            groupname = '',
        } = req.body || {};

        const qty = Math.max(1, Math.min(100, Number(count) || 1));
        const created = [];
        for (let i = 0; i < qty; i += 1) {
            const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
            const code = `${String(prefix || 'VC').trim()}${rand}`;
            await radiusService.syncHotspotVoucherToRadius({
                username: code,
                password: code,
                rateLimit: rateLimit || null,
                sessionTimeoutSec: Number(sessionTimeoutSec) || null,
                groupname: groupname || null,
            });
            created.push({ username: code, password: code });
        }

        res.status(201).json({
            success: true,
            vouchers: created,
            message: `${created.length} voucher Hotspot berhasil dibuat di RADIUS.`,
        });
    } catch (error) {
        console.error('[RADIUS API] Generate hotspot vouchers failed:', error);
        res.status(500).json({ success: false, message: error.message || 'Gagal membuat voucher Hotspot di RADIUS.' });
    }
});

// GET /api/radius/mikrotik-script - Generate copy-paste RouterOS v6 & v7 RADIUS setup scripts
router.get('/mikrotik-script', async (req, res) => {
    try {
        const settings = await getSettings();
        const cfg = radiusService.normalizeRadiusSettings(settings?.radius);
        const localPorts = radiusService.getLocalRadiusPorts();
        const authPort = Number(req.query.authPort || localPorts.authPort) || localPorts.authPort;
        const acctPort = Number(req.query.acctPort || localPorts.acctPort) || localPorts.acctPort;
        const coaPort = Number(req.query.coaPort || cfg.defaultCoaPort) || cfg.defaultCoaPort;
        const isIpv4 = (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(v || '').trim());
        const baseHost = String(settings?.app?.baseUrl || '').replace(/^https?:\/\//i, '').replace(/[:/].*$/, '').trim();
        const vpnGw = String(settings?.vpn?.wireguardGatewayIp || '').trim();
        const vpnPub = String(settings?.vpn?.serverAddress || '').trim();
        const rawRadiusIp = String(req.query.radiusServerIp || '').trim();
        const resolvedRadiusIp = isIpv4(rawRadiusIp)
            ? rawRadiusIp
            : (isIpv4(vpnGw) ? vpnGw : (isIpv4(vpnPub) ? vpnPub : (rawRadiusIp || baseHost || '<IP-SERVER-RADIUS>')));
        const resolvedIsolirHost = cfg.isolirRedirectUrl
            || (isIpv4(vpnPub) ? vpnPub : (isIpv4(vpnGw) ? vpnGw : (baseHost || '<IP-BILLING>')));

        const bundle = radiusService.generateMikrotikRadiusScriptsBundle({
            radiusServerIp: resolvedRadiusIp,
            radiusSecret: String(req.query.radiusSecret || '<SECRET-NAS>').trim(),
            nasIp: String(req.query.nasIp || '').trim(),
            authPort,
            acctPort,
            coaPort,
            isolirProfileName: cfg.isolirProfileName,
            isolirPoolName: cfg.isolirPoolName,
            isolirAddressList: cfg.isolirAddressList,
            isolirRateLimit: cfg.isolirRateLimit,
            isolirRedirectHost: resolvedIsolirHost,
        });
        res.json({
            success: true,
            script: bundle.ros7,
            ros6: bundle.ros6,
            ros7: bundle.ros7,
            authPort: bundle.authPort,
            acctPort: bundle.acctPort,
            coaPort: bundle.coaPort,
            isCustomPort: bundle.isCustomPort,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal membuat script MikroTik.' });
    }
});

// GET /api/radius/soft-reminder/status - Active count & ROS v6/v7 script bundle
router.get('/soft-reminder/status', async (req, res) => {
    try {
        const settings = await getSettings();
        const cfg = radiusService.normalizeRadiusSettings(settings?.radius);
        const baseUrl = String(settings?.app?.baseUrl || '').replace(/\/+$/, '');
        const reminderUrl = baseUrl
            ? `${baseUrl}/#unpaid-reminder`
            : 'https://billing.domainanda.com/#unpaid-reminder';

        const activeUsernames = await radiusService.listSoftReminderActiveUsernames(cfg).catch(() => []);
        const scripts = radiusService.generateMikrotikSoftReminderScriptsBundle({
            reminderUrl,
            addressList: cfg.softReminderAddressList,
            intervalHours: cfg.softReminderIntervalHours,
        });

        res.json({
            success: true,
            enabled: cfg.softReminderEnabled,
            activeCount: activeUsernames.length,
            activeUsernames,
            reminderUrl,
            ros6: scripts.ros6,
            ros7: scripts.ros7,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal memuat status Soft Reminder.' });
    }
});

// POST /api/radius/soft-reminder/sync - Manually run Soft Reminder sync right now
router.post('/soft-reminder/sync', async (req, res) => {
    try {
        const result = await runSoftReminderSync();
        res.json({
            success: true,
            ...result,
            message: result.enabled
                ? `Soft Reminder selesai: ${result.activeCount} pelanggan aktif dalam pengingat (${result.taggedCount} baru ditandai, ${result.clearedCount} dibersihkan).`
                : `Soft Reminder nonaktif: ${result.clearedCount} pelanggan dibersihkan dari pengingat.`,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal menjalankan sync Soft Reminder.' });
    }
});

export default router;
