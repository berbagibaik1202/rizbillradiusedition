import express from 'express';
import vpnService from '../vpnService.js';

const router = express.Router();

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
        const config = await vpnService.getVpnConfig();
        const scripts = vpnService.generateVpnMikrotikScripts(account, config);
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
        const config = await vpnService.getVpnConfig();
        const scripts = vpnService.generateVpnMikrotikScripts(account, config);
        res.json({ success: true, account, ...scripts });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Gagal membuat script VPN.' });
    }
});

// GET /api/vpn/server-config
router.get('/server-config', async (req, res) => {
    try {
        const [accounts, config] = await Promise.all([
            vpnService.listVpnAccounts(),
            vpnService.getVpnConfig(),
        ]);
        const serverConfig = vpnService.generateWireguardServerConfig(accounts, config);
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
