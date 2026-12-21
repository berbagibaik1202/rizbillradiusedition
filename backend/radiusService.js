import crypto from 'crypto';
import dgram from 'dgram';
import mysql from 'mysql2/promise';
import pool from './db.js';
import { getSettings } from './utils.js';

export const DEFAULT_RADIUS_SETTINGS = {
    mode: 'radius', // Pure Full RADIUS Edition
    connectionType: 'local', // 'local' | 'external'
    externalDb: {
        host: '',
        port: 3306,
        user: '',
        password: '',
        database: 'radius',
    },
    isolirGroupName: 'ISOLIR',
    isolirProfileName: 'ISOLIR',
    isolirPoolName: 'pool-isolir',
    isolirAddressList: 'ISOLIR',
    isolirRateLimit: '128k/128k',
    isolirRedirectUrl: '',
    defaultCoaPort: 3799,
    softReminderEnabled: false,
    softReminderDaysBeforeDue: 5,
    softReminderIntervalHours: 4,
    softReminderPoolName: 'pool-unpaid',
    softReminderAddressList: 'UNPAID',
    softReminderTitle: 'Pengingat Jatuh Tempo Tagihan',
    softReminderMessage: 'Tagihan internet Anda akan segera jatuh tempo. Silakan lakukan pembayaran sebelum tanggal jatuh tempo agar layanan tetap aktif tanpa gangguan.',
};

let cachedExternalPool = null;
let cachedExternalKey = '';

export const normalizeRadiusSettings = (raw = {}) => {
    const ext = raw?.externalDb || {};
    const connectionType = String(raw?.connectionType || '').toLowerCase() === 'external' ? 'external' : 'local';
    return {
        mode: 'radius',
        connectionType,
        externalDb: {
            host: String(ext.host || '').trim(),
            port: Number(ext.port || 3306) || 3306,
            user: String(ext.user || '').trim(),
            password: String(ext.password || ''),
            database: String(ext.database || 'radius').trim() || 'radius',
        },
        isolirGroupName: String(raw?.isolirGroupName || 'ISOLIR').trim() || 'ISOLIR',
        isolirProfileName: String(raw?.isolirProfileName || 'ISOLIR').trim() || 'ISOLIR',
        isolirPoolName: String(raw?.isolirPoolName || 'pool-isolir').trim() || 'pool-isolir',
        isolirAddressList: String(raw?.isolirAddressList || 'ISOLIR').trim() || 'ISOLIR',
        isolirRateLimit: String(raw?.isolirRateLimit || '128k/128k').trim() || '128k/128k',
        isolirRedirectUrl: String(raw?.isolirRedirectUrl || '').trim(),
        defaultCoaPort: Number(raw?.defaultCoaPort || 3799) || 3799,
        softReminderEnabled: Boolean(raw?.softReminderEnabled),
        softReminderDaysBeforeDue: Math.min(30, Math.max(1, Number(raw?.softReminderDaysBeforeDue ?? 5) || 5)),
        softReminderIntervalHours: Math.min(72, Math.max(1, Number(raw?.softReminderIntervalHours ?? 4) || 4)),
        softReminderPoolName: String(raw?.softReminderPoolName ?? 'pool-unpaid').trim(),
        softReminderAddressList: String(raw?.softReminderAddressList || 'UNPAID').trim() || 'UNPAID',
        softReminderTitle: String(raw?.softReminderTitle || 'Pengingat Jatuh Tempo Tagihan').trim(),
        softReminderMessage: String(raw?.softReminderMessage || 'Tagihan internet Anda akan segera jatuh tempo. Silakan lakukan pembayaran sebelum tanggal jatuh tempo agar layanan tetap aktif tanpa gangguan.').trim(),
    };
};

export const isRadiusActive = () => true;

/**
 * Returns the mysql2 pool targeting either the local billing DB or the configured External RADIUS DB.
 */
export const getRadiusPool = async (radiusSettingsOverride = null) => {
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);

    if (cfg.connectionType !== 'external') {
        return pool;
    }

    if (!cfg.externalDb.host || !cfg.externalDb.user || !cfg.externalDb.database) {
        throw new Error('Konfigurasi External RADIUS DB belum lengkap (host, user, dan database wajib diisi).');
    }

    const key = `${cfg.externalDb.host}:${cfg.externalDb.port}:${cfg.externalDb.user}:${cfg.externalDb.database}:${cfg.externalDb.password}`;
    if (cachedExternalPool && cachedExternalKey === key) {
        return cachedExternalPool;
    }

    if (cachedExternalPool) {
        try {
            await cachedExternalPool.end();
        } catch {}
    }

    cachedExternalPool = mysql.createPool({
        host: cfg.externalDb.host,
        port: cfg.externalDb.port,
        user: cfg.externalDb.user,
        password: cfg.externalDb.password,
        database: cfg.externalDb.database,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        connectTimeout: 10000,
    });
    cachedExternalKey = key;
    return cachedExternalPool;
};

const RADIUS_SCHEMA_STATEMENTS = [
    `CREATE TABLE IF NOT EXISTS radcheck (
        id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
        username VARCHAR(64) NOT NULL DEFAULT '',
        attribute VARCHAR(64) NOT NULL DEFAULT '',
        op CHAR(2) NOT NULL DEFAULT ':=',
        value VARCHAR(253) NOT NULL DEFAULT '',
        PRIMARY KEY (id),
        KEY idx_radcheck_username (username(32))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS radreply (
        id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
        username VARCHAR(64) NOT NULL DEFAULT '',
        attribute VARCHAR(64) NOT NULL DEFAULT '',
        op CHAR(2) NOT NULL DEFAULT '=',
        value VARCHAR(253) NOT NULL DEFAULT '',
        PRIMARY KEY (id),
        KEY idx_radreply_username (username(32))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS radgroupcheck (
        id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
        groupname VARCHAR(64) NOT NULL DEFAULT '',
        attribute VARCHAR(64) NOT NULL DEFAULT '',
        op CHAR(2) NOT NULL DEFAULT ':=',
        value VARCHAR(253) NOT NULL DEFAULT '',
        PRIMARY KEY (id),
        KEY idx_radgroupcheck_groupname (groupname(32))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS radgroupreply (
        id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
        groupname VARCHAR(64) NOT NULL DEFAULT '',
        attribute VARCHAR(64) NOT NULL DEFAULT '',
        op CHAR(2) NOT NULL DEFAULT '=',
        value VARCHAR(253) NOT NULL DEFAULT '',
        PRIMARY KEY (id),
        KEY idx_radgroupreply_groupname (groupname(32))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS radusergroup (
        id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
        username VARCHAR(64) NOT NULL DEFAULT '',
        groupname VARCHAR(64) NOT NULL DEFAULT '',
        priority INT(11) NOT NULL DEFAULT 1,
        PRIMARY KEY (id),
        KEY idx_radusergroup_username (username(32))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS radacct (
        radacctid BIGINT(21) NOT NULL AUTO_INCREMENT,
        acctsessionid VARCHAR(64) NOT NULL DEFAULT '',
        acctuniqueid VARCHAR(32) NOT NULL DEFAULT '',
        username VARCHAR(64) NOT NULL DEFAULT '',
        realm VARCHAR(64) DEFAULT '',
        nasipaddress VARCHAR(45) NOT NULL DEFAULT '',
        nasportid VARCHAR(32) DEFAULT NULL,
        nasporttype VARCHAR(32) DEFAULT NULL,
        acctstarttime DATETIME NULL DEFAULT NULL,
        acctupdatetime DATETIME NULL DEFAULT NULL,
        acctstoptime DATETIME NULL DEFAULT NULL,
        acctinterval INT(12) DEFAULT NULL,
        acctsessiontime INT(12) UNSIGNED DEFAULT NULL,
        acctauthentic VARCHAR(32) DEFAULT NULL,
        connectinfo_start VARCHAR(50) DEFAULT NULL,
        connectinfo_stop VARCHAR(50) DEFAULT NULL,
        acctinputoctets BIGINT(20) DEFAULT NULL,
        acctoutputoctets BIGINT(20) DEFAULT NULL,
        calledstationid VARCHAR(50) NOT NULL DEFAULT '',
        callingstationid VARCHAR(50) NOT NULL DEFAULT '',
        acctterminatecause VARCHAR(32) NOT NULL DEFAULT '',
        servicetype VARCHAR(32) DEFAULT NULL,
        framedprotocol VARCHAR(32) DEFAULT NULL,
        framedipaddress VARCHAR(45) NOT NULL DEFAULT '',
        framedipv6address VARCHAR(45) NOT NULL DEFAULT '',
        framedipv6prefix VARCHAR(45) NOT NULL DEFAULT '',
        framedinterfaceid VARCHAR(44) NOT NULL DEFAULT '',
        delegatedipv6prefix VARCHAR(45) NOT NULL DEFAULT '',
        PRIMARY KEY (radacctid),
        UNIQUE KEY acctuniqueid (acctuniqueid),
        KEY idx_radacct_username (username),
        KEY idx_radacct_framedipaddress (framedipaddress),
        KEY idx_radacct_acctsessionid (acctsessionid),
        KEY idx_radacct_acctstarttime (acctstarttime),
        KEY idx_radacct_acctstoptime (acctstoptime),
        KEY idx_radacct_nasipaddress (nasipaddress)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS radpostauth (
        id INT(11) NOT NULL AUTO_INCREMENT,
        username VARCHAR(64) NOT NULL DEFAULT '',
        pass VARCHAR(64) NOT NULL DEFAULT '',
        reply VARCHAR(32) NOT NULL DEFAULT '',
        authdate TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (id),
        KEY idx_radpostauth_username (username(32))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS nas (
        id INT(10) NOT NULL AUTO_INCREMENT,
        nasname VARCHAR(128) NOT NULL,
        shortname VARCHAR(32) DEFAULT NULL,
        type VARCHAR(30) DEFAULT 'other',
        ports INT(5) DEFAULT 3799,
        secret VARCHAR(60) NOT NULL DEFAULT 'secret',
        server VARCHAR(64) DEFAULT NULL,
        community VARCHAR(50) DEFAULT NULL,
        description VARCHAR(200) DEFAULT 'RADIUS Client',
        PRIMARY KEY (id),
        UNIQUE KEY uq_nas_nasname (nasname)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS radippool (
        id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
        pool_name VARCHAR(30) NOT NULL,
        framedipaddress VARCHAR(15) NOT NULL DEFAULT '',
        nasipaddress VARCHAR(15) NOT NULL DEFAULT '',
        calledstationid VARCHAR(30) NOT NULL DEFAULT '',
        callingstationid VARCHAR(30) NOT NULL DEFAULT '',
        expiry_time DATETIME NULL DEFAULT NULL,
        username VARCHAR(64) NOT NULL DEFAULT '',
        pool_key VARCHAR(30) NOT NULL DEFAULT '',
        PRIMARY KEY (id),
        KEY radippool_poolname_expire (pool_name, expiry_time),
        KEY framedipaddress (framedipaddress),
        KEY radippool_nasip_poolkey_ipaddress (nasipaddress, pool_key, framedipaddress)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

export const ensureRadiusSchema = async (radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    for (const stmt of RADIUS_SCHEMA_STATEMENTS) {
        await rPool.query(stmt);
    }
    return { success: true, tablesEnsured: RADIUS_SCHEMA_STATEMENTS.length };
};

export const testRadiusConnection = async (radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query('SELECT 1 AS ok');

    let nasCount = 0;
    let userCount = 0;
    let activeSessions = 0;
    let schemaReady = true;

    try {
        const [[nasRow]] = await rPool.query('SELECT COUNT(*) AS cnt FROM nas');
        const [[userRow]] = await rPool.query('SELECT COUNT(DISTINCT username) AS cnt FROM radcheck');
        const [[sessRow]] = await rPool.query('SELECT COUNT(*) AS cnt FROM radacct WHERE acctstoptime IS NULL');
        nasCount = Number(nasRow?.cnt || 0);
        userCount = Number(userRow?.cnt || 0);
        activeSessions = Number(sessRow?.cnt || 0);
    } catch {
        schemaReady = false;
    }

    return {
        success: true,
        schemaReady,
        nasCount,
        userCount,
        activeSessions,
    };
};

// ============================================================
// RFC 5176 Pure-Node CoA / Disconnect-Request (UDP Port 3799)
// ============================================================

const encodeRadiusStringAttr = (type, value) => {
    const valBuf = Buffer.from(String(value), 'utf8');
    const buf = Buffer.alloc(2 + valBuf.length);
    buf.writeUInt8(type, 0);
    buf.writeUInt8(2 + valBuf.length, 1);
    valBuf.copy(buf, 2);
    return buf;
};

/**
 * Builds an RFC 5176 Disconnect-Request (Code 40) packet signed with the NAS shared secret.
 */
export const buildDisconnectPacket = ({ username, sessionId = null, framedIp = null, secret, identifier = null }) => {
    const id = identifier !== null ? (identifier & 0xff) : crypto.randomBytes(1)[0];
    const attrs = [];
    if (username) {
        attrs.push(encodeRadiusStringAttr(1, username)); // User-Name (1)
    }
    if (sessionId) {
        attrs.push(encodeRadiusStringAttr(44, sessionId)); // Acct-Session-Id (44)
    }
    if (framedIp && /^\d+\.\d+\.\d+\.\d+$/.test(framedIp)) {
        const ipBuf = Buffer.alloc(6);
        ipBuf.writeUInt8(8, 0); // Framed-IP-Address (8)
        ipBuf.writeUInt8(6, 1);
        framedIp.split('.').forEach((octet, idx) => ipBuf.writeUInt8(Number(octet) & 0xff, 2 + idx));
        attrs.push(ipBuf);
    }

    const attrsBuf = Buffer.concat(attrs);
    const totalLen = 20 + attrsBuf.length;
    const packet = Buffer.alloc(totalLen);
    packet.writeUInt8(40, 0); // Code 40 = Disconnect-Request
    packet.writeUInt8(id, 1);
    packet.writeUInt16BE(totalLen, 2);
    // Bytes 4..19 are 16 zero bytes before MD5 Request Authenticator calculation
    attrsBuf.copy(packet, 20);

    const md5 = crypto.createHash('md5');
    md5.update(packet);
    md5.update(Buffer.from(String(secret || ''), 'utf8'));
    const authenticator = md5.digest();
    authenticator.copy(packet, 4);

    return { packet, identifier: id };
};

export const sendCoaDisconnect = ({
    nasIp,
    coaPort = 3799,
    secret,
    username,
    sessionId = null,
    framedIp = null,
    timeoutMs = 3000,
}) => {
    return new Promise((resolve) => {
        if (!nasIp || !secret || !username) {
            resolve({ success: false, code: 0, message: 'Missing nasIp, secret, or username for CoA Disconnect.' });
            return;
        }

        const socket = dgram.createSocket('udp4');
        const { packet } = buildDisconnectPacket({ username, sessionId, framedIp, secret });
        let settled = false;

        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
                socket.close();
            } catch {}
            resolve(result);
        };

        const timer = setTimeout(() => {
            finish({ success: false, code: 0, message: `CoA Disconnect timeout to ${nasIp}:${coaPort}` });
        }, timeoutMs);

        socket.on('error', (err) => {
            finish({ success: false, code: 0, message: err.message });
        });

        socket.on('message', (msg) => {
            const code = msg.length > 0 ? msg.readUInt8(0) : 0;
            // Code 41 = Disconnect-ACK, Code 42 = Disconnect-NAK
            if (code === 41) {
                finish({ success: true, code, message: `Disconnect-ACK from ${nasIp}:${coaPort}` });
            } else {
                finish({ success: false, code, message: `Disconnect-NAK (code ${code}) from ${nasIp}:${coaPort}` });
            }
        });

        socket.send(packet, Number(coaPort) || 3799, nasIp, (err) => {
            if (err) {
                finish({ success: false, code: 0, message: err.message });
            }
        });
    });
};

// ============================================================
// Multi-NAS CRUD
// ============================================================

export const listNas = async (radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    const [rows] = await rPool.query(
        'SELECT id, nasname, shortname, type, ports, secret, server, community, description FROM nas ORDER BY id ASC'
    );
    return rows;
};

export const upsertNas = async (nasData, radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    const nasname = String(nasData.nasname || '').trim();
    const secret = String(nasData.secret || '').trim();
    if (!nasname || !secret) {
        throw new Error('IP NAS (nasname) dan RADIUS Secret wajib diisi.');
    }

    const shortname = String(nasData.shortname || nasname).trim().slice(0, 32);
    const type = String(nasData.type || 'mikrotik').trim().slice(0, 30);
    const ports = Number(nasData.ports || 3799) || 3799;
    const description = String(nasData.description || 'MikroTik NAS').trim().slice(0, 200);

    if (nasData.id) {
        await rPool.query(
            'UPDATE nas SET nasname = ?, shortname = ?, type = ?, ports = ?, secret = ?, description = ? WHERE id = ?',
            [nasname, shortname, type, ports, secret, description, nasData.id]
        );
        const [[updated]] = await rPool.query('SELECT * FROM nas WHERE id = ?', [nasData.id]);
        return updated;
    }

    const [result] = await rPool.query(
        `INSERT INTO nas (nasname, shortname, type, ports, secret, description)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
            shortname = VALUES(shortname),
            type = VALUES(type),
            ports = VALUES(ports),
            secret = VALUES(secret),
            description = VALUES(description)`,
        [nasname, shortname, type, ports, secret, description]
    );
    const [[created]] = await rPool.query('SELECT * FROM nas WHERE nasname = ?', [nasname]);
    return created || { id: result.insertId, nasname, shortname, type, ports, secret, description };
};

export const deleteNas = async (id, radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query('DELETE FROM nas WHERE id = ?', [id]);
    return { success: true };
};

// ============================================================
// Group, Isolir, PPPoE & Hotspot Provisioning
// ============================================================

export const buildIsolirGroupAttributes = (radiusSettings) => {
    const cfg = normalizeRadiusSettings(radiusSettings);
    const attrs = [];
    if (cfg.isolirProfileName) {
        attrs.push({ attribute: 'Mikrotik-Group', op: ':=', value: cfg.isolirProfileName });
    }
    if (cfg.isolirPoolName) {
        attrs.push({ attribute: 'Framed-Pool', op: ':=', value: cfg.isolirPoolName });
    }
    if (cfg.isolirAddressList) {
        attrs.push({ attribute: 'Mikrotik-Address-List', op: ':=', value: cfg.isolirAddressList });
    }
    if (cfg.isolirRateLimit) {
        attrs.push({ attribute: 'Mikrotik-Rate-Limit', op: ':=', value: cfg.isolirRateLimit });
    }
    return { groupname: cfg.isolirGroupName, attributes: attrs };
};

export const ensureIsolirGroup = async (radiusSettingsOverride = null) => {
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const rPool = await getRadiusPool(settings?.radius);
    const { groupname, attributes } = buildIsolirGroupAttributes(settings?.radius);

    await rPool.query('DELETE FROM radgroupreply WHERE groupname = ?', [groupname]);
    for (const attr of attributes) {
        await rPool.query(
            'INSERT INTO radgroupreply (groupname, attribute, op, value) VALUES (?, ?, ?, ?)',
            [groupname, attr.attribute, attr.op, attr.value]
        );
    }
    return { groupname, attributes };
};

export const syncPackageToRadius = async (pkg, radiusSettingsOverride = null) => {
    if (!pkg) return null;
    const rPool = await getRadiusPool(radiusSettingsOverride);
    const groupname = String(pkg.pppoeProfile || pkg.name || `PKG-${pkg.id}`).trim();
    if (!groupname) return null;

    // Only update Mikrotik-Group and Mikrotik-Rate-Limit so Framed-Pool / Address-List set in PPPoE Profiles are preserved
    await rPool.query(
        "DELETE FROM radgroupreply WHERE groupname = ? AND attribute IN ('Mikrotik-Group', 'Mikrotik-Rate-Limit')",
        [groupname]
    );

    const attrs = [];
    if (pkg.pppoeProfile) {
        attrs.push({ attribute: 'Mikrotik-Group', op: ':=', value: String(pkg.pppoeProfile).trim() });
    }
    const speedMbps = Number(pkg.speed || 0);
    if (speedMbps > 0) {
        attrs.push({ attribute: 'Mikrotik-Rate-Limit', op: ':=', value: `${speedMbps}M/${speedMbps}M` });
    }

    for (const attr of attrs) {
        await rPool.query(
            'INSERT INTO radgroupreply (groupname, attribute, op, value) VALUES (?, ?, ?, ?)',
            [groupname, attr.attribute, attr.op, attr.value]
        );
    }
    return { groupname, attributes: attrs };
};

export const syncPppoeUserToRadius = async ({
    username,
    password,
    groupname,
    framedIp = null,
}, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) throw new Error('Username PPPoE wajib diisi.');

    const rPool = await getRadiusPool(radiusSettingsOverride);

    if (password) {
        await rPool.query('DELETE FROM radcheck WHERE username = ? AND attribute = ?', [cleanUser, 'Cleartext-Password']);
        await rPool.query(
            'INSERT INTO radcheck (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [cleanUser, 'Cleartext-Password', ':=', String(password)]
        );
    }

    if (groupname) {
        const cleanGroup = String(groupname).trim();
        await rPool.query('DELETE FROM radusergroup WHERE username = ?', [cleanUser]);
        await rPool.query(
            'INSERT INTO radusergroup (username, groupname, priority) VALUES (?, ?, 1)',
            [cleanUser, cleanGroup]
        );
    }

    if (framedIp && /^\d+\.\d+\.\d+\.\d+$/.test(String(framedIp).trim())) {
        await rPool.query('DELETE FROM radreply WHERE username = ? AND attribute = ?', [cleanUser, 'Framed-IP-Address']);
        await rPool.query(
            'INSERT INTO radreply (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [cleanUser, 'Framed-IP-Address', ':=', String(framedIp).trim()]
        );
    }

    return { username: cleanUser, groupname: groupname || null };
};

export const syncHotspotVoucherToRadius = async ({
    username,
    password,
    rateLimit = null,
    sessionTimeoutSec = null,
    groupname = null,
}, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || cleanUser).trim();
    if (!cleanUser) throw new Error('Username voucher wajib diisi.');

    const rPool = await getRadiusPool(radiusSettingsOverride);

    await rPool.query('DELETE FROM radcheck WHERE username = ?', [cleanUser]);
    await rPool.query(
        'INSERT INTO radcheck (username, attribute, op, value) VALUES (?, ?, ?, ?)',
        [cleanUser, 'Cleartext-Password', ':=', cleanPass]
    );
    await rPool.query(
        'INSERT INTO radcheck (username, attribute, op, value) VALUES (?, ?, ?, ?)',
        [cleanUser, 'Simultaneous-Use', ':=', '1']
    );

    await rPool.query('DELETE FROM radreply WHERE username = ?', [cleanUser]);
    if (rateLimit) {
        await rPool.query(
            'INSERT INTO radreply (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [cleanUser, 'Mikrotik-Rate-Limit', ':=', String(rateLimit).trim()]
        );
    }
    if (Number(sessionTimeoutSec) > 0) {
        await rPool.query(
            'INSERT INTO radreply (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [cleanUser, 'Session-Timeout', ':=', String(Math.round(Number(sessionTimeoutSec)))]
        );
    }

    if (groupname) {
        const cleanGroup = String(groupname).trim();
        await rPool.query('DELETE FROM radusergroup WHERE username = ?', [cleanUser]);
        await rPool.query(
            'INSERT INTO radusergroup (username, groupname, priority) VALUES (?, ?, 1)',
            [cleanUser, cleanGroup]
        );
    }

    return { username: cleanUser };
};

export const disconnectRadiusUser = async (username, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return [];

    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    const rPool = await getRadiusPool(cfg);

    const [activeSessions] = await rPool.query(
        'SELECT acctsessionid, nasipaddress, framedipaddress FROM radacct WHERE username = ? AND acctstoptime IS NULL',
        [cleanUser]
    );
    const [nasList] = await rPool.query('SELECT nasname, ports, secret FROM nas');
    const nasMap = new Map(nasList.map((n) => [String(n.nasname).trim(), n]));

    const results = [];
    if (activeSessions.length > 0) {
        for (const sess of activeSessions) {
            const nas = nasMap.get(String(sess.nasipaddress || '').trim());
            if (!nas) continue;
            const res = await sendCoaDisconnect({
                nasIp: nas.nasname,
                coaPort: nas.ports || cfg.defaultCoaPort,
                secret: nas.secret,
                username: cleanUser,
                sessionId: sess.acctsessionid,
                framedIp: sess.framedipaddress,
            });
            results.push({ nasIp: nas.nasname, ...res });
        }
    } else {
        // Fallback: try all configured NAS routers so user is disconnected even if accounting wasn't received yet
        for (const nas of nasList) {
            const res = await sendCoaDisconnect({
                nasIp: nas.nasname,
                coaPort: nas.ports || cfg.defaultCoaPort,
                secret: nas.secret,
                username: cleanUser,
            });
            results.push({ nasIp: nas.nasname, ...res });
        }
    }

    return results;
};

export const enableSoftReminderInRadius = async (username, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return { username: cleanUser, changed: false };
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    const rPool = await getRadiusPool(cfg);

    const addressList = cfg.softReminderAddressList || 'UNPAID';
    const poolName = String(cfg.softReminderPoolName || '').trim();

    let usePool = false;
    if (poolName) {
        try {
            await ensureRadippoolTable(rPool);
            const [[poolRow]] = await rPool.query(
                'SELECT COUNT(*) AS cnt FROM radippool WHERE pool_name = ?',
                [poolName]
            );
            usePool = Number(poolRow?.cnt || 0) > 0;
        } catch (_) {
            usePool = false;
        }
    }

    const [[existingListRow]] = await rPool.query(
        "SELECT value FROM radreply WHERE username = ? AND attribute = 'Mikrotik-Address-List' LIMIT 1",
        [cleanUser]
    );
    const [[existingPoolRow]] = await rPool.query(
        "SELECT value FROM radcheck WHERE username = ? AND attribute = 'Pool-Name' LIMIT 1",
        [cleanUser]
    );

    const alreadyList = String(existingListRow?.value || '') === addressList;
    const alreadyPool = usePool
        ? String(existingPoolRow?.value || '') === poolName
        : !existingPoolRow;

    if (alreadyList && alreadyPool) {
        return { username: cleanUser, changed: false, addressList, poolName: usePool ? poolName : '' };
    }

    await rPool.query("DELETE FROM radreply WHERE username = ? AND attribute = 'Mikrotik-Address-List'", [cleanUser]);
    await rPool.query(
        "INSERT INTO radreply (username, attribute, op, value) VALUES (?, 'Mikrotik-Address-List', ':=', ?)",
        [cleanUser, addressList]
    );

    await rPool.query("DELETE FROM radcheck WHERE username = ? AND attribute = 'Pool-Name'", [cleanUser]);
    if (usePool) {
        await rPool.query(
            "INSERT INTO radcheck (username, attribute, op, value) VALUES (?, 'Pool-Name', ':=', ?)",
            [cleanUser, poolName]
        );
    }

    const coaResults = await disconnectRadiusUser(cleanUser, cfg).catch(() => []);
    return { username: cleanUser, changed: true, addressList, poolName: usePool ? poolName : '', coaResults };
};

export const clearSoftReminderInRadius = async (username, radiusSettingsOverride = null, { disconnect = true } = {}) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return { username: cleanUser, changed: false };
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    const rPool = await getRadiusPool(cfg);

    const addressList = cfg.softReminderAddressList || 'UNPAID';
    const poolName = String(cfg.softReminderPoolName || '').trim();

    const [delList] = await rPool.query(
        "DELETE FROM radreply WHERE username = ? AND attribute = 'Mikrotik-Address-List' AND value = ?",
        [cleanUser, addressList]
    );
    let delPoolAffected = 0;
    if (poolName) {
        const [delPool] = await rPool.query(
            "DELETE FROM radcheck WHERE username = ? AND attribute = 'Pool-Name' AND value = ?",
            [cleanUser, poolName]
        );
        delPoolAffected = Number(delPool?.affectedRows || 0);
    }

    const changed = Number(delList?.affectedRows || 0) > 0 || delPoolAffected > 0;
    if (!changed) {
        return { username: cleanUser, changed: false };
    }

    const coaResults = disconnect ? await disconnectRadiusUser(cleanUser, cfg).catch(() => []) : [];
    return { username: cleanUser, changed: true, coaResults };
};

export const listSoftReminderActiveUsernames = async (radiusSettingsOverride = null) => {
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    const rPool = await getRadiusPool(cfg);
    const addressList = cfg.softReminderAddressList || 'UNPAID';
    const [rows] = await rPool.query(
        "SELECT DISTINCT username FROM radreply WHERE attribute = 'Mikrotik-Address-List' AND value = ? ORDER BY username ASC",
        [addressList]
    );
    return (rows || []).map((r) => String(r.username || '').trim()).filter(Boolean);
};

export const isolateCustomerInRadius = async (username, radiusSettingsOverride = null) => {
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    await clearSoftReminderInRadius(username, cfg, { disconnect: false }).catch(() => {});
    await ensureIsolirGroup(cfg);
    await syncPppoeUserToRadius({ username, groupname: cfg.isolirGroupName }, cfg);
    const coaResults = await disconnectRadiusUser(username, cfg);
    return { username, groupname: cfg.isolirGroupName, coaResults };
};

export const restoreCustomerInRadius = async (username, targetGroupName, radiusSettingsOverride = null) => {
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    await clearSoftReminderInRadius(username, cfg, { disconnect: false }).catch(() => {});
    await syncPppoeUserToRadius({ username, groupname: targetGroupName }, cfg);
    const coaResults = await disconnectRadiusUser(username, cfg);
    return { username, groupname: targetGroupName, coaResults };
};

export const deleteRadiusUser = async (username, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return;
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query('DELETE FROM radcheck WHERE username = ?', [cleanUser]);
    await rPool.query('DELETE FROM radreply WHERE username = ?', [cleanUser]);
    await rPool.query('DELETE FROM radusergroup WHERE username = ?', [cleanUser]);
    await disconnectRadiusUser(cleanUser, radiusSettingsOverride);
};

export const disableRadiusUser = async (username, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return { username: cleanUser, disabled: true };
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query('DELETE FROM radcheck WHERE username = ? AND attribute = ?', [cleanUser, 'Auth-Type']);
    await rPool.query(
        'INSERT INTO radcheck (username, attribute, op, value) VALUES (?, ?, ?, ?)',
        [cleanUser, 'Auth-Type', ':=', 'Reject']
    );
    const coaResults = await disconnectRadiusUser(cleanUser, radiusSettingsOverride);
    return { username: cleanUser, disabled: true, coaResults };
};

export const enableRadiusUser = async (username, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return { username: cleanUser, disabled: false };
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query(
        'DELETE FROM radcheck WHERE username = ? AND attribute = ? AND value = ?',
        [cleanUser, 'Auth-Type', 'Reject']
    );
    return { username: cleanUser, disabled: false };
};

export const formatUptimeSeconds = (seconds) => {
    const total = Math.max(0, Math.floor(Number(seconds || 0)));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${hours}h`);
    if (mins > 0 || hours > 0 || days > 0) parts.push(`${mins}m`);
    parts.push(`${secs}s`);
    return parts.join('');
};

export const parseDurationToSeconds = (raw) => {
    if (raw == null) return 0;
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.floor(raw));
    const str = String(raw).trim().toLowerCase();
    if (!str) return 0;
    if (/^\d+$/.test(str)) return Number(str);

    // Handle HH:MM:SS
    const hms = str.match(/^(\d+):(\d{1,2}):(\d{1,2})$/);
    if (hms) {
        return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
    }

    // Handle RouterOS-style durations like 1w2d3h4m5s or 30d / 12h
    let total = 0;
    const regex = /(\d+)\s*(w|d|h|m|s)/g;
    let match;
    while ((match = regex.exec(str)) !== null) {
        const val = Number(match[1]);
        const unit = match[2];
        if (unit === 'w') total += val * 7 * 86400;
        else if (unit === 'd') total += val * 86400;
        else if (unit === 'h') total += val * 3600;
        else if (unit === 'm') total += val * 60;
        else if (unit === 's') total += val;
    }
    return total;
};

export const getActiveRadiusSessions = async ({ nasIp = null, type = null } = {}, radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    let sql = `
        SELECT
            radacctid,
            acctsessionid,
            username,
            nasipaddress,
            nasporttype,
            acctstarttime,
            acctsessiontime,
            acctinputoctets,
            acctoutputoctets,
            callingstationid,
            framedipaddress,
            framedprotocol
        FROM radacct
        WHERE acctstoptime IS NULL
    `;
    const params = [];
    if (nasIp) {
        sql += ' AND nasipaddress = ?';
        params.push(String(nasIp).trim());
    }
    if (type === 'pppoe') {
        sql += " AND LOWER(COALESCE(framedprotocol, '')) = 'ppp'";
    } else if (type === 'hotspot') {
        sql += " AND LOWER(COALESCE(framedprotocol, '')) <> 'ppp'";
    }
    sql += ' ORDER BY acctstarttime DESC LIMIT 500';
    const [rows] = await rPool.query(sql, params);
    return rows;
};

export const getActivePppoeSessions = async (opts = {}, radiusSettingsOverride = null) => {
    const rows = await getActiveRadiusSessions({ ...opts, type: 'pppoe' }, radiusSettingsOverride);
    return rows.map((row) => ({
        id: String(row.radacctid || row.acctsessionid || row.username),
        name: row.username,
        service: 'pppoe',
        callerId: row.callingstationid || '',
        address: row.framedipaddress || '',
        uptime: formatUptimeSeconds(row.acctsessiontime || (row.acctstarttime ? (Date.now() - new Date(row.acctstarttime).getTime()) / 1000 : 0)),
        nasIp: row.nasipaddress || '',
        sessionId: row.acctsessionid || '',
    }));
};

export const getActiveHotspotSessions = async (opts = {}, radiusSettingsOverride = null) => {
    const rows = await getActiveRadiusSessions({ ...opts, type: 'hotspot' }, radiusSettingsOverride);
    return rows.map((row) => ({
        id: String(row.radacctid || row.acctsessionid || row.username),
        user: row.username,
        address: row.framedipaddress || '',
        macAddress: row.callingstationid || '',
        uptime: formatUptimeSeconds(row.acctsessiontime || (row.acctstarttime ? (Date.now() - new Date(row.acctstarttime).getTime()) / 1000 : 0)),
        bytesIn: Number(row.acctinputoctets || 0),
        bytesOut: Number(row.acctoutputoctets || 0),
        nasIp: row.nasipaddress || '',
        sessionId: row.acctsessionid || '',
    }));
};

export const kickRadiusSessionById = async (idOrUsername, radiusSettingsOverride = null) => {
    const key = String(idOrUsername || '').trim();
    if (!key) throw new Error('Session ID atau username wajib diisi.');

    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    const rPool = await getRadiusPool(cfg);

    const isNumericId = /^\d+$/.test(key);
    const [rows] = await rPool.query(
        isNumericId
            ? 'SELECT radacctid, acctsessionid, username, nasipaddress, framedipaddress FROM radacct WHERE (radacctid = ? OR acctsessionid = ? OR username = ?) AND acctstoptime IS NULL LIMIT 5'
            : 'SELECT radacctid, acctsessionid, username, nasipaddress, framedipaddress FROM radacct WHERE (acctsessionid = ? OR username = ?) AND acctstoptime IS NULL LIMIT 5',
        isNumericId ? [Number(key), key, key] : [key, key]
    );

    if (rows.length === 0) {
        return disconnectRadiusUser(key, cfg);
    }

    const [nasList] = await rPool.query('SELECT nasname, ports, secret FROM nas');
    const nasMap = new Map(nasList.map((n) => [String(n.nasname).trim(), n]));
    const results = [];

    for (const sess of rows) {
        const nas = nasMap.get(String(sess.nasipaddress || '').trim());
        if (nas) {
            const res = await sendCoaDisconnect({
                nasIp: nas.nasname,
                coaPort: nas.ports || cfg.defaultCoaPort,
                secret: nas.secret,
                username: sess.username,
                sessionId: sess.acctsessionid,
                framedIp: sess.framedipaddress,
            });
            results.push({ nasIp: nas.nasname, username: sess.username, ...res });
        } else {
            const fallbackRes = await disconnectRadiusUser(sess.username, cfg);
            results.push(...fallbackRes);
        }
    }

    return results;
};

export const getRadiusUserTraffic = async (username, radiusSettingsOverride = null) => {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return { rx: 0, tx: 0, online: false };
    try {
        const rPool = await getRadiusPool(radiusSettingsOverride);
        const [rows] = await rPool.query(
            `SELECT acctinputoctets, acctoutputoctets, acctsessiontime, framedipaddress, nasipaddress
             FROM radacct
             WHERE username = ? AND acctstoptime IS NULL
             ORDER BY acctstarttime DESC LIMIT 1`,
            [cleanUser]
        );
        if (rows.length === 0) {
            return { rx: 0, tx: 0, online: false };
        }
        const sess = rows[0];
        return {
            rx: 0,
            tx: 0,
            online: true,
            inputOctets: Number(sess.acctinputoctets || 0),
            outputOctets: Number(sess.acctoutputoctets || 0),
            sessionTime: Number(sess.acctsessiontime || 0),
            framedIp: sess.framedipaddress || '',
            nasIp: sess.nasipaddress || '',
        };
    } catch {
        return { rx: 0, tx: 0, online: false };
    }
};

export const ipv4ToInt = (ip) => {
    const clean = String(ip || '').trim();
    const parts = clean.split('.');
    if (parts.length !== 4) return null;
    let acc = 0;
    for (const part of parts) {
        if (!/^\d+$/.test(part)) return null;
        const num = Number(part);
        if (num < 0 || num > 255) return null;
        acc = (acc * 256) + num;
    }
    return acc;
};

export const intToIpv4 = (num) => {
    const n = Number(num);
    if (!Number.isFinite(n) || n < 0 || n > 0xFFFFFFFF) return '';
    return [
        (n >>> 24) & 255,
        (n >>> 16) & 255,
        (n >>> 8) & 255,
        n & 255,
    ].join('.');
};

export const expandIpv4Range = (startIp, endIp, maxIps = 4096) => {
    const startInt = ipv4ToInt(startIp);
    const endInt = ipv4ToInt(endIp);
    if (startInt === null) throw new Error('Start IP tidak valid (gunakan format IPv4, contoh: 10.50.0.2).');
    if (endInt === null) throw new Error('End IP tidak valid (gunakan format IPv4, contoh: 10.50.0.254).');
    if (startInt > endInt) throw new Error('Start IP tidak boleh lebih besar dari End IP.');
    const count = (endInt - startInt) + 1;
    if (count > maxIps) {
        throw new Error(`Jumlah IP dalam 1 pool maksimal ${maxIps} IP (range Anda berisi ${count} IP).`);
    }
    const ips = [];
    for (let cur = startInt; cur <= endInt; cur += 1) {
        ips.push(intToIpv4(cur));
    }
    return ips;
};

const ensureRadippoolTable = async (rPool) => {
    await rPool.query(RADIUS_SCHEMA_STATEMENTS[RADIUS_SCHEMA_STATEMENTS.length - 1]);
};

export const listRadiusIpPools = async (radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await ensureRadippoolTable(rPool);
    const [rows] = await rPool.query(
        `SELECT
            pool_name AS poolName,
            COUNT(*) AS totalIps,
            SUM(CASE WHEN expiry_time IS NOT NULL AND expiry_time > NOW() THEN 1 ELSE 0 END) AS usedIps,
            MIN(INET_ATON(framedipaddress)) AS minIpNum,
            MAX(INET_ATON(framedipaddress)) AS maxIpNum
         FROM radippool
         GROUP BY pool_name
         ORDER BY pool_name ASC`
    );
    return rows.map((row) => {
        const totalIps = Number(row.totalIps || 0);
        const usedIps = Number(row.usedIps || 0);
        return {
            poolName: String(row.poolName || ''),
            startIp: row.minIpNum != null ? intToIpv4(Number(row.minIpNum)) : '',
            endIp: row.maxIpNum != null ? intToIpv4(Number(row.maxIpNum)) : '',
            totalIps,
            usedIps,
            availableIps: Math.max(0, totalIps - usedIps),
        };
    });
};

export const createRadiusIpPool = async ({ poolName, startIp, endIp, replace = false }, radiusSettingsOverride = null) => {
    const cleanName = String(poolName || '').trim();
    if (!cleanName || cleanName.length > 30 || !/^[a-zA-Z0-9._-]+$/.test(cleanName)) {
        throw new Error('Nama IP Pool wajib diisi (maks 30 karakter, hanya huruf, angka, titik, strip, underscore).');
    }
    const ips = expandIpv4Range(startIp, endIp, 4096);
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await ensureRadippoolTable(rPool);

    const [[existing]] = await rPool.query(
        'SELECT COUNT(*) AS cnt FROM radippool WHERE pool_name = ?',
        [cleanName]
    );
    if (Number(existing?.cnt || 0) > 0) {
        if (!replace) {
            throw new Error(`IP Pool "${cleanName}" sudah ada. Hapus dulu atau gunakan nama lain.`);
        }
        await rPool.query('DELETE FROM radippool WHERE pool_name = ?', [cleanName]);
    }

    const CHUNK_SIZE = 500;
    for (let i = 0; i < ips.length; i += CHUNK_SIZE) {
        const chunk = ips.slice(i, i + CHUNK_SIZE);
        const placeholders = chunk.map(() => "(?, ?, '', '', '', '1970-01-01 00:00:01', '', '')").join(', ');
        const params = [];
        for (const ip of chunk) {
            params.push(cleanName, ip);
        }
        await rPool.query(
            `INSERT INTO radippool (pool_name, framedipaddress, nasipaddress, calledstationid, callingstationid, expiry_time, username, pool_key)
             VALUES ${placeholders}`,
            params
        );
    }

    return {
        poolName: cleanName,
        startIp: ips[0],
        endIp: ips[ips.length - 1],
        totalIps: ips.length,
        usedIps: 0,
        availableIps: ips.length,
    };
};

export const deleteRadiusIpPool = async (poolName, radiusSettingsOverride = null) => {
    const cleanName = String(poolName || '').trim();
    if (!cleanName) return;
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await ensureRadippoolTable(rPool);
    await rPool.query('DELETE FROM radippool WHERE pool_name = ?', [cleanName]);
    await rPool.query("DELETE FROM radgroupcheck WHERE attribute = 'Pool-Name' AND value = ?", [cleanName]);
};

export const releaseRadiusIpPoolLeases = async (poolName, radiusSettingsOverride = null) => {
    const cleanName = String(poolName || '').trim();
    if (!cleanName) throw new Error('Nama IP Pool wajib diisi.');
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await ensureRadippoolTable(rPool);
    const [res] = await rPool.query(
        `UPDATE radippool
         SET expiry_time = '1970-01-01 00:00:01', username = '', nasipaddress = '', calledstationid = '', callingstationid = '', pool_key = ''
         WHERE pool_name = ?`,
        [cleanName]
    );
    return { poolName: cleanName, releasedCount: Number(res.affectedRows || 0) };
};

export const listRadiusProfiles = async (radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    const [[replyRows], [checkRows]] = await Promise.all([
        rPool.query('SELECT groupname, attribute, value FROM radgroupreply ORDER BY groupname ASC, id ASC'),
        rPool.query("SELECT groupname, attribute, value FROM radgroupcheck WHERE attribute = 'Pool-Name' ORDER BY groupname ASC, id ASC"),
    ]);
    const map = new Map();
    const ensureEntry = (groupname) => {
        if (!map.has(groupname)) {
            map.set(groupname, {
                id: groupname,
                name: groupname,
                rateLimit: '',
                localAddress: '',
                remoteAddress: '',
                remoteAddressPool: '',
                radiusIpPool: '',
                addressList: '',
                mikrotikGroup: '',
            });
        }
        return map.get(groupname);
    };

    for (const row of replyRows) {
        const groupname = String(row.groupname || '').trim();
        if (!groupname) continue;
        const profile = ensureEntry(groupname);
        if (row.attribute === 'Mikrotik-Rate-Limit') profile.rateLimit = row.value || '';
        else if (row.attribute === 'Framed-Pool') {
            profile.remoteAddress = row.value || '';
            profile.remoteAddressPool = row.value || '';
        } else if (row.attribute === 'Mikrotik-Address-List') profile.addressList = row.value || '';
        else if (row.attribute === 'Framed-IP-Address') profile.localAddress = row.value || '';
        else if (row.attribute === 'Mikrotik-Group') profile.mikrotikGroup = row.value || '';
    }

    for (const row of checkRows) {
        const groupname = String(row.groupname || '').trim();
        if (!groupname) continue;
        const profile = ensureEntry(groupname);
        if (row.attribute === 'Pool-Name') profile.radiusIpPool = row.value || '';
    }

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
};

export const upsertRadiusProfile = async ({
    name,
    rateLimit = '',
    localAddress = '',
    remoteAddress = '',
    remoteAddressPool = '',
    radiusIpPool = '',
    addressList = '',
    mikrotikGroup = '',
}, radiusSettingsOverride = null) => {
    const groupname = String(name || '').trim();
    if (!groupname) throw new Error('Nama profile RADIUS wajib diisi.');

    const resolvedPool = String(remoteAddressPool || remoteAddress || '').trim();
    const resolvedRadiusIpPool = String(radiusIpPool || '').trim();
    const resolvedGroup = String(mikrotikGroup || '').trim();
    const resolvedRateLimit = String(rateLimit || '').trim();
    const resolvedAddressList = String(addressList || '').trim();

    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query('DELETE FROM radgroupreply WHERE groupname = ?', [groupname]);
    await rPool.query("DELETE FROM radgroupcheck WHERE groupname = ? AND attribute = 'Pool-Name'", [groupname]);

    const attrs = [];
    if (resolvedGroup) {
        attrs.push({ attribute: 'Mikrotik-Group', op: ':=', value: resolvedGroup });
    }
    if (resolvedRateLimit) {
        attrs.push({ attribute: 'Mikrotik-Rate-Limit', op: ':=', value: resolvedRateLimit });
    }
    if (resolvedPool) {
        attrs.push({ attribute: 'Framed-Pool', op: ':=', value: resolvedPool });
    }
    if (resolvedAddressList) {
        attrs.push({ attribute: 'Mikrotik-Address-List', op: ':=', value: resolvedAddressList });
    }
    // Ensure at least one attribute exists so the profile remains visible
    if (attrs.length === 0 && !resolvedRadiusIpPool) {
        attrs.push({ attribute: 'Mikrotik-Group', op: ':=', value: groupname });
    }
    // Note: Do NOT write Framed-IP-Address into radgroupreply (it assigns a single static client IP to all users in the group,
    // overriding Framed-Pool and causing immediate PPP disconnects). Local Address is configured on MikroTik's /ppp profile.

    for (const attr of attrs) {
        await rPool.query(
            'INSERT INTO radgroupreply (groupname, attribute, op, value) VALUES (?, ?, ?, ?)',
            [groupname, attr.attribute, attr.op, attr.value]
        );
    }

    if (resolvedRadiusIpPool) {
        await rPool.query(
            "INSERT INTO radgroupcheck (groupname, attribute, op, value) VALUES (?, 'Pool-Name', ':=', ?)",
            [groupname, resolvedRadiusIpPool]
        );
    }

    return {
        id: groupname,
        name: groupname,
        rateLimit: resolvedRateLimit,
        localAddress: String(localAddress || '').trim(),
        remoteAddress: resolvedPool,
        remoteAddressPool: resolvedPool,
        radiusIpPool: resolvedRadiusIpPool,
        addressList: resolvedAddressList,
        mikrotikGroup: resolvedGroup || (attrs.length === 1 && attrs[0].attribute === 'Mikrotik-Group' ? groupname : ''),
    };
};

export const deleteRadiusProfile = async (name, radiusSettingsOverride = null) => {
    const groupname = String(name || '').trim();
    if (!groupname) return;
    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query('DELETE FROM radgroupreply WHERE groupname = ?', [groupname]);
    await rPool.query('DELETE FROM radgroupcheck WHERE groupname = ?', [groupname]);
};

export const syncHotspotProfileToRadius = async (profile, radiusSettingsOverride = null) => {
    if (!profile) return null;
    const groupname = String(profile.name || '').trim();
    if (!groupname) return null;

    const rPool = await getRadiusPool(radiusSettingsOverride);
    await rPool.query('DELETE FROM radgroupreply WHERE groupname = ?', [groupname]);
    await rPool.query('DELETE FROM radgroupcheck WHERE groupname = ?', [groupname]);

    const rateLimit = String(profile.rateLimit || profile.rate_limit || '').trim();
    if (rateLimit) {
        await rPool.query(
            'INSERT INTO radgroupreply (groupname, attribute, op, value) VALUES (?, ?, ?, ?)',
            [groupname, 'Mikrotik-Rate-Limit', ':=', rateLimit]
        );
    }

    const sessionTimeoutSec = parseDurationToSeconds(profile.sessionTimeout || profile.session_timeout || profile.validity || '');
    if (sessionTimeoutSec > 0) {
        await rPool.query(
            'INSERT INTO radgroupreply (groupname, attribute, op, value) VALUES (?, ?, ?, ?)',
            [groupname, 'Session-Timeout', ':=', String(sessionTimeoutSec)]
        );
    }

    const sharedUsers = Number(profile.sharedUsers || profile.shared_users || 1);
    if (sharedUsers > 0) {
        await rPool.query(
            'INSERT INTO radgroupcheck (groupname, attribute, op, value) VALUES (?, ?, ?, ?)',
            [groupname, 'Simultaneous-Use', ':=', String(Math.floor(sharedUsers))]
        );
    }

    return { groupname, rateLimit, sessionTimeoutSec, sharedUsers };
};

export const listRadiusUsers = async (radiusSettingsOverride = null) => {
    const rPool = await getRadiusPool(radiusSettingsOverride);
    const [checkRows] = await rPool.query('SELECT username, attribute, value FROM radcheck');
    const [groupRows] = await rPool.query('SELECT username, groupname FROM radusergroup ORDER BY priority ASC');
    const [activeRows] = await rPool.query('SELECT DISTINCT username FROM radacct WHERE acctstoptime IS NULL');

    const activeSet = new Set(activeRows.map((r) => String(r.username || '').trim()));
    const groupMap = new Map();
    for (const g of groupRows) {
        const u = String(g.username || '').trim();
        if (u && !groupMap.has(u)) groupMap.set(u, String(g.groupname || '').trim());
    }

    const userMap = new Map();
    for (const row of checkRows) {
        const u = String(row.username || '').trim();
        if (!u) continue;
        if (!userMap.has(u)) {
            userMap.set(u, {
                id: u,
                name: u,
                password: '',
                service: 'pppoe',
                profile: groupMap.get(u) || 'default',
                comment: '',
                disabled: false,
                active: activeSet.has(u),
            });
        }
        const entry = userMap.get(u);
        if (row.attribute === 'Cleartext-Password') entry.password = row.value || '';
        if (row.attribute === 'Auth-Type' && String(row.value || '').toLowerCase() === 'reject') entry.disabled = true;
    }

    return Array.from(userMap.values());
};

export const getLocalRadiusPorts = () => {
    const authPort = Number(process.env.RADIUS_AUTH_PORT || 1812) || 1812;
    const acctPort = Number(process.env.RADIUS_ACCT_PORT || 1813) || 1813;
    const localRadiusEnabled = String(process.env.START_LOCAL_RADIUS ?? 'true').toLowerCase() !== 'false';
    return {
        authPort,
        acctPort,
        isCustomPort: authPort !== 1812 || acctPort !== 1813,
        localRadiusEnabled,
        instanceName: String(process.env.APP_INSTANCE_NAME || 'app').trim() || 'app',
    };
};

export const generateMikrotikRadiusScript = ({
    radiusServerIp = '<IP-SERVER-RADIUS>',
    radiusSecret = '<SECRET-NAS>',
    nasIp = '',
    authPort = null,
    acctPort = null,
    coaPort = 3799,
    isolirProfileName = 'ISOLIR',
    isolirPoolName = 'pool-isolir',
    isolirAddressList = 'ISOLIR',
    isolirRateLimit = '128k/128k',
    isolirRedirectHost = '<IP-OR-DOMAIN-BILLING>',
    rosVersion = 'v7',
}) => {
    const localPorts = getLocalRadiusPorts();
    const resolvedAuthPort = Number(authPort || localPorts.authPort) || 1812;
    const resolvedAcctPort = Number(acctPort || localPorts.acctPort) || 1813;
    const resolvedCoaPort = Number(coaPort || 3799) || 3799;
    const isV6 = String(rosVersion || '').toLowerCase().includes('6');
    const srcAddrPart = nasIp && /^\d+\.\d+\.\d+\.\d+$/.test(String(nasIp).trim())
        ? ` src-address=${String(nasIp).trim()}`
        : '';

    const isIpv4 = (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(v || '').trim());
    const cleanRadiusHost = String(radiusServerIp || '<IP-SERVER-RADIUS>').trim();
    const radiusAddrExpr = isIpv4(cleanRadiusHost) || cleanRadiusHost.startsWith('<')
        ? cleanRadiusHost
        : `[:resolve "${cleanRadiusHost}"]`;

    const rawIsolirTarget = String(isolirRedirectHost || cleanRadiusHost).trim();
    const isFullUrl = /^https?:\/\//i.test(rawIsolirTarget) || (rawIsolirTarget.includes('/') && !rawIsolirTarget.startsWith('<'));

    let isolirHostOnly = rawIsolirTarget;
    let isolirUrlV7 = rawIsolirTarget;
    let isolirUrlV6 = rawIsolirTarget;

    if (isFullUrl) {
        try {
            const parsed = new URL(/^https?:\/\//i.test(rawIsolirTarget) ? rawIsolirTarget : `http://${rawIsolirTarget}`);
            isolirHostOnly = parsed.hostname;
            isolirUrlV7 = parsed.toString();
            // RouterOS v6 proxy redirect-to automatically prepends http:// if scheme is omitted; strip scheme for v6 compatibility
            isolirUrlV6 = `${parsed.host}${parsed.pathname}${parsed.search}`;
        } catch {
            isolirHostOnly = rawIsolirTarget.replace(/^https?:\/\//i, '').split('/')[0];
            isolirUrlV6 = rawIsolirTarget.replace(/^https?:\/\//i, '');
            isolirUrlV7 = rawIsolirTarget;
        }
    }

    const isolirAddrExpr = isIpv4(isolirHostOnly) || isolirHostOnly.startsWith('<')
        ? isolirHostOnly
        : `[:resolve "${isolirHostOnly}"]`;

    const buildIsolirFirewallBlock = (versionLabel) => {
        if (isFullUrl) {
            const proxyRedirectRule = isV6
                ? `/ip proxy access add action=deny redirect-to="${isolirUrlV6}" comment="REDIRECT-ISOLIR-URL"`
                : `/ip proxy access add action=redirect action-data="${isolirUrlV7}" comment="REDIRECT-ISOLIR-URL"`;
            return `# 6. Web Proxy & Firewall Redirect Halaman Isolir (${versionLabel} — URL Redirect)
/ip proxy set enabled=yes port=8080
/ip proxy access add dst-host=${isolirHostOnly} action=allow comment="ALLOW-ISOLIR-HOST"
${proxyRedirectRule}
/ip firewall nat add chain=dstnat protocol=tcp dst-port=80 src-address-list=${isolirAddressList} action=redirect to-ports=8080 comment="REDIRECT-ISOLIR-HTTP"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} dst-address=${isolirAddrExpr} action=accept comment="ALLOW-ISOLIR-PAGE"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} protocol=udp dst-port=53 action=accept comment="ALLOW-ISOLIR-DNS"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} action=drop comment="DROP-ISOLIR-INTERNET"`;
        }
        return `# 6. Firewall NAT & Filter Halaman Isolir (${versionLabel})
/ip firewall nat add chain=dstnat protocol=tcp dst-port=80 src-address-list=${isolirAddressList} action=dst-nat to-addresses=${isolirAddrExpr} to-ports=80 comment="REDIRECT-ISOLIR-HTTP"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} dst-address=${isolirAddrExpr} action=accept comment="ALLOW-ISOLIR-PAGE"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} protocol=udp dst-port=53 action=accept comment="ALLOW-ISOLIR-DNS"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} action=drop comment="DROP-ISOLIR-INTERNET"`;
    };

    if (isV6) {
        return `# ============================================================
# Konfigurasi MikroTik RouterOS v6 — RizkiTechBill Full RADIUS
# Auth UDP ${resolvedAuthPort} | Acct UDP ${resolvedAcctPort} | CoA UDP ${resolvedCoaPort}
# ============================================================

# 1. Tambahkan RADIUS Server (PPPoE & Hotspot)
/radius add service=ppp,hotspot address=${radiusAddrExpr} secret="${radiusSecret}" authentication-port=${resolvedAuthPort} accounting-port=${resolvedAcctPort} timeout=3000ms${srcAddrPart} comment="RizkiTechBill-RADIUS"

# 2. Aktifkan CoA / Disconnect (Port UDP ${resolvedCoaPort})
/radius incoming set accept=yes port=${resolvedCoaPort}

# 3. Aktifkan RADIUS pada PPPoE Server (interim-update 1m agar traffic cepat update)
/ppp aaa set use-radius=yes accounting=yes interim-update=1m

# 4. Aktifkan RADIUS & Accounting pada semua Hotspot Server Profile
/ip hotspot profile set [find] use-radius=yes radius-accounting=yes radius-interim-update=1m

# 5. Pool & Profile Isolir
/ip pool add name=${isolirPoolName} ranges=10.250.0.2-10.250.0.254
/ppp profile add name=${isolirProfileName} local-address=10.250.0.1 remote-address=${isolirPoolName} address-list=${isolirAddressList} rate-limit=${isolirRateLimit}

${buildIsolirFirewallBlock('RouterOS v6')}
`;
    }

    return `# ============================================================
# Konfigurasi MikroTik RouterOS v7 — RizkiTechBill Full RADIUS
# Auth UDP ${resolvedAuthPort} | Acct UDP ${resolvedAcctPort} | CoA UDP ${resolvedCoaPort}
# ============================================================

# 1. Tambahkan RADIUS Server (PPPoE & Hotspot)
/radius add service=ppp,hotspot address=${radiusAddrExpr} secret="${radiusSecret}" authentication-port=${resolvedAuthPort} accounting-port=${resolvedAcctPort} timeout=3s${srcAddrPart} comment="RizkiTechBill-RADIUS"

# 2. Aktifkan CoA / Disconnect (Port UDP ${resolvedCoaPort})
/radius incoming set accept=yes port=${resolvedCoaPort}

# 3. Aktifkan RADIUS pada PPPoE Server (interim-update 1m agar traffic cepat update)
/ppp aaa set use-radius=yes accounting=yes interim-update=1m

# 4. Aktifkan RADIUS & Accounting pada semua Hotspot Server Profile
/ip hotspot profile set [find] use-radius=yes radius-accounting=yes radius-interim-update=1m

# 5. Pool & Profile Isolir
/ip pool add name=${isolirPoolName} ranges=10.250.0.2-10.250.0.254
/ppp profile add name=${isolirProfileName} local-address=10.250.0.1 remote-address=${isolirPoolName} address-list=${isolirAddressList} rate-limit=${isolirRateLimit}

${buildIsolirFirewallBlock('RouterOS v7')}
`;
};

export const generateMikrotikRadiusScriptsBundle = (opts = {}) => {
    const localPorts = getLocalRadiusPorts();
    const authPort = Number(opts.authPort || localPorts.authPort) || 1812;
    const acctPort = Number(opts.acctPort || localPorts.acctPort) || 1813;
    const coaPort = Number(opts.coaPort || 3799) || 3799;
    return {
        authPort,
        acctPort,
        coaPort,
        isCustomPort: localPorts.isCustomPort,
        ros6: generateMikrotikRadiusScript({ ...opts, authPort, acctPort, coaPort, rosVersion: 'v6' }),
        ros7: generateMikrotikRadiusScript({ ...opts, authPort, acctPort, coaPort, rosVersion: 'v7' }),
    };
};

export const generateMikrotikSoftReminderScript = ({
    reminderUrl = 'https://billing.domainanda.com/#unpaid-reminder',
    addressList = 'UNPAID',
    intervalHours = 4,
    rosVersion = 'v7',
} = {}) => {
    const isV6 = String(rosVersion || '').toLowerCase().includes('6');
    const cleanList = String(addressList || 'UNPAID').trim() || 'UNPAID';
    const seenList = `${cleanList}_SEEN`;
    const hours = Math.min(72, Math.max(1, Number(intervalHours || 4) || 4));
    const rawUrl = String(reminderUrl || 'https://billing.domainanda.com/#unpaid-reminder').trim();

    let reminderHost = 'billing.domainanda.com';
    let urlV7 = rawUrl;
    let urlV6 = rawUrl.replace(/^https?:\/\//i, '');
    try {
        const parsed = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
        reminderHost = parsed.hostname;
        urlV7 = parsed.toString();
        urlV6 = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch (_) {}

    const proxyRule = isV6
        ? `/ip proxy access add action=deny redirect-to="${urlV6}" comment="SOFT-REMINDER-REDIRECT"`
        : `/ip proxy access add action=redirect action-data="${urlV7}" comment="SOFT-REMINDER-REDIRECT"`;

    return `# ============================================================
# Soft Reminder (Unpaid Pre-Due) — MikroTik RouterOS ${isV6 ? 'v6' : 'v7'}
# Address-List: ${cleanList} | Cooldown: ${hours} jam (${Math.max(1, Math.floor(24 / hours))}x/hari)
# Internet TETAP AKTIF (tidak di-drop), hanya redirect HTTP berkala
# ============================================================

# 1. Aktifkan Web Proxy MikroTik (jika belum aktif)
/ip proxy set enabled=yes port=8080
/ip proxy access add dst-host=${reminderHost} action=allow comment="SOFT-REMINDER-ALLOW-BILLING"
${proxyRule}

# 2. Bypass redirect jika IP sudah masuk cooldown (${seenList}) — WAJIB di atas rule redirect
/ip firewall nat add chain=dstnat protocol=tcp dst-port=80 src-address-list=${seenList} action=accept comment="SOFT-REMINDER-BYPASS-COOLDOWN"

# 3. Redirect HTTP ke Web Proxy Soft Reminder untuk IP di list ${cleanList}
/ip firewall nat add chain=dstnat protocol=tcp dst-port=80 src-address-list=${cleanList} action=redirect to-ports=8080 comment="SOFT-REMINDER-HTTP-REDIRECT"

# 4. Catat IP ke cooldown (${seenList}) selama ${hours} jam setelah 1x kena redirect Web Proxy (port 8080)
/ip firewall filter add chain=input protocol=tcp dst-port=8080 src-address-list=${cleanList} action=add-src-to-address-list address-list=${seenList} address-list-timeout=${hours}h comment="SOFT-REMINDER-COOLDOWN-${hours}H"
`;
};

export const generateMikrotikSoftReminderScriptsBundle = (opts = {}) => ({
    ros6: generateMikrotikSoftReminderScript({ ...opts, rosVersion: 'v6' }),
    ros7: generateMikrotikSoftReminderScript({ ...opts, rosVersion: 'v7' }),
});

// ============================================================
// Import Parser: MikroTik .rsc / CSV / JSON -> PPPoE User List
// ============================================================

const parseRscKeyValues = (line) => {
    const result = {};
    const regex = /([a-zA-Z0-9_-]+)=("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\S+)/g;
    let match;
    while ((match = regex.exec(line)) !== null) {
        const key = match[1].toLowerCase();
        let val = match[2];
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        }
        result[key] = val;
    }
    return result;
};

const splitCsvLine = (line, delimiter = ',') => {
    const out = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i += 1;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === delimiter && !inQuotes) {
            out.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    out.push(current.trim());
    return out;
};

export const parseMikrotikPppoeImport = (rawContent = '', format = 'auto') => {
    const text = String(rawContent || '').replace(/^\uFEFF/, '').trim();
    if (!text) return [];

    const fmt = String(format || 'auto').toLowerCase();
    const rawItems = [];

    // 1. JSON format
    if (fmt === 'json' || (fmt === 'auto' && (text.startsWith('[') || text.startsWith('{')))) {
        try {
            const parsed = JSON.parse(text);
            const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.users) ? parsed.users : [parsed]);
            for (const item of arr) {
                if (!item || typeof item !== 'object') continue;
                rawItems.push({
                    name: item.name ?? item.username ?? '',
                    password: item.password ?? item.pass ?? '',
                    profile: item.profile ?? item.groupname ?? '',
                    service: item.service ?? 'pppoe',
                    comment: item.comment ?? '',
                    remoteAddress: item.remoteAddress ?? item['remote-address'] ?? item.framedIp ?? item.framed_ip ?? '',
                    disabled: item.disabled === true || String(item.disabled || '').toLowerCase() === 'yes' || String(item.disabled || '').toLowerCase() === 'true',
                });
            }
        } catch {
            if (fmt === 'json') throw new Error('Format JSON tidak valid.');
        }
    }

    // 2. RouterOS .rsc export format
    const looksLikeRsc = fmt === 'rsc'
        || (fmt === 'auto' && rawItems.length === 0 && (/\/ppp\s+secret/i.test(text) || /^\s*add\s+.*name=/im.test(text)));

    if (looksLikeRsc) {
        // Join RouterOS backslash line continuations (RouterOS keeps any space before '\', so join with '' to preserve mid-token wraps like `pro\n    file=GOLD`)
        const joined = text.replace(/\\\r?\n[ \t]*/g, '');
        const lines = joined.split(/\r?\n/);
        let inPppSecretSection = !/^\s*\/[a-z]/im.test(joined); // If no section header at all, accept standalone `add ...` lines

        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;

            if (/^\/ppp\s+secret\s+add\b/i.test(line)) {
                const kv = parseRscKeyValues(line.replace(/^\/ppp\s+secret\s+add\s+/i, ''));
                if (kv.name) {
                    rawItems.push({
                        name: kv.name,
                        password: kv.password || '',
                        profile: kv.profile || '',
                        service: kv.service || 'pppoe',
                        comment: kv.comment || '',
                        remoteAddress: kv['remote-address'] || '',
                        disabled: kv.disabled === 'yes' || kv.disabled === 'true',
                    });
                }
                continue;
            }

            if (/^\/ppp\s+secret\b/i.test(line)) {
                inPppSecretSection = true;
                continue;
            }

            if (line.startsWith('/')) {
                inPppSecretSection = false;
                continue;
            }

            if (inPppSecretSection && /^add\s+/i.test(line)) {
                const kv = parseRscKeyValues(line.replace(/^add\s+/i, ''));
                if (kv.name) {
                    rawItems.push({
                        name: kv.name,
                        password: kv.password || '',
                        profile: kv.profile || '',
                        service: kv.service || 'pppoe',
                        comment: kv.comment || '',
                        remoteAddress: kv['remote-address'] || '',
                        disabled: kv.disabled === 'yes' || kv.disabled === 'true',
                    });
                }
            }
        }
    }

    // 3. CSV / TSV format fallback
    if (rawItems.length === 0) {
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
        if (lines.length > 0) {
            const first = lines[0];
            const delimiter = first.includes('\t')
                ? '\t'
                : (first.split(';').length > first.split(',').length ? ';' : ',');
            const firstCols = splitCsvLine(first, delimiter).map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ''));
            const hasHeader = firstCols.some((c) => ['name', 'username', 'user', 'pppoeusername'].includes(c));

            const startIdx = hasHeader ? 1 : 0;
            const colIdx = (aliases, fallback) => {
                if (!hasHeader) return fallback;
                for (const a of aliases) {
                    const idx = firstCols.indexOf(a);
                    if (idx !== -1) return idx;
                }
                return -1;
            };

            const nameIdx = colIdx(['name', 'username', 'user', 'pppoeusername'], 0);
            const passIdx = colIdx(['password', 'pass', 'secret'], 1);
            const profIdx = colIdx(['profile', 'group', 'groupname', 'paket'], 2);
            const commentIdx = colIdx(['comment', 'customerid', 'notes', 'catatan'], 3);
            const ipIdx = colIdx(['remoteaddress', 'framedip', 'ip', 'ipaddress'], 4);
            const disIdx = colIdx(['disabled', 'status'], 5);

            for (let i = startIdx; i < lines.length; i += 1) {
                const cols = splitCsvLine(lines[i], delimiter);
                const name = nameIdx >= 0 ? (cols[nameIdx] || '') : '';
                if (!name) continue;
                const disRaw = disIdx >= 0 ? String(cols[disIdx] || '').toLowerCase() : '';
                rawItems.push({
                    name,
                    password: passIdx >= 0 ? (cols[passIdx] || '') : '',
                    profile: profIdx >= 0 ? (cols[profIdx] || '') : '',
                    service: 'pppoe',
                    comment: commentIdx >= 0 ? (cols[commentIdx] || '') : '',
                    remoteAddress: ipIdx >= 0 ? (cols[ipIdx] || '') : '',
                    disabled: ['yes', 'true', '1', 'disabled', 'inactive'].includes(disRaw),
                });
            }
        }
    }

    // Deduplicate case-insensitively (last valid entry wins)
    const dedupMap = new Map();
    for (const item of rawItems) {
        const cleanName = String(item.name || '').trim();
        if (!cleanName) continue;
        dedupMap.set(cleanName.toLowerCase(), {
            name: cleanName,
            password: String(item.password || '').trim(),
            profile: String(item.profile || '').trim(),
            service: String(item.service || 'pppoe').trim() || 'pppoe',
            comment: String(item.comment || '').trim(),
            remoteAddress: String(item.remoteAddress || '').trim(),
            disabled: Boolean(item.disabled),
        });
    }

    return Array.from(dedupMap.values());
};

const escapeRscString = (val) => String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/[\r\n]+/g, ' ');

export const exportPppoeUsersToMikrotikRsc = (users = []) => {
    const safeUsers = Array.isArray(users) ? users : [];
    const lines = [
        '# ============================================================',
        '# Export PPPoE Users — RizkiTechBill RADIUS -> MikroTik',
        `# Kompatibel: RouterOS v6 & RouterOS v7 | Total User: ${safeUsers.length}`,
        '# Cara import di MikroTik: upload file ini ke Files lalu jalankan:',
        '#   /import file-name=pppoe-users-mikrotik.rsc',
        '# ============================================================',
        '/ppp secret',
    ];

    for (const u of safeUsers) {
        const name = String(u?.name || '').trim();
        if (!name) continue;
        const password = String(u?.password || '');
        const profile = String(u?.profile || 'default').trim() || 'default';
        const service = String(u?.service || 'pppoe').trim() || 'pppoe';
        const comment = String(u?.comment || '').trim();
        const remoteAddress = String(u?.remoteAddress || u?.framedIp || '').trim();
        const disabled = u?.disabled ? 'yes' : 'no';

        const parts = [
            `name="${escapeRscString(name)}"`,
            `password="${escapeRscString(password)}"`,
            `profile="${escapeRscString(profile)}"`,
            `service=${service}`,
        ];
        if (remoteAddress && /^\d+\.\d+\.\d+\.\d+$/.test(remoteAddress)) {
            parts.push(`remote-address=${remoteAddress}`);
        }
        if (comment) {
            parts.push(`comment="${escapeRscString(comment)}"`);
        }
        parts.push(`disabled=${disabled}`);
        lines.push(`add ${parts.join(' ')}`);
    }

    lines.push('');
    return lines.join('\n');
};

const escapeCsvCell = (val) => {
    const s = String(val ?? '');
    if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
};

export const exportPppoeUsersToCsv = (users = []) => {
    const safeUsers = Array.isArray(users) ? users : [];
    const lines = ['name,password,profile,service,comment,remote-address,disabled'];
    for (const u of safeUsers) {
        const name = String(u?.name || '').trim();
        if (!name) continue;
        lines.push([
            escapeCsvCell(name),
            escapeCsvCell(u?.password || ''),
            escapeCsvCell(u?.profile || 'default'),
            escapeCsvCell(u?.service || 'pppoe'),
            escapeCsvCell(u?.comment || ''),
            escapeCsvCell(u?.remoteAddress || u?.framedIp || ''),
            u?.disabled ? 'yes' : 'no',
        ].join(','));
    }
    return `${lines.join('\n')}\n`;
};

export default {
    DEFAULT_RADIUS_SETTINGS,
    normalizeRadiusSettings,
    isRadiusActive,
    getRadiusPool,
    ensureRadiusSchema,
    testRadiusConnection,
    buildDisconnectPacket,
    sendCoaDisconnect,
    listNas,
    upsertNas,
    deleteNas,
    buildIsolirGroupAttributes,
    ensureIsolirGroup,
    syncPackageToRadius,
    syncPppoeUserToRadius,
    syncHotspotVoucherToRadius,
    syncHotspotProfileToRadius,
    disconnectRadiusUser,
    enableSoftReminderInRadius,
    clearSoftReminderInRadius,
    listSoftReminderActiveUsernames,
    isolateCustomerInRadius,
    restoreCustomerInRadius,
    deleteRadiusUser,
    disableRadiusUser,
    enableRadiusUser,
    formatUptimeSeconds,
    parseDurationToSeconds,
    getActiveRadiusSessions,
    getActivePppoeSessions,
    getActiveHotspotSessions,
    kickRadiusSessionById,
    getRadiusUserTraffic,
    listRadiusProfiles,
    upsertRadiusProfile,
    deleteRadiusProfile,
    ipv4ToInt,
    intToIpv4,
    expandIpv4Range,
    listRadiusIpPools,
    createRadiusIpPool,
    deleteRadiusIpPool,
    releaseRadiusIpPoolLeases,
    listRadiusUsers,
    getLocalRadiusPorts,
    generateMikrotikRadiusScript,
    generateMikrotikRadiusScriptsBundle,
    generateMikrotikSoftReminderScript,
    generateMikrotikSoftReminderScriptsBundle,
    parseMikrotikPppoeImport,
    exportPppoeUsersToMikrotikRsc,
    exportPppoeUsersToCsv,
};
