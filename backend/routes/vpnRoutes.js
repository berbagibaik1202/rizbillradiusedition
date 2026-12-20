import express from 'express';
import vpnService from '../vpnService.js';
import radiusService from '../radiusService.js';
import { getSettings } from '../utils.js';

const router = express.Router();

const resolveExtraWgSubnets = async () => {
    try {
        const settings = await getSettings();
        const cfg = radiusService.normalizeRadiusSettings(settings?.radius);
        const poolName = String(cfg.softReminderPoolName || '').trim();
        if (!poolName) return [];
        const pools = await radiusService.listRadiusIpPools(cfg).catch(() => []);
        const match = pools.find((p) => p.poolName === poolName);
        if (!match?.startIp) return [];
        const octets = String(match.startIp).split('.');
        if (octets.length === 4) {
            return [`${octets[0]}.${octets[1]}.${octets[2]}.0/24`];
        }
        return [];
    } catch {
        return [];
    }
};

const requireAdmin = (req, res, next) => {
    if (req.user?.role !== 'admin') {
        return res.status(403).json({ message: 'Forbidden: Admin access required.' });
    }
    next();
};

router.use(requireAdmin);

// GET /api/vpn/config
router.get('/config', async (req, res) => {
    try {
        const config = await vpnService.getVpnConfig();
        const nextTunnelIp = await vpnService.suggestNextTunnelIp(config.wireguardGatewayIp);
        res.json({ success: true, config, nextTunnelIp });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal memuat konfigurasi VPN.' });
    }
});

// PUT /api/vpn/config
router.put('/config', async (req, res) => {
    try {
        const config = await vpnService.saveVpnConfig(req.body || {});
        res.json({ success: true, config, message: 'Konfigurasi VPN Server berhasil disimpan.' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal menyimpan konfigurasi VPN.' });
    }
});

// POST /api/vpn/generate-keypair
router.post('/generate-keypair', (req, res) => {
    try {
        const pair = vpnService.generateWireguardKeypair();
        res.json({ success: true, ...pair });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal membuat keypair WireGuard.' });
    }
});

// GET /api/vpn/accounts
router.get('/accounts', async (req, res) => {
    try {
        const accounts = await vpnService.listVpnAccounts();
        res.json({ success: true, accounts });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal memuat daftar akun VPN.' });
    }
});

// POST /api/vpn/accounts
router.post('/accounts', async (req, res) => {
    try {
        const account = await vpnService.createVpnAccount(req.body || {});
        const [config, extraAllowedIps] = await Promise.all([
            vpnService.getVpnConfig(),
            resolveExtraWgSubnets(),
        ]);
        const scripts = vpnService.generateVpnMikrotikScripts(account, config, { extraAllowedIps });
        res.status(201).json({
            success: true,
            account,
            scripts,
            message: `Akun VPN '${account.name}' (${account.tunnel_ip}) berhasil dibuat.`,
        });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message || 'Gagal membuat akun VPN.' });
    }
});

// PUT /api/vpn/accounts/:id
router.put('/accounts/:id', async (req, res) => {
    try {
        const account = await vpnService.updateVpnAccount(Number(req.params.id), req.body || {});
        res.json({ success: true, account, message: `Akun VPN '${account.name}' berhasil diperbarui.` });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message || 'Gagal memperbarui akun VPN.' });
    }
});

// DELETE /api/vpn/accounts/:id
router.delete('/accounts/:id', async (req, res) => {
    try {
        await vpnService.deleteVpnAccount(Number(req.params.id));
        res.json({ success: true, message: 'Akun VPN berhasil dihapus.' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal menghapus akun VPN.' });
    }
});

// GET /api/vpn/accounts/:id/scripts
router.get('/accounts/:id/scripts', async (req, res) => {
    try {
        const accounts = await vpnService.listVpnAccounts();
        const account = accounts.find((a) => Number(a.id) === Number(req.params.id));
        if (!account) {
            return res.status(404).json({ success: false, message: 'Akun VPN tidak ditemukan.' });
        }
        const [config, extraAllowedIps] = await Promise.all([
            vpnService.getVpnConfig(),
            resolveExtraWgSubnets(),
        ]);
        const scripts = vpnService.generateVpnMikrotikScripts(account, config, { extraAllowedIps });
        res.json({ success: true, account, ...scripts });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal membuat script VPN.' });
    }
});

// GET /api/vpn/server-config
router.get('/server-config', async (req, res) => {
    try {
        const [accounts, config, extraAllowedIps] = await Promise.all([
            vpnService.listVpnAccounts(),
            vpnService.getVpnConfig(),
            resolveExtraWgSubnets(),
        ]);
        const serverConfig = vpnService.generateWireguardServerConfig(accounts, config, { extraAllowedIps });
        res.json({ success: true, serverConfig });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal membuat konfigurasi server WireGuard.' });
    }
});

// POST /api/vpn/accounts/:id/register-nas
router.post('/accounts/:id/register-nas', async (req, res) => {
    try {
        const result = await vpnService.registerVpnAccountAsNas(Number(req.params.id), req.body || {});
        res.status(201).json({
            success: true,
            ...result,
            message: `Tunnel IP ${result.nas.nasname} berhasil didaftarkan sebagai NAS RADIUS.`,
        });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message || 'Gagal mendaftarkan akun VPN sebagai NAS.' });
    }
});

export default router;
