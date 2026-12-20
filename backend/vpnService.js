import crypto from 'crypto';
import pool from './db.js';
import { getSettings } from './utils.js';
import radiusService from './radiusService.js';

export const DEFAULT_VPN_CONFIG = {
    serverAddress: '',
    defaultProtocol: 'wireguard', // 'wireguard' | 'l2tp' | 'pptp' | 'openvpn'
    wireguardInterface: 'wg1',
    wireguardPort: 51820,
    wireguardPublicKey: '',
    wireguardSubnet: '10.100.0.0/24',
    wireguardGatewayIp: '10.100.0.1',
    l2tpIpsecSecret: '',
    openvpnPort: 1194,
};

export const normalizeVpnConfig = (raw = {}) => {
    const protocol = ['wireguard', 'l2tp', 'pptp', 'openvpn'].includes(String(raw?.defaultProtocol || '').toLowerCase())
        ? String(raw.defaultProtocol).toLowerCase()
        : 'wireguard';
    const rawIface = String(raw?.wireguardInterface || 'wg1').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    return {
        serverAddress: String(raw?.serverAddress || '').trim(),
        defaultProtocol: protocol,
        wireguardInterface: rawIface || 'wg1',
        wireguardPort: Number(raw?.wireguardPort || 51820) || 51820,
        wireguardPublicKey: String(raw?.wireguardPublicKey || '').trim(),
        wireguardSubnet: String(raw?.wireguardSubnet || '10.100.0.0/24').trim() || '10.100.0.0/24',
        wireguardGatewayIp: String(raw?.wireguardGatewayIp || '10.100.0.1').trim() || '10.100.0.1',
        l2tpIpsecSecret: String(raw?.l2tpIpsecSecret || '').trim(),
        openvpnPort: Number(raw?.openvpnPort || 1194) || 1194,
    };
};

let vpnSchemaReady = false;

export const ensureVpnSchema = async () => {
    if (vpnSchemaReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS vpn_accounts (
            id INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,
            name VARCHAR(100) NOT NULL,
            protocol VARCHAR(20) NOT NULL DEFAULT 'wireguard',
            username VARCHAR(100) NOT NULL DEFAULT '',
            password VARCHAR(100) NOT NULL DEFAULT '',
            tunnel_ip VARCHAR(45) NOT NULL,
            wg_public_key VARCHAR(128) NOT NULL DEFAULT '',
            wg_private_key VARCHAR(128) NOT NULL DEFAULT '',
            wg_preshared_key VARCHAR(128) NOT NULL DEFAULT '',
            nas_secret VARCHAR(60) NOT NULL DEFAULT '',
            status VARCHAR(20) NOT NULL DEFAULT 'active',
            notes VARCHAR(255) NOT NULL DEFAULT '',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY uq_vpn_tunnel_ip (tunnel_ip)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    vpnSchemaReady = true;
};

/**
 * Generates a WireGuard-compatible Curve25519 keypair (base64 encoded 32-byte keys).
 */
export const generateWireguardKeypair = () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
    const pubDer = publicKey.export({ type: 'spki', format: 'der' });
    const privDer = privateKey.export({ type: 'pkcs8', format: 'der' });
    // Raw 32-byte key is the last 32 bytes of SPKI / PKCS8 DER for X25519
    const rawPublic = pubDer.subarray(pubDer.length - 32);
    const rawPrivate = privDer.subarray(privDer.length - 32);
    return {
        publicKey: rawPublic.toString('base64'),
        privateKey: rawPrivate.toString('base64'),
    };
};

export const suggestNextTunnelIp = async (gatewayIp = '10.100.0.1') => {
    await ensureVpnSchema();
    const parts = String(gatewayIp || '10.100.0.1').trim().split('.');
    const prefix = parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : '10.100.0';
    const [rows] = await pool.query('SELECT tunnel_ip FROM vpn_accounts');
    const used = new Set(rows.map((r) => String(r.tunnel_ip || '').trim()));
    used.add(`${prefix}.1`);

    for (let host = 2; host <= 254; host += 1) {
        const candidate = `${prefix}.${host}`;
        if (!used.has(candidate)) {
            return candidate;
        }
    }
    return `${prefix}.2`;
};

export const getVpnConfig = async () => {
    const settings = await getSettings();
    return normalizeVpnConfig(settings?.vpn);
};

export const saveVpnConfig = async (nextConfig = {}) => {
    const settings = await getSettings();
    const normalized = normalizeVpnConfig(nextConfig);
    const updated = { ...settings, vpn: normalized };
    await pool.query(
        'INSERT INTO settings (settings_key, settings_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE settings_value = ?',
        ['main', JSON.stringify(updated), JSON.stringify(updated)]
    );
    return normalized;
};

export const listVpnAccounts = async () => {
    await ensureVpnSchema();
    const [rows] = await pool.query('SELECT * FROM vpn_accounts ORDER BY id DESC');
    return rows;
};

export const createVpnAccount = async (payload = {}) => {
    await ensureVpnSchema();
    const vpnCfg = await getVpnConfig();
    const name = String(payload.name || '').trim();
    if (!name) throw new Error('Nama VPN / Router wajib diisi.');

    const protocol = ['wireguard', 'l2tp', 'pptp', 'openvpn'].includes(String(payload.protocol || '').toLowerCase())
        ? String(payload.protocol).toLowerCase()
        : vpnCfg.defaultProtocol;

    const tunnelIp = String(payload.tunnel_ip || '').trim() || await suggestNextTunnelIp(vpnCfg.wireguardGatewayIp);
    let wgPublicKey = String(payload.wg_public_key || '').trim();
    let wgPrivateKey = String(payload.wg_private_key || '').trim();
    const wgPresharedKey = String(payload.wg_preshared_key || '').trim();

    if (protocol === 'wireguard' && !wgPublicKey) {
        const pair = generateWireguardKeypair();
        wgPublicKey = pair.publicKey;
        wgPrivateKey = pair.privateKey;
    }

    const username = String(payload.username || '').trim() || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const password = String(payload.password || '').trim() || crypto.randomBytes(6).toString('hex');
    const nasSecret = String(payload.nas_secret || '').trim();
    const status = payload.status === 'disabled' ? 'disabled' : 'active';
    const notes = String(payload.notes || '').trim().slice(0, 255);

    const [res] = await pool.query(
        `INSERT INTO vpn_accounts
         (name, protocol, username, password, tunnel_ip, wg_public_key, wg_private_key, wg_preshared_key, nas_secret, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [name, protocol, username, password, tunnelIp, wgPublicKey, wgPrivateKey, wgPresharedKey, nasSecret, status, notes]
    );

    const [[created]] = await pool.query('SELECT * FROM vpn_accounts WHERE id = ?', [res.insertId]);
    return created;
};

export const updateVpnAccount = async (id, payload = {}) => {
    await ensureVpnSchema();
    const [[existing]] = await pool.query('SELECT * FROM vpn_accounts WHERE id = ?', [id]);
    if (!existing) throw new Error('Akun VPN tidak ditemukan.');

    const name = String(payload.name ?? existing.name).trim();
    if (!name) throw new Error('Nama VPN / Router wajib diisi.');

    const protocol = ['wireguard', 'l2tp', 'pptp', 'openvpn'].includes(String(payload.protocol ?? existing.protocol).toLowerCase())
        ? String(payload.protocol ?? existing.protocol).toLowerCase()
        : existing.protocol;

    const tunnelIp = String(payload.tunnel_ip ?? existing.tunnel_ip).trim();
    const username = String(payload.username ?? existing.username).trim();
    const password = String(payload.password ?? existing.password).trim();
    const wgPublicKey = String(payload.wg_public_key ?? existing.wg_public_key).trim();
    const wgPrivateKey = String(payload.wg_private_key ?? existing.wg_private_key).trim();
    const wgPresharedKey = String(payload.wg_preshared_key ?? existing.wg_preshared_key).trim();
    const nasSecret = String(payload.nas_secret ?? existing.nas_secret).trim();
    const status = (payload.status ?? existing.status) === 'disabled' ? 'disabled' : 'active';
    const notes = String(payload.notes ?? existing.notes).trim().slice(0, 255);

    await pool.query(
        `UPDATE vpn_accounts
         SET name = ?, protocol = ?, username = ?, password = ?, tunnel_ip = ?,
             wg_public_key = ?, wg_private_key = ?, wg_preshared_key = ?, nas_secret = ?, status = ?, notes = ?
         WHERE id = ?`,
        [name, protocol, username, password, tunnelIp, wgPublicKey, wgPrivateKey, wgPresharedKey, nasSecret, status, notes, id]
    );

    const [[updated]] = await pool.query('SELECT * FROM vpn_accounts WHERE id = ?', [id]);
    return updated;
};

export const deleteVpnAccount = async (id) => {
    await ensureVpnSchema();
    await pool.query('DELETE FROM vpn_accounts WHERE id = ?', [id]);
    return { success: true };
};

export const generateVpnMikrotikScripts = (account, vpnConfig = {}, options = {}) => {
    const cfg = normalizeVpnConfig(vpnConfig);
    const extraAllowed = Array.isArray(options?.extraAllowedIps)
        ? options.extraAllowedIps.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
    const serverAddr = cfg.serverAddress || '<IP-PUBLIC-VPS>';
    const ifaceName = `vpn-${String(account.name || 'radius').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)}`;
    const tunnelIp = account.tunnel_ip || '10.100.0.2';
    const gatewayIp = cfg.wireguardGatewayIp || '10.100.0.1';
    const proto = String(account.protocol || 'wireguard').toLowerCase();

    if (proto === 'wireguard') {
        const wgPort = cfg.wireguardPort || 51820;
        const wgIface = cfg.wireguardInterface || 'wg1';
        const serverPub = cfg.wireguardPublicKey || '<SERVER-WG-PUBLIC-KEY>';
        const clientPriv = account.wg_private_key || '<CLIENT-WG-PRIVATE-KEY>';
        const clientPub = account.wg_public_key || '<CLIENT-WG-PUBLIC-KEY>';
        const ros7 = `# ============================================================
# VPN WireGuard Client — RouterOS v7 (${account.name})
# Tunnel IP: ${tunnelIp} -> Server Gateway: ${gatewayIp}
# ============================================================
/interface wireguard add name="${ifaceName}" mtu=1420 private-key="${clientPriv}" comment="RizkiTechBill-VPN"
/interface wireguard peers add interface="${ifaceName}" public-key="${serverPub}" endpoint-address=${serverAddr} endpoint-port=${wgPort} allowed-address=${gatewayIp}/32,${cfg.wireguardSubnet} persistent-keepalive=25s comment="RizkiTechBill-Server"
/ip address add address=${tunnelIp}/24 interface="${ifaceName}" comment="RizkiTechBill-VPN-IP"
`;
        const ros6 = `# ============================================================
# Catatan RouterOS v6 (${account.name})
# ============================================================
# WireGuard hanya tersedia secara native di RouterOS v7+.
# Untuk RouterOS v6, ubah protokol akun VPN ini ke L2TP/IPSec, PPTP, atau OpenVPN,
# atau gunakan perintah L2TP berikut sebagai alternatif:
/interface l2tp-client add name="${ifaceName}" connect-to=${serverAddr} user="${account.username || 'vpnuser'}" password="${account.password || 'vpnpass'}" use-ipsec=yes ipsec-secret="${cfg.l2tpIpsecSecret || '<IPSEC-SECRET>'}" disabled=no comment="RizkiTechBill-VPN"
`;
        const allowedIpsExpr = Array.from(new Set([`${tunnelIp}/32`, ...extraAllowed])).join(',');
        const vpsCommand = `# ============================================================
# Command Tambah Peer di VPS Host (${wgIface}) — ${account.name} (${tunnelIp})${extraAllowed.length > 0 ? ` | Extra: ${extraAllowed.join(', ')}` : ''}
# ============================================================

# 1. Izinkan port WireGuard & trafik masuk di interface ${wgIface} (UFW):
sudo ufw allow ${wgPort}/udp
sudo ufw allow in on ${wgIface}

# 2. Aktifkan peer LIVE sekarang (tanpa restart WireGuard):
sudo wg set ${wgIface} peer ${clientPub} allowed-ips ${allowedIpsExpr}

# 3. Simpan permanen ke /etc/wireguard/${wgIface}.conf (agar tetap aktif setelah reboot):
sudo bash -c 'cat >> /etc/wireguard/${wgIface}.conf <<EOF

# Router: ${account.name} (${tunnelIp})
[Peer]
PublicKey = ${clientPub}
AllowedIPs = ${allowedIpsExpr}
EOF'

# (Opsional) Jika suatu saat ingin menghapus peer ini dari ${wgIface}:
# sudo wg set ${wgIface} peer ${clientPub} remove
`;
        return { ros6, ros7, vpsCommand, wgSetLine: `sudo wg set ${wgIface} peer ${clientPub} allowed-ips ${allowedIpsExpr}` };
    }

    if (proto === 'l2tp') {
        const ipsecPart = cfg.l2tpIpsecSecret
            ? ` use-ipsec=yes ipsec-secret="${cfg.l2tpIpsecSecret}"`
            : ' use-ipsec=no';
        const ros6 = `# ============================================================
# VPN L2TP/IPSec Client — RouterOS v6 (${account.name})
# ============================================================
/interface l2tp-client add name="${ifaceName}" connect-to=${serverAddr} user="${account.username}" password="${account.password}"${ipsecPart} allow-fast-path=no disabled=no comment="RizkiTechBill-VPN"
`;
        const ros7 = `# ============================================================
# VPN L2TP/IPSec Client — RouterOS v7 (${account.name})
# ============================================================
/interface l2tp-client add name="${ifaceName}" connect-to=${serverAddr} user="${account.username}" password="${account.password}"${ipsecPart} disabled=no comment="RizkiTechBill-VPN"
`;
        return { ros6, ros7 };
    }

    if (proto === 'pptp') {
        const cmd = `/interface pptp-client add name="${ifaceName}" connect-to=${serverAddr} user="${account.username}" password="${account.password}" disabled=no comment="RizkiTechBill-VPN"`;
        return {
            ros6: `# VPN PPTP Client — RouterOS v6 (${account.name})\n${cmd}\n`,
            ros7: `# VPN PPTP Client — RouterOS v7 (${account.name})\n${cmd}\n`,
        };
    }

    // OpenVPN
    const ovpnPort = cfg.openvpnPort || 1194;
    return {
        ros6: `# VPN OpenVPN Client — RouterOS v6 (${account.name})
/interface ovpn-client add name="${ifaceName}" connect-to=${serverAddr} port=${ovpnPort} mode=ip protocol=tcp user="${account.username}" password="${account.password}" auth=sha1 cipher=aes256 disabled=no comment="RizkiTechBill-VPN"
`,
        ros7: `# VPN OpenVPN Client — RouterOS v7 (${account.name})
/interface ovpn-client add name="${ifaceName}" connect-to=${serverAddr} port=${ovpnPort} mode=ip protocol=udp user="${account.username}" password="${account.password}" auth=sha256 cipher=aes256-gcm disabled=no comment="RizkiTechBill-VPN"
`,
    };
};

export const generateWireguardServerConfig = (accounts = [], vpnConfig = {}, options = {}) => {
    const cfg = normalizeVpnConfig(vpnConfig);
    const extraAllowed = Array.isArray(options?.extraAllowedIps)
        ? options.extraAllowedIps.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
    const wgPeers = accounts.filter((a) => String(a.protocol).toLowerCase() === 'wireguard' && a.status === 'active' && a.wg_public_key);
    const cidrMatch = String(cfg.wireguardSubnet || '10.100.0.0/24').match(/\/(\d{1,2})$/);
    const cidr = cidrMatch ? cidrMatch[1] : '24';

    // Derive gateway from subnet if gateway still has default while subnet was changed
    let gatewayIp = String(cfg.wireguardGatewayIp || '').trim();
    const subnetBase = String(cfg.wireguardSubnet || '').replace(/\/\d+$/, '').trim().split('.');
    if (!gatewayIp && subnetBase.length === 4) {
        gatewayIp = `${subnetBase[0]}.${subnetBase[1]}.${subnetBase[2]}.1`;
    }
    if (!gatewayIp) gatewayIp = '10.100.0.1';

    const wgIface = cfg.wireguardInterface || 'wg1';
    const lines = [
        '# ============================================================',
        `# Konfigurasi WireGuard Server (/etc/wireguard/${wgIface}.conf) di VPS`,
        `# Jika ${wgIface}.conf sudah ada di host, cukup copy blok [Peer] di bawah`,
        '# atau jalankan perintah "sudo wg set ..." di bagian paling bawah.',
        '# ============================================================',
        '[Interface]',
        `Address = ${gatewayIp}/${cidr}`,
        `ListenPort = ${cfg.wireguardPort || 51820}`,
        'PrivateKey = <ISI-DENGAN-PRIVATE-KEY-SERVER-VPS>',
        'SaveConfig = false',
        '',
    ];

    for (const peer of wgPeers) {
        const peerAllowed = Array.from(new Set([`${peer.tunnel_ip}/32`, ...extraAllowed])).join(',');
        lines.push(`# Router: ${peer.name} (${peer.tunnel_ip})`);
        lines.push('[Peer]');
        lines.push(`PublicKey = ${peer.wg_public_key}`);
        if (peer.wg_preshared_key) {
            lines.push(`PresharedKey = ${peer.wg_preshared_key}`);
        }
        lines.push(`AllowedIPs = ${peerAllowed}`);
        lines.push('');
    }

    lines.push('# ============================================================');
    lines.push(`# Firewall VPS (UFW) — wajib agar RADIUS & Soft Reminder bisa lewat ${wgIface}:`);
    lines.push('# ============================================================');
    lines.push(`sudo ufw allow ${cfg.wireguardPort || 51820}/udp`);
    lines.push(`sudo ufw allow in on ${wgIface}`);
    lines.push('');

    if (wgPeers.length > 0) {
        lines.push('# ============================================================');
        lines.push(`# Atau tambahkan peer LIVE ke ${wgIface} tanpa restart WireGuard host:`);
        lines.push('# ============================================================');
        for (const peer of wgPeers) {
            const peerAllowed = Array.from(new Set([`${peer.tunnel_ip}/32`, ...extraAllowed])).join(',');
            lines.push(`# ${peer.name}`);
            lines.push(`sudo wg set ${wgIface} peer ${peer.wg_public_key} allowed-ips ${peerAllowed}`);
        }
        lines.push('');
    }

    return lines.join('\n');
};

export const registerVpnAccountAsNas = async (accountId, { secret, ports = 3799 } = {}) => {
    await ensureVpnSchema();
    const [[account]] = await pool.query('SELECT * FROM vpn_accounts WHERE id = ?', [accountId]);
    if (!account) throw new Error('Akun VPN tidak ditemukan.');

    const resolvedSecret = String(secret || account.nas_secret || crypto.randomBytes(8).toString('hex')).trim();
    const nas = await radiusService.upsertNas({
        nasname: account.tunnel_ip,
        shortname: account.name.slice(0, 32),
        type: 'mikrotik',
        ports: Number(ports || 3799) || 3799,
        secret: resolvedSecret,
        description: `VPN (${account.protocol.toUpperCase()}) - ${account.name}`,
    });

    await pool.query('UPDATE vpn_accounts SET nas_secret = ? WHERE id = ?', [resolvedSecret, accountId]);
    return { nas, account: { ...account, nas_secret: resolvedSecret } };
};

export default {
    DEFAULT_VPN_CONFIG,
    normalizeVpnConfig,
    ensureVpnSchema,
    generateWireguardKeypair,
    suggestNextTunnelIp,
    getVpnConfig,
    saveVpnConfig,
    listVpnAccounts,
    createVpnAccount,
    updateVpnAccount,
    deleteVpnAccount,
    generateVpnMikrotikScripts,
    generateWireguardServerConfig,
    registerVpnAccountAsNas,
};
