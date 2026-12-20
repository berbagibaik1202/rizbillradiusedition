import React, { useCallback, useEffect, useState } from 'react';
import Card from '../../components/common/Card';
import { ApiSettings, RadiusSettingsConfig, RadiusIpPool } from '../../types';
import { fetchWithAuth } from '~/components/api';

interface NasItem {
    id: number;
    nasname: string;
    shortname: string;
    type: string;
    ports: number;
    secret: string;
    description: string;
}

interface VpnPeerOption {
    id: number;
    name: string;
    protocol: string;
    tunnel_ip: string;
    nas_secret?: string;
    status: string;
}

interface RadiusSessionItem {
    radacctid: number;
    acctsessionid: string;
    username: string;
    nasipaddress: string;
    nasporttype?: string | null;
    acctstarttime?: string | null;
    acctsessiontime?: number | null;
    acctinputoctets?: number | null;
    acctoutputoctets?: number | null;
    callingstationid?: string | null;
    framedipaddress?: string | null;
}

interface ScriptBundle {
    nasName: string;
    nasIp: string;
    ros6: string;
    ros7: string;
    authPort: number;
    acctPort: number;
    coaPort: number;
}

const DEFAULT_RADIUS: RadiusSettingsConfig = {
    mode: 'radius',
    connectionType: 'local',
    externalDb: { host: '', port: 3306, user: '', password: '', database: 'radius' },
    isolirGroupName: 'ISOLIR',
    isolirProfileName: 'ISOLIR',
    isolirPoolName: 'pool-isolir',
    isolirAddressList: 'ISOLIR',
    isolirRateLimit: '128k/128k',
    isolirRedirectUrl: '',
    defaultCoaPort: 3799,
};

const inputClasses =
    'mt-1 block w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm text-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500';
const labelClasses = 'block text-sm font-medium text-gray-700 dark:text-gray-300';

const formatBytes = (bytes?: number | null) => {
    const val = Number(bytes || 0);
    if (val <= 0) return '0 B';
    if (val < 1024 * 1024) return `${(val / 1024).toFixed(1)} KB`;
    if (val < 1024 * 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} MB`;
    return `${(val / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const generateRandomSecret = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let out = '';
    for (let i = 0; i < 16; i += 1) {
        out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
};

const NasRadius: React.FC = () => {
    const [activeSection, setActiveSection] = useState<'nas' | 'sessions' | 'config' | 'soft_reminder'>('nas');
    const [fullSettings, setFullSettings] = useState<ApiSettings | null>(null);
    const [radiusSettings, setRadiusSettings] = useState<RadiusSettingsConfig>(DEFAULT_RADIUS);
    const [ipPools, setIpPools] = useState<RadiusIpPool[]>([]);
    const [softReminderInfo, setSoftReminderInfo] = useState<{
        activeCount: number;
        activeUsernames: string[];
        reminderUrl: string;
        ros6: string;
        ros7: string;
    }>({
        activeCount: 0,
        activeUsernames: [],
        reminderUrl: '',
        ros6: '',
        ros7: '',
    });
    const [softScriptTab, setSoftScriptTab] = useState<'ros7' | 'ros6'>('ros7');
    const [softCopied, setSoftCopied] = useState(false);
    const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [isBusy, setIsBusy] = useState<string | null>(null);

    // Runtime port info
    const [runtimeInfo, setRuntimeInfo] = useState({
        authPort: 1812,
        acctPort: 1813,
        isCustomPort: false,
        localRadiusEnabled: true,
        instanceName: '',
    });

    // NAS list & form
    const [nasList, setNasList] = useState<NasItem[]>([]);
    const [showAddNasForm, setShowAddNasForm] = useState(false);
    const [radiusServerIpHint, setRadiusServerIpHint] = useState('');
    const [nasForm, setNasForm] = useState({
        nasname: '',
        shortname: '',
        secret: generateRandomSecret(),
        ports: 3799,
        description: 'MikroTik Router',
    });

    // ROS 6 / ROS 7 Script Modal / Box
    const [scriptBundle, setScriptBundle] = useState<ScriptBundle | null>(null);
    const [scriptTab, setScriptTab] = useState<'ros7' | 'ros6'>('ros7');
    const [copiedFlag, setCopiedFlag] = useState(false);

    // Sessions
    const [sessions, setSessions] = useState<RadiusSessionItem[]>([]);
    const [sessionNasFilter, setSessionNasFilter] = useState('');

    // VPN peer list for quick IP selection in Add NAS form
    const [vpnAccounts, setVpnAccounts] = useState<VpnPeerOption[]>([]);
    const [vpnGatewayIp, setVpnGatewayIp] = useState('');
    const [selectedVpnId, setSelectedVpnId] = useState('');

    const loadAll = useCallback(async () => {
        try {
            const [rtRes, settingsRes, nasRes, sessRes, vpnAccRes, vpnCfgRes] = await Promise.all([
                fetchWithAuth('/api/radius/runtime-info'),
                fetchWithAuth('/api/admin/settings'),
                fetchWithAuth('/api/radius/nas'),
                fetchWithAuth('/api/radius/sessions'),
                fetchWithAuth('/api/vpn/accounts'),
                fetchWithAuth('/api/vpn/config'),
            ]);

            if (rtRes.ok) {
                const rt = await rtRes.json();
                setRuntimeInfo({
                    authPort: Number(rt.authPort || 1812) || 1812,
                    acctPort: Number(rt.acctPort || 1813) || 1813,
                    isCustomPort: Boolean(rt.isCustomPort),
                    localRadiusEnabled: rt.localRadiusEnabled !== false,
                    instanceName: String(rt.instanceName || ''),
                });
            }

            if (settingsRes.ok) {
                const data = await settingsRes.json();
                setFullSettings(data);
                const merged: RadiusSettingsConfig = {
                    ...DEFAULT_RADIUS,
                    ...(data.radius || {}),
                    mode: 'radius',
                    externalDb: {
                        ...DEFAULT_RADIUS.externalDb,
                        ...(data.radius?.externalDb || {}),
                    },
                };
                setRadiusSettings(merged);
                if (!radiusServerIpHint) {
                    const hostFromBase = String(data?.app?.baseUrl || '')
                        .replace(/^https?:\/\//i, '')
                        .replace(/[:/].*$/, '')
                        .trim();
                    setRadiusServerIpHint(hostFromBase || window.location.hostname);
                }
            }

            if (nasRes.ok) {
                const nasData = await nasRes.json();
                if (Array.isArray(nasData.nas)) setNasList(nasData.nas);
            }

            if (sessRes.ok) {
                const sessData = await sessRes.json();
                if (Array.isArray(sessData.sessions)) setSessions(sessData.sessions);
            }

            if (vpnAccRes.ok) {
                const vpnData = await vpnAccRes.json();
                if (Array.isArray(vpnData.accounts)) setVpnAccounts(vpnData.accounts);
            }

            if (vpnCfgRes.ok) {
                const vpnCfgData = await vpnCfgRes.json();
                const gwIp = String(vpnCfgData?.config?.wireguardGatewayIp || '').trim();
                const srvIp = String(vpnCfgData?.config?.serverAddress || '').trim();
                if (gwIp) {
                    setVpnGatewayIp(gwIp);
                }
                const isIpv4 = (v: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v);
                if (!isIpv4(radiusServerIpHint)) {
                    if (isIpv4(gwIp)) {
                        setRadiusServerIpHint(gwIp);
                    } else if (isIpv4(srvIp)) {
                        setRadiusServerIpHint(srvIp);
                    }
                }
            }
        } catch {
            // Non-blocking on first run
        }
    }, [radiusServerIpHint]);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const loadNasList = async () => {
        try {
            const res = await fetchWithAuth('/api/radius/nas');
            const data = await res.json();
            if (res.ok && Array.isArray(data.nas)) setNasList(data.nas);
        } catch {}
    };

    const loadSoftReminderInfo = useCallback(async () => {
        try {
            const [srRes, poolsRes] = await Promise.all([
                fetchWithAuth('/api/radius/soft-reminder/status'),
                fetchWithAuth('/api/pppoe/ip-pools'),
            ]);
            if (srRes.ok) {
                const sr = await srRes.json();
                setSoftReminderInfo({
                    activeCount: Number(sr.activeCount || 0),
                    activeUsernames: Array.isArray(sr.activeUsernames) ? sr.activeUsernames : [],
                    reminderUrl: String(sr.reminderUrl || ''),
                    ros6: String(sr.ros6 || ''),
                    ros7: String(sr.ros7 || ''),
                });
            }
            if (poolsRes.ok) {
                const pools = await poolsRes.json();
                if (Array.isArray(pools)) setIpPools(pools);
            }
        } catch {}
    }, []);

    const handleRunSoftReminderSync = async () => {
        setIsBusy('soft-sync');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/radius/soft-reminder/sync', { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal menjalankan sync Soft Reminder.');
            setStatusMessage({ type: 'success', text: data.message });
            await loadSoftReminderInfo();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const loadSessions = async (nasIp = '') => {
        try {
            const qs = nasIp ? `?nasIp=${encodeURIComponent(nasIp)}` : '';
            const res = await fetchWithAuth(`/api/radius/sessions${qs}`);
            const data = await res.json();
            if (res.ok && Array.isArray(data.sessions)) setSessions(data.sessions);
        } catch {}
    };

    useEffect(() => {
        if (activeSection !== 'sessions') return;
        const interval = setInterval(() => {
            if (!document.hidden) {
                void loadSessions(sessionNasFilter);
            }
        }, 10000);
        return () => clearInterval(interval);
    }, [activeSection, sessionNasFilter]);

    const updateRadiusField = <K extends keyof RadiusSettingsConfig>(key: K, value: RadiusSettingsConfig[K]) => {
        setRadiusSettings((prev) => ({ ...prev, [key]: value }));
    };

    const updateExternalDb = (key: keyof RadiusSettingsConfig['externalDb'], value: string | number) => {
        setRadiusSettings((prev) => ({
            ...prev,
            externalDb: { ...prev.externalDb, [key]: value },
        }));
    };

    const handleSaveRadiusSettings = async () => {
        if (!fullSettings) return;
        setIsBusy('save-config');
        setStatusMessage(null);
        try {
            const payload: ApiSettings = { ...fullSettings, radius: { ...radiusSettings, mode: 'radius' as const } };
            const res = await fetchWithAuth('/api/admin/settings', {
                method: 'PUT',
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal menyimpan pengaturan RADIUS.');
            setFullSettings(payload);
            setStatusMessage({ type: 'success', text: 'Pengaturan Server RADIUS & Isolir berhasil disimpan.' });
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleTestConnection = async () => {
        setIsBusy('test');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/radius/test-connection', {
                method: 'POST',
                body: JSON.stringify({ radiusSettings }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Koneksi RADIUS DB gagal.');
            setStatusMessage({ type: 'success', text: data.message });
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleInitSchema = async () => {
        setIsBusy('schema');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/radius/init-schema', {
                method: 'POST',
                body: JSON.stringify({ radiusSettings }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal inisialisasi skema RADIUS.');
            setStatusMessage({ type: 'success', text: data.message });
            await loadNasList();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleSyncAll = async () => {
        setIsBusy('sync');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/radius/sync-all', { method: 'POST' });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal sinkronisasi data ke RADIUS.');
            setStatusMessage({ type: 'success', text: data.message });
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleAddNas = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsBusy('nas');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/radius/nas', {
                method: 'POST',
                body: JSON.stringify({
                    ...nasForm,
                    radiusServerIp: radiusServerIpHint || window.location.hostname,
                }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal menyimpan NAS.');

            setStatusMessage({
                type: 'success',
                text: `${data.message} Script integrasi MikroTik RouterOS v6 & v7 sudah siap di bawah.`,
            });

            if (data.scripts) {
                setScriptBundle({
                    nasName: data.nas?.shortname || nasForm.shortname || nasForm.nasname,
                    nasIp: data.nas?.nasname || nasForm.nasname,
                    ros6: data.scripts.ros6,
                    ros7: data.scripts.ros7,
                    authPort: data.scripts.authPort,
                    acctPort: data.scripts.acctPort,
                    coaPort: data.scripts.coaPort,
                });
                setScriptTab('ros7');
            }

            setNasForm({
                nasname: '',
                shortname: '',
                secret: generateRandomSecret(),
                ports: radiusSettings.defaultCoaPort || 3799,
                description: 'MikroTik Router',
            });
            setSelectedVpnId('');
            setShowAddNasForm(false);
            await loadNasList();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleOpenScriptForNas = async (nas: NasItem) => {
        setIsBusy(`script-${nas.id}`);
        setStatusMessage(null);
        try {
            const params = new URLSearchParams({
                radiusServerIp: radiusServerIpHint || window.location.hostname || '<IP-SERVER-RADIUS>',
                radiusSecret: nas.secret,
                nasIp: nas.nasname,
                coaPort: String(nas.ports || 3799),
            });
            const res = await fetchWithAuth(`/api/radius/mikrotik-script?${params.toString()}`);
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal membuat script MikroTik.');
            setScriptBundle({
                nasName: nas.shortname || nas.nasname,
                nasIp: nas.nasname,
                ros6: data.ros6,
                ros7: data.ros7,
                authPort: data.authPort,
                acctPort: data.acctPort,
                coaPort: data.coaPort,
            });
            setScriptTab('ros7');
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleDeleteNas = async (id: number) => {
        if (!window.confirm('Hapus router NAS ini dari daftar FreeRADIUS?')) return;
        setIsBusy(`del-${id}`);
        try {
            const res = await fetchWithAuth(`/api/radius/nas/${id}`, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal menghapus NAS.');
            setStatusMessage({ type: 'success', text: data.message });
            await loadNasList();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleDisconnectSession = async (username: string) => {
        setIsBusy(`disc-${username}`);
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/radius/sessions/disconnect', {
                method: 'POST',
                body: JSON.stringify({ username }),
            });
            const data = await res.json();
            setStatusMessage({
                type: data.success ? 'success' : 'error',
                text: data.message || 'Permintaan CoA Disconnect diproses.',
            });
            await loadSessions(sessionNasFilter);
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err.message });
        } finally {
            setIsBusy(null);
        }
    };

    const handleCopyScript = async () => {
        if (!scriptBundle) return;
        const text = scriptTab === 'ros6' ? scriptBundle.ros6 : scriptBundle.ros7;
        try {
            await navigator.clipboard.writeText(text);
            setCopiedFlag(true);
            setTimeout(() => setCopiedFlag(false), 2000);
        } catch {
            // Fallback
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-2xl font-bold text-gray-800 dark:text-gray-100">NAS &amp; RADIUS Server</h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                        Kelola daftar router MikroTik (Multi-NAS), generator script RouterOS v6 &amp; v7, sesi online, serta konfigurasi FreeRADIUS.
                    </p>
                </div>
            </div>

            {/* Banner Info Port UDP RADIUS Instance Ini */}
            <div
                className={`p-4 rounded-lg border text-sm ${
                    runtimeInfo.isCustomPort
                        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-100'
                        : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-100'
                }`}
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold flex items-center gap-2">
                        <span>
                            {runtimeInfo.isCustomPort
                                ? 'Custom Port RADIUS Aktif (Multi-Instance)'
                                : 'Port FreeRADIUS Instance Ini'}
                        </span>
                        {runtimeInfo.instanceName && (
                            <span className="px-2 py-0.5 text-xs rounded bg-white/70 dark:bg-gray-800/70 font-mono">
                                {runtimeInfo.instanceName}
                            </span>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                        <span className="px-2.5 py-1 rounded bg-white dark:bg-gray-800 border border-current/20 font-bold">
                            Auth: UDP {runtimeInfo.authPort}
                        </span>
                        <span className="px-2.5 py-1 rounded bg-white dark:bg-gray-800 border border-current/20 font-bold">
                            Acct: UDP {runtimeInfo.acctPort}
                        </span>
                        <span className="px-2.5 py-1 rounded bg-white dark:bg-gray-800 border border-current/20">
                            CoA: UDP {radiusSettings.defaultCoaPort || 3799}
                        </span>
                    </div>
                </div>
                {runtimeInfo.isCustomPort ? (
                    <p className="text-xs mt-2">
                        Instance ini menggunakan <strong>Custom Port UDP {runtimeInfo.authPort} (Auth) &amp; UDP {runtimeInfo.acctPort} (Acct)</strong>. Pastikan firewall VPS membuka port tersebut — script MikroTik ROS v6 &amp; v7 di halaman ini sudah otomatis memakai port ini.
                    </p>
                ) : (
                    <p className="text-xs mt-1.5 opacity-90">
                        Buka port firewall VPS <strong>UDP {runtimeInfo.authPort}</strong> &amp; <strong>UDP {runtimeInfo.acctPort}</strong>, serta aktifkan <code className="font-mono">/radius incoming</code> port <strong>UDP {radiusSettings.defaultCoaPort || 3799}</strong> di MikroTik.
                    </p>
                )}
            </div>

            {/* Sub-Navigation Tabs */}
            <div className="flex flex-wrap gap-2 border-b dark:border-gray-700 pb-2">
                <button
                    type="button"
                    onClick={() => setActiveSection('nas')}
                    className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                        activeSection === 'nas'
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                    Daftar NAS ({nasList.length})
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setActiveSection('sessions');
                        void loadSessions(sessionNasFilter);
                    }}
                    className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                        activeSection === 'sessions'
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                    Sesi Aktif RADIUS ({sessions.length})
                </button>
                <button
                    type="button"
                    onClick={() => setActiveSection('config')}
                    className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                        activeSection === 'config'
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                    Pengaturan Server RADIUS &amp; Isolir
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setActiveSection('soft_reminder');
                        void loadSoftReminderInfo();
                    }}
                    className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                        activeSection === 'soft_reminder'
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                >
                    Soft Reminder {radiusSettings.softReminderEnabled ? '• ON' : ''}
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

            {/* TAB 1: DAFTAR NAS & GENERATOR SCRIPT ROS 6 / ROS 7 */}
            {activeSection === 'nas' && (
                <div className="space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                                Daftar Router NAS MikroTik
                            </h3>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                Klik tombol Tambah NAS untuk mendaftarkan router baru sekaligus generate script ROS v6 &amp; v7.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowAddNasForm((prev) => !prev)}
                            className={`px-4 py-2 rounded-md text-sm font-semibold shadow-sm transition-colors ${
                                showAddNasForm
                                    ? 'bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-100'
                                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                            }`}
                        >
                            {showAddNasForm ? 'Tutup Form Tambah NAS' : '+ Tambah Router NAS'}
                        </button>
                    </div>

                    {showAddNasForm && (
                    <Card title="Tambah Router NAS MikroTik (Otomatis Generate Script ROS v6 & v7)">
                        <form onSubmit={handleAddNas} className="space-y-4">
                            {vpnAccounts.length > 0 && (
                                <div className="p-3 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-800/70">
                                    <label className="block text-xs font-semibold text-indigo-900 dark:text-indigo-200 mb-1">
                                        Pilih Cepat dari Daftar VPN Terdaftar (Opsional)
                                    </label>
                                    <select
                                        value={selectedVpnId}
                                        onChange={(e) => {
                                            const pickedId = e.target.value;
                                            setSelectedVpnId(pickedId);
                                            const found = vpnAccounts.find((v) => String(v.id) === pickedId);
                                            if (found) {
                                                setNasForm((prev) => ({
                                                    ...prev,
                                                    nasname: found.tunnel_ip,
                                                    shortname: found.name.slice(0, 32),
                                                    secret: found.nas_secret || prev.secret || generateRandomSecret(),
                                                    description: `VPN (${String(found.protocol || 'vpn').toUpperCase()}) - ${found.name}`,
                                                }));
                                                if (vpnGatewayIp) {
                                                    setRadiusServerIpHint(vpnGatewayIp);
                                                }
                                            }
                                        }}
                                        className="block w-full px-3 py-2 bg-white dark:bg-gray-800 border border-indigo-200 dark:border-indigo-700 rounded-md shadow-sm text-sm"
                                    >
                                        <option value="">-- Input IP Router Manual atau Pilih Akun VPN --</option>
                                        {vpnAccounts.map((v) => (
                                            <option key={v.id} value={String(v.id)}>
                                                {v.name} — {v.tunnel_ip} ({String(v.protocol || '').toUpperCase()}
                                                {v.status === 'disabled' ? ' • Nonaktif' : ''})
                                            </option>
                                        ))}
                                    </select>
                                    <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80 mt-1">
                                        Memilih akun VPN akan otomatis mengisi IP Tunnel, Nama Router, Deskripsi, serta IP Server RADIUS ({vpnGatewayIp || 'Gateway VPN'}).
                                    </p>
                                </div>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                    <label className={labelClasses}>IP Router / IP Tunnel VPN (NAS IP) *</label>
                                    <input
                                        type="text"
                                        placeholder="contoh: 10.100.0.2 atau IP Publik Router"
                                        value={nasForm.nasname}
                                        onChange={(e) => setNasForm({ ...nasForm, nasname: e.target.value })}
                                        className={inputClasses}
                                        required
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Nama Router (Shortname)</label>
                                    <input
                                        type="text"
                                        placeholder="contoh: MikroTik-Pusat"
                                        value={nasForm.shortname}
                                        onChange={(e) => setNasForm({ ...nasForm, shortname: e.target.value })}
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>RADIUS Secret *</label>
                                    <div className="flex gap-2 mt-1">
                                        <input
                                            type="text"
                                            placeholder="Secret rahasia RADIUS"
                                            value={nasForm.secret}
                                            onChange={(e) => setNasForm({ ...nasForm, secret: e.target.value })}
                                            className="block w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm text-sm font-mono"
                                            required
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setNasForm({ ...nasForm, secret: generateRandomSecret() })}
                                            className="px-3 py-2 bg-gray-200 dark:bg-gray-600 hover:bg-gray-300 dark:hover:bg-gray-500 rounded-md text-xs font-semibold whitespace-nowrap"
                                            title="Generate secret acak"
                                        >
                                            Acak
                                        </button>
                                    </div>
                                </div>
                                <div>
                                    <label className={labelClasses}>CoA Port MikroTik (UDP)</label>
                                    <input
                                        type="number"
                                        value={nasForm.ports}
                                        onChange={(e) => setNasForm({ ...nasForm, ports: Number(e.target.value) || 3799 })}
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>IP / Host Server RADIUS (untuk Script MikroTik)</label>
                                    <input
                                        type="text"
                                        placeholder="IP Publik VPS atau IP Gateway VPN (10.100.0.1)"
                                        value={radiusServerIpHint}
                                        onChange={(e) => setRadiusServerIpHint(e.target.value)}
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Deskripsi</label>
                                    <input
                                        type="text"
                                        value={nasForm.description}
                                        onChange={(e) => setNasForm({ ...nasForm, description: e.target.value })}
                                        className={inputClasses}
                                    />
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                                <button
                                    type="submit"
                                    disabled={!!isBusy}
                                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    {isBusy === 'nas' ? 'Menyimpan...' : 'Simpan NAS & Generate Script ROS 6 / 7'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowAddNasForm(false)}
                                    className="px-4 py-2 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-100 rounded-md text-sm font-semibold"
                                >
                                    Batal
                                </button>
                                <span className="text-xs text-gray-500">
                                    Setelah disimpan, script copy-paste MikroTik RouterOS v6 &amp; v7 akan langsung muncul di bawah.
                                </span>
                            </div>
                        </form>
                    </Card>
                    )}

                    {/* Script Integrasi MikroTik ROS 6 & ROS 7 */}
                    {scriptBundle && (
                        <Card title={`Script Integrasi MikroTik — ${scriptBundle.nasName} (${scriptBundle.nasIp})`}>
                            <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setScriptTab('ros7')}
                                            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                                                scriptTab === 'ros7'
                                                    ? 'bg-emerald-600 text-white'
                                                    : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                                            }`}
                                        >
                                            RouterOS v7 (Recommended)
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setScriptTab('ros6')}
                                            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                                                scriptTab === 'ros6'
                                                    ? 'bg-indigo-600 text-white'
                                                    : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                                            }`}
                                        >
                                            RouterOS v6
                                        </button>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={handleCopyScript}
                                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-semibold"
                                        >
                                            {copiedFlag ? 'Tersalin!' : 'Copy Command'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setScriptBundle(null)}
                                            className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 rounded-md text-xs font-semibold"
                                        >
                                            Tutup
                                        </button>
                                    </div>
                                </div>
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                    Copy lalu paste langsung ke <strong>New Terminal</strong> di Winbox MikroTik (Auth UDP {scriptBundle.authPort}, Acct UDP {scriptBundle.acctPort}, CoA UDP {scriptBundle.coaPort}).
                                </p>
                                <pre className="p-3.5 rounded-lg bg-gray-900 text-green-300 text-xs overflow-x-auto font-mono whitespace-pre-wrap leading-relaxed">
                                    {scriptTab === 'ros6' ? scriptBundle.ros6 : scriptBundle.ros7}
                                </pre>
                            </div>
                        </Card>
                    )}

                    {/* Tabel Daftar NAS */}
                    <Card title={`Daftar Router NAS Terdaftar (${nasList.length})`}>
                        <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                                <thead className="bg-gray-50 dark:bg-gray-900/40">
                                    <tr>
                                        <th className="px-3 py-2 text-left font-semibold">IP Router / NAS</th>
                                        <th className="px-3 py-2 text-left font-semibold">Nama</th>
                                        <th className="px-3 py-2 text-left font-semibold">CoA Port</th>
                                        <th className="px-3 py-2 text-left font-semibold">RADIUS Secret</th>
                                        <th className="px-3 py-2 text-left font-semibold">Deskripsi</th>
                                        <th className="px-3 py-2 text-right font-semibold">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                                    {nasList.length > 0 ? (
                                        nasList.map((nas) => (
                                            <tr key={nas.id}>
                                                <td className="px-3 py-2 font-mono font-semibold">{nas.nasname}</td>
                                                <td className="px-3 py-2">{nas.shortname}</td>
                                                <td className="px-3 py-2 font-mono">{nas.ports || 3799}</td>
                                                <td className="px-3 py-2 font-mono text-xs">{nas.secret}</td>
                                                <td className="px-3 py-2 text-xs text-gray-500">{nas.description}</td>
                                                <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                                                    <button
                                                        type="button"
                                                        disabled={isBusy === `script-${nas.id}`}
                                                        onClick={() => handleOpenScriptForNas(nas)}
                                                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-semibold disabled:opacity-50"
                                                    >
                                                        Script ROS 6/7
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteNas(nas.id)}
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
                                                Belum ada router NAS terdaftar. Tambah NAS di form atas atau klik &quot;Inisialisasi Skema FreeRADIUS&quot; di tab Pengaturan Server RADIUS.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </Card>
                </div>
            )}

            {/* TAB 2: SESI AKTIF RADIUS */}
            {activeSection === 'sessions' && (
                <Card title={`Sesi Aktif RADIUS Online (${sessions.length})`}>
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                        <select
                            value={sessionNasFilter}
                            onChange={(e) => {
                                setSessionNasFilter(e.target.value);
                                void loadSessions(e.target.value);
                            }}
                            className="px-3 py-1.5 border rounded-md text-sm bg-white dark:bg-gray-700 dark:border-gray-600"
                        >
                            <option value="">Semua Router NAS</option>
                            {nasList.map((nas) => (
                                <option key={nas.id} value={nas.nasname}>
                                    {nas.shortname || nas.nasname} ({nas.nasname})
                                </option>
                            ))}
                        </select>
                        <button
                            type="button"
                            onClick={() => loadSessions(sessionNasFilter)}
                            className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 rounded-md text-sm font-medium"
                        >
                            Refresh Sesi
                        </button>
                    </div>

                    <div className="overflow-x-auto max-h-96 overflow-y-auto">
                        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs sm:text-sm">
                            <thead className="bg-gray-50 dark:bg-gray-900/40">
                                <tr>
                                    <th className="px-3 py-2 text-left font-semibold">Username</th>
                                    <th className="px-3 py-2 text-left font-semibold">IP Pelanggan</th>
                                    <th className="px-3 py-2 text-left font-semibold">NAS Router</th>
                                    <th className="px-3 py-2 text-left font-semibold">Traffic (Down / Up)</th>
                                    <th className="px-3 py-2 text-right font-semibold">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                                {sessions.length > 0 ? (
                                    sessions.map((s) => (
                                        <tr key={s.radacctid}>
                                            <td className="px-3 py-2 font-mono font-semibold">{s.username}</td>
                                            <td className="px-3 py-2 font-mono">{s.framedipaddress || '-'}</td>
                                            <td className="px-3 py-2 font-mono">{s.nasipaddress}</td>
                                            <td className="px-3 py-2">
                                                {formatBytes(s.acctoutputoctets)} / {formatBytes(s.acctinputoctets)}
                                            </td>
                                            <td className="px-3 py-2 text-right">
                                                <button
                                                    type="button"
                                                    disabled={isBusy === `disc-${s.username}`}
                                                    onClick={() => handleDisconnectSession(s.username)}
                                                    className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-xs font-semibold disabled:opacity-50"
                                                >
                                                    Disconnect (CoA)
                                                </button>
                                            </td>
                                        </tr>
                                    ))
                                ) : (
                                    <tr>
                                        <td colSpan={5} className="px-3 py-6 text-center text-gray-500">
                                            Tidak ada sesi aktif tercatat di radacct.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}

            {/* TAB 3: PENGATURAN SERVER RADIUS & ISOLIR */}
            {activeSection === 'config' && (
                <div className="space-y-6">
                    <Card title="Koneksi Database FreeRADIUS (Lokal & Eksternal)">
                        <div className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className={labelClasses}>Mode Provisioning</label>
                                    <div className="mt-1 px-3 py-2 rounded-md border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 text-sm font-semibold text-green-800 dark:text-green-200 flex items-center gap-2">
                                        <span className="inline-block w-2 h-2 rounded-full bg-green-500"></span>
                                        Full RADIUS (PPPoE &amp; Hotspot Multi-NAS)
                                    </div>
                                </div>
                                <div>
                                    <label className={labelClasses}>Lokasi Database FreeRADIUS</label>
                                    <select
                                        value={radiusSettings.connectionType}
                                        onChange={(e) =>
                                            updateRadiusField(
                                                'connectionType',
                                                e.target.value as RadiusSettingsConfig['connectionType']
                                            )
                                        }
                                        className={inputClasses}
                                    >
                                        <option value="local">Lokal (Container FreeRADIUS + MariaDB VPS ini)</option>
                                        <option value="external">Eksternal RADIUS Server (IP / Host Terpisah)</option>
                                    </select>
                                </div>
                            </div>

                            {radiusSettings.connectionType === 'external' && (
                                <div className="p-4 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20 grid grid-cols-1 md:grid-cols-3 gap-4">
                                    <div>
                                        <label className={labelClasses}>External DB Host / IP</label>
                                        <input
                                            type="text"
                                            value={radiusSettings.externalDb.host}
                                            onChange={(e) => updateExternalDb('host', e.target.value)}
                                            placeholder="103.x.x.x"
                                            className={inputClasses}
                                        />
                                    </div>
                                    <div>
                                        <label className={labelClasses}>Port MySQL/MariaDB</label>
                                        <input
                                            type="number"
                                            value={radiusSettings.externalDb.port}
                                            onChange={(e) => updateExternalDb('port', Number(e.target.value) || 3306)}
                                            className={inputClasses}
                                        />
                                    </div>
                                    <div>
                                        <label className={labelClasses}>Nama Database RADIUS</label>
                                        <input
                                            type="text"
                                            value={radiusSettings.externalDb.database}
                                            onChange={(e) => updateExternalDb('database', e.target.value)}
                                            placeholder="radius"
                                            className={inputClasses}
                                        />
                                    </div>
                                    <div>
                                        <label className={labelClasses}>DB Username</label>
                                        <input
                                            type="text"
                                            value={radiusSettings.externalDb.user}
                                            onChange={(e) => updateExternalDb('user', e.target.value)}
                                            placeholder="radius"
                                            className={inputClasses}
                                        />
                                    </div>
                                    <div className="md:col-span-2">
                                        <label className={labelClasses}>DB Password</label>
                                        <input
                                            type="password"
                                            value={radiusSettings.externalDb.password}
                                            onChange={(e) => updateExternalDb('password', e.target.value)}
                                            placeholder="Password database RADIUS eksternal"
                                            className={inputClasses}
                                        />
                                    </div>
                                </div>
                            )}

                            <div className="flex flex-wrap gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={handleTestConnection}
                                    disabled={!!isBusy}
                                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    {isBusy === 'test' ? 'Menguji...' : 'Tes Koneksi RADIUS DB'}
                                </button>
                                <button
                                    type="button"
                                    onClick={handleInitSchema}
                                    disabled={!!isBusy}
                                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    {isBusy === 'schema' ? 'Memproses...' : 'Inisialisasi Skema FreeRADIUS'}
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSyncAll}
                                    disabled={!!isBusy}
                                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    {isBusy === 'sync' ? 'Menyinkronkan...' : 'Sync Paket & Pelanggan ke RADIUS'}
                                </button>
                            </div>
                        </div>
                    </Card>

                    <Card title="Konfigurasi Isolir RADIUS (Profile + Redirect Halaman Isolir)">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div>
                                <label className={labelClasses}>Nama Grup RADIUS Isolir</label>
                                <input
                                    type="text"
                                    value={radiusSettings.isolirGroupName}
                                    onChange={(e) => updateRadiusField('isolirGroupName', e.target.value)}
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>MikroTik-Group / Profile Isolir</label>
                                <input
                                    type="text"
                                    value={radiusSettings.isolirProfileName}
                                    onChange={(e) => updateRadiusField('isolirProfileName', e.target.value)}
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>Framed-Pool Isolir</label>
                                <input
                                    type="text"
                                    value={radiusSettings.isolirPoolName}
                                    onChange={(e) => updateRadiusField('isolirPoolName', e.target.value)}
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>MikroTik-Address-List Isolir</label>
                                <input
                                    type="text"
                                    value={radiusSettings.isolirAddressList}
                                    onChange={(e) => updateRadiusField('isolirAddressList', e.target.value)}
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>Rate-Limit Isolir</label>
                                <input
                                    type="text"
                                    value={radiusSettings.isolirRateLimit}
                                    onChange={(e) => updateRadiusField('isolirRateLimit', e.target.value)}
                                    placeholder="128k/128k"
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>Default CoA Port (UDP)</label>
                                <input
                                    type="number"
                                    value={radiusSettings.defaultCoaPort}
                                    onChange={(e) => updateRadiusField('defaultCoaPort', Number(e.target.value) || 3799)}
                                    className={inputClasses}
                                />
                            </div>
                            <div className="md:col-span-3">
                                <label className={labelClasses}>Host / IP Tujuan Redirect Halaman Isolir</label>
                                <input
                                    type="text"
                                    value={radiusSettings.isolirRedirectUrl}
                                    onChange={(e) => updateRadiusField('isolirRedirectUrl', e.target.value)}
                                    placeholder="contoh: 103.10.10.20 atau billing.ispanda.com"
                                    className={inputClasses}
                                />
                            </div>
                        </div>

                        <div className="mt-4 pt-4 border-t dark:border-gray-700 flex justify-end">
                            <button
                                type="button"
                                onClick={handleSaveRadiusSettings}
                                disabled={!!isBusy}
                                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                            >
                                {isBusy === 'save-config' ? 'Menyimpan...' : 'Simpan Pengaturan RADIUS'}
                            </button>
                        </div>
                    </Card>
                </div>
            )}

            {/* TAB 4: SOFT REMINDER (UNPAID PRE-DUE CAPTIVE NUDGE) */}
            {activeSection === 'soft_reminder' && (
                <div className="space-y-6 pb-8">
                    <Card className="p-5">
                        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b dark:border-gray-700">
                            <div>
                                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                                    Pengaturan Soft Reminder (Pengingat Sebelum Jatuh Tempo)
                                </h3>
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                    Pelanggan dengan invoice <strong>Unpaid</strong> menjelang jatuh tempo tetap dapat berinternet (tidak diblokir), namun secara berkala diarahkan ke halaman pengingat pembayaran publik.
                                </p>
                            </div>
                            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60">
                                <input
                                    type="checkbox"
                                    checked={Boolean(radiusSettings.softReminderEnabled)}
                                    onChange={(e) => updateRadiusField('softReminderEnabled', e.target.checked)}
                                    className="h-4 w-4 text-amber-500 rounded focus:ring-amber-500"
                                />
                                <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                                    {radiusSettings.softReminderEnabled ? 'Soft Reminder AKTIF' : 'Soft Reminder Nonaktif'}
                                </span>
                            </label>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mt-5">
                            <div>
                                <label className={labelClasses}>Mulai H-berapa Sebelum Jatuh Tempo (Hari)</label>
                                <input
                                    type="number"
                                    min={1}
                                    max={30}
                                    value={radiusSettings.softReminderDaysBeforeDue ?? 5}
                                    onChange={(e) => updateRadiusField('softReminderDaysBeforeDue', Math.max(1, Number(e.target.value) || 5))}
                                    className={inputClasses}
                                />
                                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                                    Contoh: <strong>5</strong> → jika jatuh tempo tgl 10, mulai aktif tgl 5.
                                </p>
                            </div>
                            <div>
                                <label className={labelClasses}>Interval Pengingat (Jam)</label>
                                <input
                                    type="number"
                                    min={1}
                                    max={72}
                                    value={radiusSettings.softReminderIntervalHours ?? 4}
                                    onChange={(e) => updateRadiusField('softReminderIntervalHours', Math.max(1, Number(e.target.value) || 4))}
                                    className={inputClasses}
                                />
                                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                                    ± {Math.max(1, Math.floor(24 / Math.max(1, Number(radiusSettings.softReminderIntervalHours || 4))))}x pengingat per hari (cooldown MikroTik).
                                </p>
                            </div>
                            <div>
                                <label className={labelClasses}>RADIUS IP Pool Unpaid (Opsional)</label>
                                <select
                                    value={radiusSettings.softReminderPoolName || ''}
                                    onChange={(e) => updateRadiusField('softReminderPoolName', e.target.value)}
                                    className={inputClasses}
                                >
                                    <option value="">— Tanpa ganti IP Pool (Address-List saja) —</option>
                                    {ipPools.map((p) => (
                                        <option key={p.poolName} value={p.poolName}>
                                            {p.poolName} ({p.startIp} - {p.endIp})
                                        </option>
                                    ))}
                                </select>
                                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                                    Buat pool di menu <strong>PPPoE Profiles → + Tambah IP Pool RADIUS</strong>.
                                </p>
                            </div>
                            <div>
                                <label className={labelClasses}>Nama MikroTik Address-List</label>
                                <input
                                    type="text"
                                    value={radiusSettings.softReminderAddressList || 'UNPAID'}
                                    onChange={(e) => updateRadiusField('softReminderAddressList', e.target.value)}
                                    placeholder="UNPAID"
                                    className={`${inputClasses} font-mono`}
                                />
                                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                                    Dikirim FreeRADIUS via <code className="font-mono">Mikrotik-Address-List</code>.
                                </p>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                            <div>
                                <label className={labelClasses}>Judul Halaman Reminder Pelanggan</label>
                                <input
                                    type="text"
                                    value={radiusSettings.softReminderTitle || ''}
                                    onChange={(e) => updateRadiusField('softReminderTitle', e.target.value)}
                                    placeholder="Pengingat Jatuh Tempo Tagihan"
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>URL Halaman Publik Reminder</label>
                                <div className="mt-1 flex items-center gap-2">
                                    <input
                                        type="text"
                                        readOnly
                                        value={softReminderInfo.reminderUrl || `${window.location.origin}/#unpaid-reminder`}
                                        className={`${inputClasses} mt-0 font-mono text-xs bg-slate-100 dark:bg-slate-800`}
                                    />
                                    <a
                                        href="/#unpaid-reminder"
                                        target="_blank"
                                        rel="noreferrer"
                                        className="px-3 py-2 text-xs font-semibold rounded-md bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 whitespace-nowrap"
                                    >
                                        Preview
                                    </a>
                                </div>
                            </div>
                            <div className="md:col-span-2">
                                <label className={labelClasses}>Pesan Pengingat untuk Pelanggan</label>
                                <textarea
                                    rows={2}
                                    value={radiusSettings.softReminderMessage || ''}
                                    onChange={(e) => updateRadiusField('softReminderMessage', e.target.value)}
                                    placeholder="Tagihan internet Anda akan segera jatuh tempo. Silakan lakukan pembayaran agar layanan tetap aktif tanpa gangguan."
                                    className={inputClasses}
                                />
                            </div>
                        </div>

                        <div className="mt-5 pt-4 border-t dark:border-gray-700 flex flex-wrap items-center justify-between gap-3">
                            <div className="text-xs text-gray-600 dark:text-gray-300">
                                Status saat ini:{' '}
                                <span className="font-semibold text-amber-600 dark:text-amber-400">
                                    {softReminderInfo.activeCount} pelanggan
                                </span>{' '}
                                sedang ditandai dalam daftar Soft Reminder (<code className="font-mono">{radiusSettings.softReminderAddressList || 'UNPAID'}</code>).
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    onClick={handleRunSoftReminderSync}
                                    disabled={!!isBusy}
                                    className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    {isBusy === 'soft-sync' ? 'Menyinkronkan...' : 'Jalankan Sync Soft Reminder Sekarang'}
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        await handleSaveRadiusSettings();
                                        await loadSoftReminderInfo();
                                    }}
                                    disabled={!!isBusy}
                                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                                >
                                    {isBusy === 'save-config' ? 'Menyimpan...' : 'Simpan Pengaturan'}
                                </button>
                            </div>
                        </div>
                    </Card>

                    {/* Script Generator MikroTik Soft Reminder */}
                    <Card className="p-5">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                            <div>
                                <h4 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                                    Script MikroTik — Soft Reminder (Tanpa Blokir Internet)
                                </h4>
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                    Simpan pengaturan terlebih dahulu jika mengubah interval jam / address-list agar script ter-update.
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setSoftScriptTab('ros7')}
                                    className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                                        softScriptTab === 'ros7'
                                            ? 'bg-indigo-600 text-white'
                                            : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                                    }`}
                                >
                                    RouterOS v7
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSoftScriptTab('ros6')}
                                    className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                                        softScriptTab === 'ros6'
                                            ? 'bg-indigo-600 text-white'
                                            : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                                    }`}
                                >
                                    RouterOS v6
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const text = softScriptTab === 'ros7' ? softReminderInfo.ros7 : softReminderInfo.ros6;
                                        navigator.clipboard.writeText(text || '');
                                        setSoftCopied(true);
                                        setTimeout(() => setSoftCopied(false), 2000);
                                    }}
                                    className="px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-700 text-white"
                                >
                                    {softCopied ? 'Tersalin!' : 'Copy Script'}
                                </button>
                            </div>
                        </div>
                        <pre className="p-4 rounded-lg bg-slate-950 text-emerald-300 text-xs font-mono overflow-x-auto max-h-80 leading-relaxed">
                            {softScriptTab === 'ros7' ? softReminderInfo.ros7 : softReminderInfo.ros6}
                        </pre>
                    </Card>
                </div>
            )}
        </div>
    );
};

export default NasRadius;
