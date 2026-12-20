import crypto from 'crypto';
import dgram from 'dgram';
import mysql from 'mysql2/promise';
import pool from './db.js';
import { getSettings } from './utils.js';

export const DEFAULT_RADIUS_SETTINGS = {
    mode: 'mikrotik', // 'mikrotik' | 'radius' | 'hybrid'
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
};

let cachedExternalPool = null;
let cachedExternalKey = '';

export const normalizeRadiusSettings = (raw = {}) => {
    const ext = raw?.externalDb || {};
    const mode = ['mikrotik', 'radius', 'hybrid'].includes(String(raw?.mode || '').toLowerCase())
        ? String(raw.mode).toLowerCase()
        : 'mikrotik';
    const connectionType = String(raw?.connectionType || '').toLowerCase() === 'external' ? 'external' : 'local';
    return {
        mode,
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
    };
};

export const isRadiusActive = (settings) => {
    const cfg = normalizeRadiusSettings(settings?.radius);
    return cfg.mode === 'radius' || cfg.mode === 'hybrid';
};

export const isMikrotikApiActive = (settings) => {
    const cfg = normalizeRadiusSettings(settings?.radius);
    return cfg.mode === 'mikrotik' || cfg.mode === 'hybrid';
};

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

    await rPool.query('DELETE FROM radgroupreply WHERE groupname = ?', [groupname]);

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
        await rPool.query('DELETE FROM radusergroup WHERE username = ?', [cleanUser]);
        await rPool.query(
            'INSERT INTO radusergroup (username, groupname, priority) VALUES (?, ?, 1)',
            [cleanUser, String(groupname).trim()]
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
        await rPool.query('DELETE FROM radusergroup WHERE username = ?', [cleanUser]);
        await rPool.query(
            'INSERT INTO radusergroup (username, groupname, priority) VALUES (?, ?, 1)',
            [cleanUser, String(groupname).trim()]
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

export const isolateCustomerInRadius = async (username, radiusSettingsOverride = null) => {
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
    await ensureIsolirGroup(cfg);
    await syncPppoeUserToRadius({ username, groupname: cfg.isolirGroupName }, cfg);
    const coaResults = await disconnectRadiusUser(username, cfg);
    return { username, groupname: cfg.isolirGroupName, coaResults };
};

export const restoreCustomerInRadius = async (username, targetGroupName, radiusSettingsOverride = null) => {
    const settings = radiusSettingsOverride ? { radius: radiusSettingsOverride } : await getSettings();
    const cfg = normalizeRadiusSettings(settings?.radius);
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

export const getActiveRadiusSessions = async ({ nasIp = null } = {}, radiusSettingsOverride = null) => {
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
    sql += ' ORDER BY acctstarttime DESC LIMIT 500';
    const [rows] = await rPool.query(sql, params);
    return rows;
};

export const generateMikrotikRadiusScript = ({
    radiusServerIp = '<IP-SERVER-RADIUS>',
    radiusSecret = '<SECRET-NAS>',
    coaPort = 3799,
    isolirProfileName = 'ISOLIR',
    isolirPoolName = 'pool-isolir',
    isolirAddressList = 'ISOLIR',
    isolirRedirectHost = '<IP-OR-DOMAIN-BILLING>',
}) => {
    return `# ============================================================
# Konfigurasi MikroTik untuk RizkiTechBill RADIUS (PPPoE & Hotspot)
# ============================================================

# 1. Tambahkan RADIUS Server (PPP + Hotspot)
/radius add service=ppp,hotspot address=${radiusServerIp} secret="${radiusSecret}" authentication-port=1812 accounting-port=1813 timeout=3000ms

# 2. Aktifkan CoA / Disconnect (Port ${coaPort}) untuk Isolir & Ganti Paket Real-Time
/radius incoming set accept=yes port=${coaPort}

# 3. Aktifkan RADIUS pada PPPoE Server
/ppp aaa set use-radius=yes accounting=yes interim-update=5m

# 4. Aktifkan RADIUS pada Hotspot Server Profile (ganti 'hsprof1' sesuai nama profile Anda)
# /ip hotspot profile set hsprof1 use-radius=yes

# 5. Pool & Profile Isolir + Redirect ke Halaman Isolir
/ip pool add name=${isolirPoolName} ranges=10.250.0.2-10.250.0.254
/ppp profile add name=${isolirProfileName} local-address=10.250.0.1 remote-address=${isolirPoolName} address-list=${isolirAddressList} rate-limit=128k/128k

# 6. Firewall NAT & Filter untuk Mengarahkan Pelanggan ISOLIR ke Halaman Isolir
/ip firewall nat add chain=dstnat protocol=tcp dst-port=80 src-address-list=${isolirAddressList} action=dst-nat to-addresses=${isolirRedirectHost} to-ports=80 comment="REDIRECT-ISOLIR-HTTP"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} dst-address=${isolirRedirectHost} action=accept comment="ALLOW-ISOLIR-PAGE"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} protocol=udp dst-port=53 action=accept comment="ALLOW-ISOLIR-DNS"
/ip firewall filter add chain=forward src-address-list=${isolirAddressList} action=drop comment="DROP-ISOLIR-INTERNET"
`;
};

export default {
    DEFAULT_RADIUS_SETTINGS,
    normalizeRadiusSettings,
    isRadiusActive,
    isMikrotikApiActive,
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
    disconnectRadiusUser,
    isolateCustomerInRadius,
    restoreCustomerInRadius,
    deleteRadiusUser,
    getActiveRadiusSessions,
    generateMikrotikRadiusScript,
};
