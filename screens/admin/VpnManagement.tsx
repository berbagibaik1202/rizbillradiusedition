import React, { useCallback, useEffect, useState } from 'react';
import Card from '../../components/common/Card';
import { fetchWithAuth } from '~/components/api';

interface VpnServerConfig {
    serverAddress: string;
    defaultProtocol: 'wireguard' | 'l2tp' | 'pptp' | 'openvpn';
    wireguardInterface: string;
    wireguardPort: number;
    wireguardPublicKey: string;
    wireguardSubnet: string;
    wireguardGatewayIp: string;
    l2tpIpsecSecret: string;
    openvpnPort: number;
}

interface VpnAccount {
    id: number;
    name: string;
    protocol: 'wireguard' | 'l2tp' | 'pptp' | 'openvpn';
    username: string;
    password: string;
    tunnel_ip: string;
    wg_public_key: string;
    wg_private_key: string;
    wg_preshared_key: string;
    nas_secret: string;
    status: 'active' | 'disabled';
    notes: string;
}

const DEFAULT_CONFIG: VpnServerConfig = {
    serverAddress: '',
    defaultProtocol: 'wireguard',
    wireguardInterface: 'wg1',
    wireguardPort: 51820,
    wireguardPublicKey: '',
    wireguardSubnet: '10.100.0.0/24',
    wireguardGatewayIp: '10.100.0.1',
    l2tpIpsecSecret: '',
    openvpnPort: 1194,
};

const inputClasses =
    'mt-1 block w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm text-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500';
const labelClasses = 'block text-sm font-medium text-gray-700 dark:text-gray-300';

const VpnManagement: React.FC = () => {
    const [activeTab, setActiveTab] = useState<'accounts' | 'server'>('accounts');
    const [config, setConfig] = useState<VpnServerConfig>(DEFAULT_CONFIG);
    const [accounts, setAccounts] = useState<VpnAccount[]>([]);
    const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [isBusy, setIsBusy] = useState<string | null>(null);

    const [form, setForm] = useState({
        name: '',
        protocol: 'wireguard' as VpnAccount['protocol'],
        tunnel_ip: '',
        username: '',
        password: '',
        wg_public_key: '',
        wg_private_key: '',
        nas_secret: '',
        notes: '',
    });

    const [scriptModal, setScriptModal] = useState<{
        title: string;
        ros6: string;
        ros7: string;
        vpsCommand?: string;
    } | null>(null);
    const [scriptVersion, setScriptVersion] = useState<'ros7' | 'ros6' | 'vps'>('ros7');
    const [copied, setCopied] = useState(false);

    const [wgServerConfig, setWgServerConfig] = useState('');

    const loadAll = useCallback(async () => {
        try {
            const [cfgRes, accRes] = await Promise.all([
                fetchWithAuth('/api/vpn/config'),
                fetchWithAuth('/api/vpn/accounts'),
            ]);
            if (cfgRes.ok) {
                const cfgData = await cfgRes.json();
                if (cfgData.config) {
                    setConfig({ ...DEFAULT_CONFIG, ...cfgData.config });
                }
                if (cfgData.nextTunnelIp) {
                    setForm((prev) => ({
                        ...prev,
                        tunnel_ip: prev.tunnel_ip || cfgData.nextTunnelIp,
                    }));
                }
            }
            if (accRes.ok) {
                const accData = await accRes.json();
                if (Array.isArray(accData.accounts)) {
                    setAccounts(accData.accounts);
                }
            }
        } catch {
            // Non-blocking
        }
    }, []);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const handleSaveServerConfig = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsBusy('save-cfg');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/vpn/config', {
                method: 'PUT',
                body: JSON.stringify(config),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal menyimpan konfigurasi VPN.');
            setStatusMessage({ type: 'success', text: data.message });
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleGenerateKeypair = async () => {
        setIsBusy('keygen');
        try {
            const res = await fetchWithAuth('/api/vpn/generate-keypair', { method: 'POST' });
            const data = await res.json();
            if (res.ok && data.success) {
                setForm((prev) => ({
                    ...prev,
                    wg_public_key: data.publicKey,
                    wg_private_key: data.privateKey,
                }));
            }
        } finally {
            setIsBusy(null);
        }
    };

    const handleCreateAccount = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsBusy('create');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/vpn/accounts', {
                method: 'POST',
                body: JSON.stringify(form),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal membuat akun VPN.');

            setStatusMessage({
                type: 'success',
                text: `${data.message} Script MikroTik ROS v6 & v7 siap di-copy di bawah.`,
            });

            if (data.scripts) {
                setScriptModal({
                    title: `${data.account.name} (${data.account.protocol.toUpperCase()} — ${data.account.tunnel_ip})`,
                    ros6: data.scripts.ros6,
                    ros7: data.scripts.ros7,
                    vpsCommand: data.scripts.vpsCommand || '',
                });
                setScriptVersion('ros7');
            }

            setForm({
                name: '',
                protocol: config.defaultProtocol || 'wireguard',
                tunnel_ip: '',
                username: '',
                password: '',
                wg_public_key: '',
                wg_private_key: '',
                nas_secret: '',
                notes: '',
            });
            await loadAll();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleToggleStatus = async (account: VpnAccount) => {
        setIsBusy(`toggle-${account.id}`);
        try {
            const nextStatus = account.status === 'active' ? 'disabled' : 'active';
            const res = await fetchWithAuth(`/api/vpn/accounts/${account.id}`, {
                method: 'PUT',
                body: JSON.stringify({ status: nextStatus }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal mengubah status VPN.');
            await loadAll();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleDeleteAccount = async (id: number) => {
        if (!window.confirm('Hapus akun VPN ini?')) return;
        setIsBusy(`del-${id}`);
        try {
            const res = await fetchWithAuth(`/api/vpn/accounts/${id}`, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal menghapus akun VPN.');
            setStatusMessage({ type: 'success', text: data.message });
            await loadAll();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleShowScripts = async (account: VpnAccount) => {
        setIsBusy(`script-${account.id}`);
        try {
            const res = await fetchWithAuth(`/api/vpn/accounts/${account.id}/scripts`);
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal membuat script VPN.');
            setScriptModal({
                title: `${account.name} (${account.protocol.toUpperCase()} — ${account.tunnel_ip})`,
                ros6: data.ros6,
                ros7: data.ros7,
                vpsCommand: data.vpsCommand || '',
            });
            setScriptVersion('ros7');
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleRegisterAsNas = async (account: VpnAccount) => {
        setIsBusy(`nas-${account.id}`);
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth(`/api/vpn/accounts/${account.id}/register-nas`, {
                method: 'POST',
                body: JSON.stringify({ secret: account.nas_secret || undefined, ports: 3799 }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal mendaftarkan ke NAS RADIUS.');
            setStatusMessage({
                type: 'success',
                text: `${data.message} Secret NAS: ${data.nas?.secret || '-'}`,
            });
            await loadAll();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleLoadServerWgConfig = async () => {
        setIsBusy('wg-server');
        setStatusMessage(null);
        try {
            // Simpan dulu konfigurasi terbaru agar wg0.conf selalu sinkron dengan form
            await fetchWithAuth('/api/vpn/config', {
                method: 'PUT',
                body: JSON.stringify(config),
            });
            const res = await fetchWithAuth('/api/vpn/server-config');
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal memuat config server WireGuard.');
            setWgServerConfig(data.serverConfig || '');
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const copyText = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {}
    };

    return (
        <div className="space-y-6 pb-8">
            <div>
                <h2 className="text-2xl font-bold text-gray-800 dark:text-gray-100">VPN Management</h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                    Kelola tunnel VPN (WireGuard, L2TP/IPSec, PPTP, OpenVPN) untuk menghubungkan router MikroTik cabang ke Server RADIUS VPS, lengkap dengan generator script ROS v6 &amp; v7 dan integrasi 1-klik ke NAS.
                </p>
            </div>

            <div className="flex flex-wrap gap-2 border-b dark:border-gray-700 pb-2">
                <button
                    type="button"
                    onClick={() => setActiveTab('accounts')}
                    className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                        activeTab === 'accounts'
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                    Daftar Akun VPN ({accounts.length})
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab('server')}
                    className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                        activeTab === 'server'
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                    Pengaturan VPN Server &amp; wg0.conf
                </button>
            </div>

            {statusMessage && (
                <div
                    className={`p-3 rounded-lg text-sm border ${
                        statusMessage.type === 'success'
                            ? 'bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200'
                            : 'bg-red-50 dark:bg-red-900/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                    }`}
                >
                    {statusMessage.text}
                </div>
            )}

            {/* TAB 1: AKUN VPN */}
            {activeTab === 'accounts' && (
                <div className="space-y-6">
                    <Card title="Tambah Akun / Peer VPN Router">
                        <form onSubmit={handleCreateAccount} className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                    <label className={labelClasses}>Nama Router / Peer *</label>
                                    <input
                                        type="text"
                                        placeholder="contoh: MikroTik-Cabang-1"
                                        value={form.name}
                                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                                        className={inputClasses}
                                        required
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Protokol VPN</label>
                                    <select
                                        value={form.protocol}
                                        onChange={(e) =>
                                            setForm({ ...form, protocol: e.target.value as VpnAccount['protocol'] })
                                        }
                                        className={inputClasses}
                                    >
                                        <option value="wireguard">WireGuard (Recommended — ROS v7)</option>
                                        <option value="l2tp">L2TP / IPSec (ROS v6 &amp; v7)</option>
                                        <option value="pptp">PPTP (ROS v6 &amp; v7)</option>
                                        <option value="openvpn">OpenVPN (ROS v6 &amp; v7)</option>
                                    </select>
                                </div>
                                <div>
                                    <label className={labelClasses}>IP Tunnel Statis</label>
                                    <input
                                        type="text"
                                        placeholder="otomatis misal 10.100.0.2"
                                        value={form.tunnel_ip}
                                        onChange={(e) => setForm({ ...form, tunnel_ip: e.target.value })}
                                        className={`${inputClasses} font-mono`}
                                    />
                                </div>

                                {form.protocol === 'wireguard' ? (
                                    <>
                                        <div>
                                            <label className={labelClasses}>Client Public Key (kosongkan = auto)</label>
                                            <input
                                                type="text"
                                                placeholder="Auto-generate jika kosong"
                                                value={form.wg_public_key}
                                                onChange={(e) => setForm({ ...form, wg_public_key: e.target.value })}
                                                className={`${inputClasses} font-mono text-xs`}
                                            />
                                        </div>
                                        <div>
                                            <label className={labelClasses}>Client Private Key (kosongkan = auto)</label>
                                            <div className="flex gap-2 mt-1">
                                                <input
                                                    type="text"
                                                    placeholder="Auto-generate jika kosong"
                                                    value={form.wg_private_key}
                                                    onChange={(e) => setForm({ ...form, wg_private_key: e.target.value })}
                                                    className="block w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm text-xs font-mono"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={handleGenerateKeypair}
                                                    disabled={isBusy === 'keygen'}
                                                    className="px-3 py-2 bg-gray-200 dark:bg-gray-600 hover:bg-gray-300 dark:hover:bg-gray-500 rounded-md text-xs font-semibold whitespace-nowrap"
                                                >
                                                    Keygen
                                                </button>
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        <div>
                                            <label className={labelClasses}>Username VPN</label>
                                            <input
                                                type="text"
                                                placeholder="otomatis dari nama router"
                                                value={form.username}
                                                onChange={(e) => setForm({ ...form, username: e.target.value })}
                                                className={inputClasses}
                                            />
                                        </div>
                                        <div>
                                            <label className={labelClasses}>Password VPN</label>
                                            <input
                                                type="text"
                                                placeholder="otomatis acak jika kosong"
                                                value={form.password}
                                                onChange={(e) => setForm({ ...form, password: e.target.value })}
                                                className={inputClasses}
                                            />
                                        </div>
                                    </>
                                )}

                                <div>
                                    <label className={labelClasses}>Catatan / Lokasi</label>
                                    <input
                                        type="text"
                                        placeholder="opsional"
                                        value={form.notes}
                                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                                        className={inputClasses}
                                    />
                                </div>
                            </div>

                            <button
                                type="submit"
                                disabled={!!isBusy}
                                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                            >
                                {isBusy === 'create' ? 'Menyimpan...' : 'Buat Akun VPN & Generate Script ROS 6 / 7'}
                            </button>
                        </form>
                    </Card>

                    {scriptModal && (
                        <Card title={`Script VPN MikroTik — ${scriptModal.title}`}>
                            <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setScriptVersion('ros7')}
                                            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                                                scriptVersion === 'ros7'
                                                    ? 'bg-emerald-600 text-white'
                                                    : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                                            }`}
                                        >
                                            RouterOS v7
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setScriptVersion('ros6')}
                                            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                                                scriptVersion === 'ros6'
                                                    ? 'bg-indigo-600 text-white'
                                                    : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                                            }`}
                                        >
                                            RouterOS v6
                                        </button>
                                        {scriptModal.vpsCommand && (
                                            <button
                                                type="button"
                                                onClick={() => setScriptVersion('vps')}
                                                className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                                                    scriptVersion === 'vps'
                                                        ? 'bg-amber-600 text-white'
                                                        : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                                                }`}
                                            >
                                                Command VPS ({config.wireguardInterface || 'wg1'})
                                            </button>
                                        )}
                                    </div>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                copyText(
                                                    scriptVersion === 'vps'
                                                        ? (scriptModal.vpsCommand || '')
                                                        : scriptVersion === 'ros6'
                                                            ? scriptModal.ros6
                                                            : scriptModal.ros7
                                                )
                                            }
                                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-semibold"
                                        >
                                            {copied ? 'Tersalin!' : 'Copy Command'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setScriptModal(null)}
                                            className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 rounded-md text-xs font-semibold"
                                        >
                                            Tutup
                                        </button>
                                    </div>
                                </div>
                                <pre className="p-3.5 rounded-lg bg-gray-900 text-green-300 text-xs max-h-96 overflow-auto font-mono whitespace-pre-wrap">
                                    {scriptVersion === 'vps'
                                        ? (scriptModal.vpsCommand || '')
                                        : scriptVersion === 'ros6'
                                            ? scriptModal.ros6
                                            : scriptModal.ros7}
                                </pre>
                            </div>
                        </Card>
                    )}

                    <Card title={`Daftar Akun VPN Terdaftar (${accounts.length})`}>
                        <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                                <thead className="bg-gray-50 dark:bg-gray-900/40">
                                    <tr>
                                        <th className="px-3 py-2 text-left font-semibold">Nama Router</th>
                                        <th className="px-3 py-2 text-left font-semibold">Protokol</th>
                                        <th className="px-3 py-2 text-left font-semibold">IP Tunnel</th>
                                        <th className="px-3 py-2 text-left font-semibold">Kredensial / Public Key</th>
                                        <th className="px-3 py-2 text-left font-semibold">Status</th>
                                        <th className="px-3 py-2 text-right font-semibold">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                                    {accounts.length > 0 ? (
                                        accounts.map((acc) => (
                                            <tr key={acc.id}>
                                                <td className="px-3 py-2 font-semibold">
                                                    <div>{acc.name}</div>
                                                    {acc.notes && <div className="text-xs text-gray-500">{acc.notes}</div>}
                                                </td>
                                                <td className="px-3 py-2 uppercase font-mono text-xs">{acc.protocol}</td>
                                                <td className="px-3 py-2 font-mono font-semibold">{acc.tunnel_ip}</td>
                                                <td className="px-3 py-2 font-mono text-xs max-w-xs truncate">
                                                    {acc.protocol === 'wireguard'
                                                        ? acc.wg_public_key || '-'
                                                        : `${acc.username} / ${acc.password}`}
                                                </td>
                                                <td className="px-3 py-2">
                                                    <span
                                                        className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                                            acc.status === 'active'
                                                                ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
                                                                : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
                                                        }`}
                                                    >
                                                        {acc.status === 'active' ? 'Aktif' : 'Nonaktif'}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-2 text-right space-x-1.5 whitespace-nowrap">
                                                    <button
                                                        type="button"
                                                        disabled={isBusy === `script-${acc.id}`}
                                                        onClick={() => handleShowScripts(acc)}
                                                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-semibold"
                                                    >
                                                        Script ROS 6/7
                                                    </button>
                                                    {acc.protocol === 'wireguard' && acc.wg_public_key && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                const iface = config.wireguardInterface || 'wg1';
                                                                const cmd = `sudo wg set ${iface} peer ${acc.wg_public_key} allowed-ips ${acc.tunnel_ip}/32`;
                                                                void copyText(cmd);
                                                                setStatusMessage({
                                                                    type: 'success',
                                                                    text: `Command VPS tersalin: ${cmd}`,
                                                                });
                                                            }}
                                                            className="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded text-xs font-semibold"
                                                            title={`Copy: sudo wg set ${config.wireguardInterface || 'wg1'} peer ...`}
                                                        >
                                                            Copy wg set
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        disabled={isBusy === `nas-${acc.id}`}
                                                        onClick={() => handleRegisterAsNas(acc)}
                                                        className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-semibold"
                                                        title="Daftarkan IP Tunnel ini ke daftar NAS FreeRADIUS"
                                                    >
                                                        Jadikan NAS
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleToggleStatus(acc)}
                                                        className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-xs font-semibold"
                                                    >
                                                        {acc.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteAccount(acc.id)}
                                                        className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-xs font-semibold"
                                                    >
                                                        Hapus
                                                    </button>
                                                </td>
                                            </tr>
                                        ))
                                    ) : (
                                        <tr>
                                            <td colSpan={6} className="px-3 py-6 text-center text-gray-500">
                                                Belum ada akun VPN terdaftar. Tambahkan akun VPN router di form atas.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </Card>
                </div>
            )}

            {/* TAB 2: KONFIGURASI VPN SERVER */}
            {activeTab === 'server' && (
                <div className="space-y-6">
                    <Card title="Konfigurasi VPN Server (VPS / Gateway)">
                        <form onSubmit={handleSaveServerConfig} className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                    <label className={labelClasses}>IP Publik / Domain VPN Server</label>
                                    <input
                                        type="text"
                                        placeholder="contoh: 103.x.x.x atau vpn.ispanda.com"
                                        value={config.serverAddress}
                                        onChange={(e) => setConfig({ ...config, serverAddress: e.target.value })}
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Protokol Default</label>
                                    <select
                                        value={config.defaultProtocol}
                                        onChange={(e) =>
                                            setConfig({
                                                ...config,
                                                defaultProtocol: e.target.value as VpnServerConfig['defaultProtocol'],
                                            })
                                        }
                                        className={inputClasses}
                                    >
                                        <option value="wireguard">WireGuard</option>
                                        <option value="l2tp">L2TP / IPSec</option>
                                        <option value="pptp">PPTP</option>
                                        <option value="openvpn">OpenVPN</option>
                                    </select>
                                </div>
                                <div>
                                    <label className={labelClasses}>Interface WireGuard Server VPS</label>
                                    <input
                                        type="text"
                                        placeholder="contoh: wg1 atau wg0"
                                        value={config.wireguardInterface || 'wg1'}
                                        onChange={(e) => setConfig({ ...config, wireguardInterface: e.target.value })}
                                        className={`${inputClasses} font-mono`}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>WireGuard Port (UDP)</label>
                                    <input
                                        type="number"
                                        value={config.wireguardPort}
                                        onChange={(e) =>
                                            setConfig({ ...config, wireguardPort: Number(e.target.value) || 51820 })
                                        }
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Subnet Tunnel VPN</label>
                                    <input
                                        type="text"
                                        value={config.wireguardSubnet}
                                        onChange={(e) => {
                                            const nextSubnet = e.target.value;
                                            const baseParts = nextSubnet.replace(/\/\d+$/, '').trim().split('.');
                                            const autoGateway =
                                                baseParts.length === 4 && baseParts.slice(0, 3).every((p) => /^\d+$/.test(p))
                                                    ? `${baseParts[0]}.${baseParts[1]}.${baseParts[2]}.1`
                                                    : config.wireguardGatewayIp;
                                            setConfig({
                                                ...config,
                                                wireguardSubnet: nextSubnet,
                                                wireguardGatewayIp: autoGateway,
                                            });
                                        }}
                                        className={`${inputClasses} font-mono`}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>IP Gateway Server Tunnel</label>
                                    <input
                                        type="text"
                                        value={config.wireguardGatewayIp}
                                        onChange={(e) => setConfig({ ...config, wireguardGatewayIp: e.target.value })}
                                        className={`${inputClasses} font-mono`}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>OpenVPN Port</label>
                                    <input
                                        type="number"
                                        value={config.openvpnPort}
                                        onChange={(e) =>
                                            setConfig({ ...config, openvpnPort: Number(e.target.value) || 1194 })
                                        }
                                        className={inputClasses}
                                    />
                                </div>
                                <div className="md:col-span-2">
                                    <label className={labelClasses}>WireGuard Server Public Key (dari VPS)</label>
                                    <input
                                        type="text"
                                        placeholder="Public key WireGuard server VPS Anda"
                                        value={config.wireguardPublicKey}
                                        onChange={(e) => setConfig({ ...config, wireguardPublicKey: e.target.value })}
                                        className={`${inputClasses} font-mono text-xs`}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>L2TP IPSec Pre-Shared Secret</label>
                                    <input
                                        type="text"
                                        placeholder="opsional untuk L2TP/IPSec"
                                        value={config.l2tpIpsecSecret}
                                        onChange={(e) => setConfig({ ...config, l2tpIpsecSecret: e.target.value })}
                                        className={inputClasses}
                                    />
                                </div>
                            </div>

                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="submit"
                                    disabled={!!isBusy}
                                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    {isBusy === 'save-cfg' ? 'Menyimpan...' : 'Simpan Pengaturan VPN Server'}
                                </button>
                                <button
                                    type="button"
                                    onClick={handleLoadServerWgConfig}
                                    disabled={!!isBusy}
                                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    Generate Config Server WireGuard (wg0.conf)
                                </button>
                            </div>
                        </form>
                    </Card>

                    {wgServerConfig && (
                        <Card title="Konfigurasi Server WireGuard (/etc/wireguard/wg0.conf)">
                            <div className="space-y-2">
                                <div className="flex justify-end">
                                    <button
                                        type="button"
                                        onClick={() => copyText(wgServerConfig)}
                                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-semibold"
                                    >
                                        {copied ? 'Tersalin!' : 'Copy wg0.conf'}
                                    </button>
                                </div>
                                <pre className="p-3.5 rounded-lg bg-gray-900 text-green-300 text-xs max-h-96 overflow-auto font-mono whitespace-pre-wrap">
                                    {wgServerConfig}
                                </pre>
                            </div>
                        </Card>
                    )}
                </div>
            )}
        </div>
    );
};

export default VpnManagement;
