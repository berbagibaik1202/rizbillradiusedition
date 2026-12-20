import express from 'express';
import pool from '../db.js';
import radiusService from '../radiusService.js';
import { v4 as uuidv4 } from 'uuid';
import { dbDateToISO, toMySQLDatetime, getSettings } from '../utils.js';

const router = express.Router();

const fetchHotspotUsersWithActiveStatus = async () => {
    const [[dbUsers], [vouchers], activeConnections] = await Promise.all([
        pool.query('SELECT id, name, password, profile, comment, disabled FROM hotspot_users ORDER BY name ASC'),
        pool.query('SELECT id, username, password, profile, status FROM hotspot_vouchers ORDER BY created_at DESC'),
        radiusService.getActiveHotspotSessions().catch(() => []),
    ]);

    const activeUsernames = new Set(activeConnections.map((c) => c.user));
    const userMap = new Map();

    for (const u of dbUsers) {
        userMap.set(u.name, {
            id: String(u.id || u.name),
            name: u.name,
            password: u.password || '',
            profile: u.profile || '',
            comment: u.comment || '',
            disabled: u.disabled === 1 || u.disabled === true,
            active: activeUsernames.has(u.name),
        });
    }

    for (const v of vouchers) {
        if (!userMap.has(v.username)) {
            userMap.set(v.username, {
                id: String(v.username),
                name: v.username,
                password: v.password || '',
                profile: v.profile || '',
                comment: `Voucher (${v.status})`,
                disabled: v.status === 'expired',
                active: activeUsernames.has(v.username),
            });
        }
    }

    return Array.from(userMap.values());
};

// --- Hotspot Users ---
router.get('/users', async (req, res) => {
    try {
        const users = await fetchHotspotUsersWithActiveStatus();
        res.setHeader('X-Router-Online', 'true').json(users);
    } catch (error) {
        console.error('[Hotspot Users] Unexpected error:', error);
        res.setHeader('X-Router-Online', 'false').status(200).json([]);
    }
});

router.post('/users/bulk-delete', async (req, res) => {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ message: 'An array of user IDs is required.' });
    }

    try {
        const [dbRows] = await pool.query('SELECT id, name FROM hotspot_users WHERE id IN (?) OR name IN (?)', [ids, ids]);
        const usernames = new Set(ids.map((x) => String(x)));
        for (const r of dbRows) {
            if (r.name) usernames.add(String(r.name));
        }

        for (const username of usernames) {
            await radiusService.deleteRadiusUser(username);
        }

        await pool.query('DELETE FROM hotspot_users WHERE id IN (?) OR name IN (?)', [ids, Array.from(usernames)]);
        await pool.query('DELETE FROM hotspot_vouchers WHERE username IN (?)', [Array.from(usernames)]);

        const users = await fetchHotspotUsersWithActiveStatus();
        res.json(users);
    } catch (error) {
        console.error('Hotspot Bulk Delete Error:', error);
        res.status(500).json({ message: error.message || 'Failed to perform bulk delete.' });
    }
});

router.post('/users/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    try {
        const [[existing]] = await pool.query('SELECT id, name FROM hotspot_users WHERE id = ? OR name = ? LIMIT 1', [id, id]);
        const username = existing?.name || id;

        if (action === 'enable') {
            await radiusService.enableRadiusUser(username);
            await pool.query('UPDATE hotspot_users SET disabled = 0 WHERE id = ? OR name = ?', [id, username]);
        } else if (action === 'disable') {
            await radiusService.disableRadiusUser(username);
            await pool.query('UPDATE hotspot_users SET disabled = 1 WHERE id = ? OR name = ?', [id, username]);
        } else {
            return res.status(400).json({ message: 'Invalid action.' });
        }

        const users = await fetchHotspotUsersWithActiveStatus();
        res.json(users);
    } catch (error) {
        res.status(500).json({ message: error.message || `Failed to ${action} user.` });
    }
});

// --- Hotspot Profiles ---
router.get('/profiles', async (req, res) => {
    try {
        const [profiles] = await pool.query(`
            SELECT 
                COALESCE(MAX(hp.id), '') as id, 
                hp.name, 
                COALESCE(MAX(hp.rateLimit), '') as rateLimit, 
                COALESCE(MAX(hp.sharedUsers), 1) as sharedUsers, 
                COALESCE(MAX(hp.price), 0) as price, 
                COALESCE(MAX(hp.sellingPrice), 0) as sellingPrice, 
                MAX(hp.duration_minutes) as duration_minutes, 
                COUNT(hu.id) as userCount 
            FROM hotspot_profiles hp 
            LEFT JOIN hotspot_users hu ON hp.name = hu.profile 
            GROUP BY hp.name
            ORDER BY hp.name
        `);
        res.json(profiles);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to fetch Hotspot profiles from database.' });
    }
});

// Sync all Hotspot profiles in DB to FreeRADIUS radgroupreply/radgroupcheck
router.post('/profiles/sync', async (req, res) => {
    try {
        const [dbProfiles] = await pool.query('SELECT * FROM hotspot_profiles ORDER BY name ASC');
        for (const profile of dbProfiles) {
            await radiusService.syncHotspotProfileToRadius({
                name: profile.name,
                rateLimit: profile.rateLimit,
                sharedUsers: profile.sharedUsers,
                sessionTimeout: profile.duration_minutes ? Number(profile.duration_minutes) * 60 : null,
            });
        }

        const [profiles] = await pool.query(`
            SELECT 
                COALESCE(MAX(hp.id), '') as id, 
                hp.name, 
                COALESCE(MAX(hp.rateLimit), '') as rateLimit, 
                COALESCE(MAX(hp.sharedUsers), 1) as sharedUsers, 
                COALESCE(MAX(hp.price), 0) as price, 
                COALESCE(MAX(hp.sellingPrice), 0) as sellingPrice, 
                MAX(hp.duration_minutes) as duration_minutes, 
                COUNT(hu.id) as userCount 
            FROM hotspot_profiles hp 
            LEFT JOIN hotspot_users hu ON hp.name = hu.profile 
            GROUP BY hp.name
            ORDER BY hp.name
        `);
        res.json(profiles);
    } catch (error) {
        console.error('Hotspot Profile Sync Error:', error);
        res.status(500).json({ message: error.message || 'Failed to sync profiles to RADIUS.' });
    }
});

router.post('/profiles', async (req, res) => {
    try {
        const { name, rateLimit, sharedUsers, price, sellingPrice, duration_minutes } = req.body;
        const cleanName = String(name || '').trim();
        if (!cleanName) {
            return res.status(400).json({ message: 'Nama profile hotspot wajib diisi.' });
        }

        await radiusService.syncHotspotProfileToRadius({
            name: cleanName,
            rateLimit: rateLimit || '',
            sharedUsers: sharedUsers || 1,
            sessionTimeout: duration_minutes ? Number(duration_minutes) * 60 : null,
        });

        await pool.query('DELETE FROM hotspot_profiles WHERE name = ?', [cleanName]);
        await pool.query(
            'INSERT INTO hotspot_profiles (id, name, rateLimit, sharedUsers, price, sellingPrice, duration_minutes) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [cleanName, cleanName, rateLimit || '', sharedUsers || 1, price || 0, sellingPrice || 0, duration_minutes || null]
        );
        res.status(201).json({ success: true });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.put('/profiles/:id', async (req, res) => {
    try {
        const key = decodeURIComponent(req.params.id || '').trim();
        const [[existing]] = await pool.query('SELECT * FROM hotspot_profiles WHERE id = ? OR name = ? LIMIT 1', [key, key]);
        if (!existing) {
            return res.status(404).json({ message: 'Profile not found.' });
        }

        const { name, price, sellingPrice, rateLimit, sharedUsers, duration_minutes } = req.body;
        const nextName = String(name || existing.name).trim();

        if (nextName !== existing.name) {
            await radiusService.deleteRadiusProfile(existing.name);
        }

        await radiusService.syncHotspotProfileToRadius({
            name: nextName,
            rateLimit: rateLimit || '',
            sharedUsers: sharedUsers || 1,
            sessionTimeout: duration_minutes ? Number(duration_minutes) * 60 : null,
        });

        await pool.query(
            'UPDATE hotspot_profiles SET id = ?, name = ?, price = ?, sellingPrice = ?, rateLimit = ?, sharedUsers = ?, duration_minutes = ? WHERE name = ?',
            [nextName, nextName, price || 0, sellingPrice || 0, rateLimit || '', sharedUsers || 1, duration_minutes || null, existing.name]
        );

        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.delete('/profiles/:id', async (req, res) => {
    try {
        const key = decodeURIComponent(req.params.id || '').trim();
        const [[existing]] = await pool.query('SELECT * FROM hotspot_profiles WHERE id = ? OR name = ? LIMIT 1', [key, key]);
        const targetName = existing?.name || key;

        await radiusService.deleteRadiusProfile(targetName);
        await pool.query('DELETE FROM hotspot_profiles WHERE id = ? OR name = ?', [key, targetName]);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// --- Hotspot Active Users (Live from RADIUS radacct) ---
router.get('/active', async (req, res) => {
    try {
        const activeUsers = await radiusService.getActiveHotspotSessions();
        res.json(activeUsers);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to fetch active users.' });
    }
});

router.post('/active/:id/kick', async (req, res) => {
    try {
        const activeId = decodeURIComponent(req.params.id || '');
        await radiusService.kickRadiusSessionById(activeId);
        await new Promise(resolve => setTimeout(resolve, 1000));
        const activeUsers = await radiusService.getActiveHotspotSessions();
        res.json(activeUsers);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Failed to kick user.' });
    }
});

// --- Hotspot Vouchers ---
router.get('/vouchers', async (req, res) => {
    try {
        const [vouchersFromDb] = await pool.query('SELECT * FROM hotspot_vouchers ORDER BY created_at DESC');
        const formattedVouchers = vouchersFromDb.map(voucher => ({
            ...voucher,
            created_at: dbDateToISO(voucher.created_at),
            first_used_at: dbDateToISO(voucher.first_used_at),
            expires_at: dbDateToISO(voucher.expires_at),
            active: false,
            uptime: null,
            totalUptime: null,
        }));
        res.json(formattedVouchers);
    } catch (error) {
        console.error("Error fetching hotspot vouchers:", error);
        res.status(500).json({ message: error.message || 'Failed to fetch vouchers.' });
    }
});

router.get('/vouchers/live-status', async (req, res) => {
    try {
        const activeConnections = await radiusService.getActiveHotspotSessions().catch(() => []);
        const rPool = await radiusService.getRadiusPool();
        const [uptimeRows] = await rPool.query(
            'SELECT username, COALESCE(SUM(acctsessiontime), 0) AS totalSec FROM radacct GROUP BY username'
        ).catch(() => [[]]);

        const liveDataMap = {};
        for (const row of uptimeRows) {
            if (!row?.username) continue;
            liveDataMap[row.username] = {
                totalUptime: radiusService.formatUptimeSeconds(row.totalSec),
                active: false,
                uptime: null,
            };
        }
        for (const activeUser of activeConnections) {
            if (!liveDataMap[activeUser.user]) liveDataMap[activeUser.user] = {};
            liveDataMap[activeUser.user].active = true;
            liveDataMap[activeUser.user].uptime = activeUser.uptime;
        }

        const [vouchersFromDb] = await pool.query('SELECT * FROM hotspot_vouchers ORDER BY created_at DESC');
        const settings = await getSettings();
        const timezone = settings.app.timezone;

        const mergedVouchers = [];
        for (const voucher of vouchersFromDb) {
            const liveData = liveDataMap[voucher.username];
            let updatedVoucher = { ...voucher };

            if (liveData?.active && voucher.status === 'new' && !voucher.first_used_at) {
                console.log(`[Live Status Sync] Activating voucher ${voucher.username} from RADIUS accounting.`);
                const now = new Date();
                const expiresAt = new Date(now.getTime() + voucher.duration_minutes * 60000);
                const nowStr = toMySQLDatetime(now, timezone);
                const expiresAtStr = toMySQLDatetime(expiresAt, timezone);

                await pool.query(
                    "UPDATE hotspot_vouchers SET status = 'active', first_used_at = ?, expires_at = ? WHERE id = ?",
                    [nowStr, expiresAtStr, voucher.id]
                );

                updatedVoucher.status = 'active';
                updatedVoucher.first_used_at = nowStr;
                updatedVoucher.expires_at = expiresAtStr;
            }

            const finalVoucherData = {
                ...updatedVoucher,
                created_at: dbDateToISO(voucher.created_at),
                first_used_at: dbDateToISO(updatedVoucher.first_used_at),
                expires_at: dbDateToISO(updatedVoucher.expires_at),
                active: liveData?.active || false,
                uptime: liveData?.uptime || null,
                totalUptime: liveData?.totalUptime || voucher.totalUptime || null,
            };

            if (finalVoucherData.status === 'active' && finalVoucherData.expires_at && new Date(finalVoucherData.expires_at) <= new Date()) {
                finalVoucherData.status = 'expired';
                if (voucher.status !== 'expired') {
                    await pool.query("UPDATE hotspot_vouchers SET status = 'expired' WHERE id = ?", [voucher.id]);
                }
            }

            mergedVouchers.push(finalVoucherData);
        }

        res.json(mergedVouchers);
    } catch (error) {
        console.error("Error fetching hotspot live status:", error);
        res.status(500).json({ message: error.message || 'Failed to fetch live status.' });
    }
});

router.get('/vouchers/:username/total-uptime', async (req, res) => {
    const { username } = req.params;
    if (!username) {
        return res.status(400).json({ message: "Username is required." });
    }
    try {
        const rPool = await radiusService.getRadiusPool();
        const [[row]] = await rPool.query(
            'SELECT COALESCE(SUM(acctsessiontime), 0) AS totalSec FROM radacct WHERE username = ?',
            [username]
        );
        res.json({ totalUptime: radiusService.formatUptimeSeconds(row?.totalSec || 0) });
    } catch (error) {
        console.error(`Error fetching total uptime for ${username}:`, error);
        res.status(500).json({ message: error.message || 'Failed to fetch total uptime.' });
    }
});

router.post('/vouchers/generate', async (req, res) => {
    const { count, profile, durationMinutes, usernameLength, prefix } = req.body;
    try {
        const settings = await getSettings();
        const timezone = settings.app.timezone;
        const [[profileData]] = await pool.query('SELECT rateLimit, duration_minutes FROM hotspot_profiles WHERE name = ? LIMIT 1', [profile]);
        const resolvedDurationMinutes = Number(profileData?.duration_minutes || durationMinutes || 0) || null;

        const generatedVouchers = [];
        for (let i = 0; i < count; i++) {
            const randomPart = uuidv4().replace(/-/g, '');
            const username = (prefix || '') + randomPart.substring(0, usernameLength);
            const password = username;

            const createdAt = new Date();
            const createdAtStr = toMySQLDatetime(createdAt, timezone);

            await radiusService.syncHotspotVoucherToRadius({
                username,
                password,
                rateLimit: profileData?.rateLimit || null,
                sessionTimeoutSec: resolvedDurationMinutes ? resolvedDurationMinutes * 60 : null,
                groupname: profile || null,
            });

            const [dbResult] = await pool.query(
                'INSERT INTO hotspot_vouchers (username, password, profile, duration_minutes, status, created_at, mikrotik_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [username, password, profile, resolvedDurationMinutes, 'new', createdAtStr, username]
            );

            generatedVouchers.push({
                id: dbResult.insertId, username, password, profile, duration_minutes: resolvedDurationMinutes,
                status: 'new', created_at: createdAt.toISOString(), mikrotik_id: username,
                first_used_at: null, expires_at: null, active: false
            });
        }
        res.status(201).json(generatedVouchers);
    } catch (error) {
        console.error("Error generating vouchers:", error);
        res.status(500).json({ message: error.message || 'Failed to generate vouchers.' });
    }
});

router.post('/vouchers/bulk-reseller', async (req, res) => {
    const { profileName, quantity, soldByUserId } = req.body;
    if (!profileName || !quantity || !soldByUserId) {
        return res.status(400).json({ message: 'Profile, quantity, and seller ID are required.' });
    }
    if (quantity <= 0 || quantity > 100) {
        return res.status(400).json({ message: 'Quantity must be between 1 and 100.' });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const settings = await getSettings();
        const timezone = settings.app.timezone;

        const [[reseller]] = await connection.query('SELECT balance FROM users WHERE id = ? AND role = "reseller" FOR UPDATE', [soldByUserId]);
        if (!reseller) {
            await connection.rollback();
            return res.status(404).json({ message: 'Reseller not found.' });
        }

        const [[profileData]] = await connection.query('SELECT price, sellingPrice, duration_minutes, rateLimit FROM hotspot_profiles WHERE name = ?', [profileName]);
        if (!profileData || profileData.price === null || profileData.sellingPrice === null) {
            await connection.rollback();
            return res.status(400).json({ message: 'This profile is not configured for sale.' });
        }

        const basePrice = Number(profileData.price);
        const sellingPrice = Number(profileData.sellingPrice);
        const totalCost = basePrice * quantity;

        if (Number(reseller.balance) < totalCost) {
            await connection.rollback();
            return res.status(400).json({ message: `Insufficient balance. Required: ${totalCost}, Available: ${reseller.balance}` });
        }

        const finalDuration = profileData.duration_minutes;
        const newlyCreatedVouchers = [];

        for (let i = 0; i < quantity; i++) {
            const username = uuidv4().replace(/-/g, '').substring(0, 8);
            const password = username;
            const createdAt = new Date();
            const createdAtStr = toMySQLDatetime(createdAt, timezone);

            await radiusService.syncHotspotVoucherToRadius({
                username,
                password,
                rateLimit: profileData.rateLimit || null,
                sessionTimeoutSec: Number(finalDuration) > 0 ? Number(finalDuration) * 60 : null,
                groupname: profileName,
            });

            const newVoucherData = {
                username, password, profile: profileName, duration_minutes: finalDuration,
                status: 'new', created_at: createdAtStr, mikrotik_id: username,
                sold_by_user_id: soldByUserId
            };
            const [dbResult] = await connection.query('INSERT INTO hotspot_vouchers SET ?', newVoucherData);

            await connection.query('INSERT INTO payments SET ?', {
                id: `PAY-V-${Date.now()}-${i}`,
                invoiceId: `Voucher: ${username}`,
                customerId: null,
                date: createdAtStr,
                amount: sellingPrice,
                method: 'Cash',
                sold_by_user_id: soldByUserId
            });

            newlyCreatedVouchers.push({
                id: dbResult.insertId,
                username, password, profile: profileName, duration_minutes: finalDuration,
                status: 'new', created_at: createdAt.toISOString(), mikrotik_id: username,
                first_used_at: null, expires_at: null, active: false,
                sold_by_user_id: soldByUserId
            });
        }

        await connection.query('UPDATE users SET balance = balance - ? WHERE id = ?', [totalCost, soldByUserId]);

        await connection.commit();
        res.status(201).json(newlyCreatedVouchers);
    } catch (error) {
        await connection.rollback();
        console.error("Error creating bulk reseller vouchers:", error);
        res.status(500).json({ message: error.message || 'Failed to create reseller vouchers.' });
    } finally {
        connection.release();
    }
});

router.post('/vouchers/manual', async (req, res) => {
    const { username, password, profile, durationMinutes } = req.body;
    if (!username || !password || !profile) {
        return res.status(400).json({ message: 'Username, password, and profile are required.' });
    }

    try {
        const settings = await getSettings();
        const timezone = settings.app.timezone;

        const [[profileData]] = await pool.query('SELECT sellingPrice, rateLimit, duration_minutes FROM hotspot_profiles WHERE name = ?', [profile]);
        const sellingPrice = profileData ? profileData.sellingPrice : 0;
        const resolvedDurationMinutes = Number(profileData?.duration_minutes || durationMinutes || 0) || null;

        const [[existingDbVoucher]] = await pool.query('SELECT id FROM hotspot_vouchers WHERE username = ?', [username]);
        if (existingDbVoucher) {
            return res.status(409).json({ message: `Username "${username}" already exists in the local database.` });
        }

        const createdAt = new Date();
        const createdAtStr = toMySQLDatetime(createdAt, timezone);

        await radiusService.syncHotspotVoucherToRadius({
            username,
            password,
            rateLimit: profileData?.rateLimit || null,
            sessionTimeoutSec: resolvedDurationMinutes ? resolvedDurationMinutes * 60 : null,
            groupname: profile,
        });

        const newVoucherData = {
            username, password, profile, duration_minutes: resolvedDurationMinutes,
            status: 'new', created_at: createdAtStr, mikrotik_id: username
        };

        const [dbResult] = await pool.query('INSERT INTO hotspot_vouchers SET ?', newVoucherData);

        if (sellingPrice > 0) {
            await pool.query('INSERT INTO payments SET ?', {
                id: `PAY-V-${Date.now()}`,
                invoiceId: `Voucher: ${username}`,
                customerId: null,
                date: createdAtStr,
                amount: sellingPrice,
                method: 'Cash'
            });
        }

        const responseVoucher = {
            id: dbResult.insertId, ...newVoucherData,
            created_at: createdAt.toISOString(), active: false
        };

        res.status(201).json(responseVoucher);
    } catch (error) {
        console.error("Error creating manual voucher:", error);
        res.status(500).json({ message: error.message || 'Failed to create manual voucher.' });
    }
});

router.post('/vouchers/manual-reseller', async (req, res) => {
    const { profile, durationMinutes, soldByUserId } = req.body;
    if (!profile || !durationMinutes || !soldByUserId) {
        return res.status(400).json({ message: 'Profile, duration, and seller ID are required.' });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const settings = await getSettings();
        const timezone = settings.app.timezone;

        const [[reseller]] = await connection.query('SELECT balance FROM users WHERE id = ? AND role = "reseller" FOR UPDATE', [soldByUserId]);
        if (!reseller) {
            await connection.rollback();
            return res.status(404).json({ message: 'Reseller not found.' });
        }

        const [[profileData]] = await connection.query('SELECT price, sellingPrice, rateLimit FROM hotspot_profiles WHERE name = ?', [profile]);
        if (!profileData || profileData.price === null || profileData.sellingPrice === null) {
            await connection.rollback();
            return res.status(400).json({ message: 'This profile is not configured for sale.' });
        }

        const basePrice = profileData.price;
        const sellingPrice = profileData.sellingPrice;

        if (Number(reseller.balance) < Number(basePrice)) {
            await connection.rollback();
            return res.status(400).json({ message: `Insufficient balance. Required: ${basePrice}, Available: ${reseller.balance}` });
        }

        const username = uuidv4().slice(0, 8);
        const password = username;
        const createdAt = new Date();
        const createdAtStr = toMySQLDatetime(createdAt, timezone);

        await radiusService.syncHotspotVoucherToRadius({
            username,
            password,
            rateLimit: profileData.rateLimit || null,
            sessionTimeoutSec: Number(durationMinutes) > 0 ? Number(durationMinutes) * 60 : null,
            groupname: profile,
        });

        const newVoucherData = {
            username, password, profile, duration_minutes: durationMinutes,
            status: 'new', created_at: createdAtStr, mikrotik_id: username
        };
        const [dbResult] = await connection.query('INSERT INTO hotspot_vouchers SET ?', newVoucherData);

        await connection.query('INSERT INTO payments SET ?', {
            id: `PAY-V-${Date.now()}`,
            invoiceId: `Voucher: ${username}`,
            customerId: null,
            date: createdAtStr,
            amount: sellingPrice,
            method: 'Cash',
            sold_by_user_id: soldByUserId
        });

        await connection.query('UPDATE users SET balance = balance - ? WHERE id = ?', [basePrice, soldByUserId]);

        await connection.commit();

        const responseVoucher = {
            id: dbResult.insertId,
            username, password, profile, duration_minutes: durationMinutes,
            status: 'new', created_at: createdAt.toISOString(), mikrotik_id: username,
            first_used_at: null, expires_at: null, active: false
        };

        res.status(201).json(responseVoucher);
    } catch (error) {
        await connection.rollback();
        console.error("Error creating reseller voucher:", error);
        res.status(500).json({ message: error.message || 'Failed to create reseller voucher.' });
    } finally {
        connection.release();
    }
});

router.delete('/vouchers/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const [[voucher]] = await pool.query('SELECT * FROM hotspot_vouchers WHERE id = ?', [id]);
        if (!voucher) return res.status(404).json({ message: 'Voucher not found in DB.' });

        try {
            await radiusService.deleteRadiusUser(voucher.username);
        } catch (e) {
            console.warn(`Could not delete voucher ${voucher.username} from RADIUS: ${e.message}`);
        }
        await pool.query('DELETE FROM hotspot_vouchers WHERE id = ?', [id]);

        const [vouchersFromDb] = await pool.query('SELECT * FROM hotspot_vouchers ORDER BY created_at DESC');
        const formattedVouchers = vouchersFromDb.map(v => ({ ...v, created_at: dbDateToISO(v.created_at) }));
        res.json(formattedVouchers);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.post('/vouchers/bulk-delete', async (req, res) => {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ message: 'An array of voucher IDs is required.' });
    }
    try {
        const [vouchers] = await pool.query('SELECT * FROM hotspot_vouchers WHERE id IN (?)', [ids]);
        for (const voucher of vouchers) {
            try {
                await radiusService.deleteRadiusUser(voucher.username);
            } catch (e) {
                console.warn(`Could not delete voucher ${voucher.username} from RADIUS: ${e.message}`);
            }
        }
        await pool.query('DELETE FROM hotspot_vouchers WHERE id IN (?)', [ids]);
        const [vouchersFromDb] = await pool.query('SELECT * FROM hotspot_vouchers ORDER BY created_at DESC');
        const formattedVouchers = vouchersFromDb.map(v => ({ ...v, created_at: dbDateToISO(v.created_at) }));
        res.json(formattedVouchers);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// --- Sync Hotspot Profiles & Vouchers to RADIUS ---
router.post('/sync', async (req, res) => {
    try {
        const [dbProfiles] = await pool.query('SELECT * FROM hotspot_profiles');
        for (const profile of dbProfiles) {
            await radiusService.syncHotspotProfileToRadius({
                name: profile.name,
                rateLimit: profile.rateLimit,
                sharedUsers: profile.sharedUsers,
                sessionTimeout: profile.duration_minutes ? Number(profile.duration_minutes) * 60 : null,
            });
        }

        const profileMap = new Map(dbProfiles.map((p) => [p.name, p]));
        const [vouchers] = await pool.query("SELECT * FROM hotspot_vouchers WHERE status IN ('new', 'active')");
        for (const v of vouchers) {
            const prof = profileMap.get(v.profile);
            await radiusService.syncHotspotVoucherToRadius({
                username: v.username,
                password: v.password,
                rateLimit: prof?.rateLimit || null,
                sessionTimeoutSec: Number(v.duration_minutes) > 0 ? Number(v.duration_minutes) * 60 : null,
                groupname: v.profile || null,
            });
        }

        res.json({ success: true, message: `Synced ${vouchers.length} vouchers and ${dbProfiles.length} profiles to RADIUS.` });
    } catch (error) {
        console.error("Hotspot Sync Error:", error);
        res.status(500).json({ success: false, message: error.message });
    }
});

export const handleHotspotWebhook = async (req, res) => {
    const { event, username } = req.body;
    console.log(`[Hotspot Webhook] Received payload:`, req.body);

    if (event !== 'login' || !username) {
        return res.status(200).send('Webhook processed (event ignored).');
    }

    try {
        const settings = await getSettings();
        const timezone = settings.app.timezone;
        const [[voucher]] = await pool.query("SELECT * FROM hotspot_vouchers WHERE username = ?", [username]);

        if (!voucher) {
            console.log(`[Hotspot Webhook] Login event for non-voucher user: ${username}. No action taken.`);
            return res.status(200).send('Webhook processed (non-voucher).');
        }

        if (voucher.status === 'expired' || (voucher.expires_at && new Date(voucher.expires_at) <= new Date())) {
            console.warn(`[Hotspot Webhook] EXPIRED voucher ${username} attempted login. Executing RADIUS disable & CoA disconnect.`);
            try {
                await radiusService.disableRadiusUser(username);
            } catch (e) {
                console.error(`[Hotspot Webhook] Failed to disable/disconnect ${username} in RADIUS:`, e.message);
            }

            if (voucher.status !== 'expired') {
                await pool.query("UPDATE hotspot_vouchers SET status = 'expired' WHERE id = ?", [voucher.id]);
            }
        } else if (voucher.status === 'new' && !voucher.first_used_at) {
            console.log(`[Hotspot Webhook] First use detected for voucher: ${username}. Activating now.`);
            const now = new Date();
            const expiresAt = new Date(now.getTime() + voucher.duration_minutes * 60000);
            const nowStr = toMySQLDatetime(now, timezone);
            const expiresAtStr = toMySQLDatetime(expiresAt, timezone);

            await pool.query(
                "UPDATE hotspot_vouchers SET status = 'active', first_used_at = ?, expires_at = ? WHERE id = ?",
                [nowStr, expiresAtStr, voucher.id]
            );
            console.log(`[Hotspot Webhook] Voucher ${username} activated. Expires at ${expiresAtStr}.`);
        } else if (voucher.status === 'active') {
            console.log(`[Hotspot Webhook] Login event for active (and valid) voucher: ${username}. No action needed.`);
        }

        res.status(200).send('Webhook processed.');
    } catch (error) {
        console.error('[Hotspot Webhook] Error processing login event:', error);
        res.status(500).send('Internal Server Error');
    }
};

export default router;
