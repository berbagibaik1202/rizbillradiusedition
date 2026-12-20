import React, { useCallback, useEffect, useState } from 'react';
import Card from '../../common/Card';
import { RadiusSettingsConfig } from '../../../types';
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

interface RadiusSettingsProps {
    settings: RadiusSettingsConfig;
    onChange: (next: RadiusSettingsConfig) => void;
}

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

const RadiusSettings: React.FC<RadiusSettingsProps> = ({ settings, onChange }) => {
    const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [isBusy, setIsBusy] = useState<string | null>(null);

    // Multi-NAS state
    const [nasList, setNasList] = useState<NasItem[]>([]);
    const [nasForm, setNasForm] = useState({
        nasname: '',
        shortname: '',
        secret: '',
        ports: 3799,
        description: 'MikroTik Router',
    });

    // Live sessions state
    const [sessions, setSessions] = useState<RadiusSessionItem[]>([]);
    const [sessionNasFilter, setSessionNasFilter] = useState('');

    // Script modal/box state
    const [mikrotikScript, setMikrotikScript] = useState<string>('');
    const [scriptServerIp, setScriptServerIp] = useState('');
    const [scriptSecret, setScriptSecret] = useState('');

    const updateField = <K extends keyof RadiusSettingsConfig>(key: K, value: RadiusSettingsConfig[K]) => {
        onChange({ ...settings, [key]: value });
    };

    const updateExternalDb = (key: keyof RadiusSettingsConfig['externalDb'], value: string | number) => {
        onChange({
            ...settings,
            externalDb: {
                ...settings.externalDb,
                [key]: value,
            },
        });
    };

    const loadNasList = useCallback(async () => {
        try {
            const res = await fetchWithAuth('/api/radius/nas');
            const data = await res.json();
            if (res.ok && Array.isArray(data.nas)) {
                setNasList(data.nas);
            }
        } catch {
            // Schema may not be initialized yet
        }
    }, []);

    const loadSessions = useCallback(async (nasIp = '') => {
        try {
            const qs = nasIp ? `?nasIp=${encodeURIComponent(nasIp)}` : '';
            const res = await fetchWithAuth(`/api/radius/sessions${qs}`);
            const data = await res.json();
            if (res.ok && Array.isArray(data.sessions)) {
                setSessions(data.sessions);
            }
        } catch {
            // Schema may not be initialized yet
        }
    }, []);

    useEffect(() => {
        void loadNasList();
        void loadSessions();
    }, [loadNasList, loadSessions]);

    const handleTestConnection = async () => {
        setIsBusy('test');
        setStatusMessage(null);
        try {
            const res = await fetchWithAuth('/api/radius/test-connection', {
                method: 'POST',
                body: JSON.stringify({ radiusSettings: settings }),
            });
            const data = await res.json();
            setStatusMessage({ type: 'success', text: data.message || 'Koneksi RADIUS DB berhasil.' });
            await loadNasList();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err?.message || 'Gagal test koneksi RADIUS.' });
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
                body: JSON.stringify({ radiusSettings: settings }),
            });
            const data = await res.json();
            setStatusMessage({ type: 'success', text: data.message || 'Skema RADIUS berhasil dibuat.' });
            await loadNasList();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err?.message || 'Gagal inisialisasi skema RADIUS.' });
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
            setStatusMessage({ type: 'success', text: data.message || 'Sinkronisasi RADIUS selesai.' });
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err?.message || 'Gagal sinkronisasi ke RADIUS.' });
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
                body: JSON.stringify(nasForm),
            });
            const data = await res.json();
            setStatusMessage({ type: 'success', text: data.message || 'NAS berhasil ditambahkan.' });
            setNasForm({ nasname: '', shortname: '', secret: '', ports: 3799, description: 'MikroTik Router' });
            await loadNasList();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err?.message || 'Gagal menyimpan NAS.' });
        } finally {
            setIsBusy(null);
        }
    };

    const handleDeleteNas = async (id: number) => {
        if (!window.confirm('Hapus NAS router ini dari daftar RADIUS?')) return;
        try {
            await fetchWithAuth(`/api/radius/nas/${id}`, { method: 'DELETE' });
            await loadNasList();
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err?.message || 'Gagal menghapus NAS.' });
        }
    };

    const handleDisconnectSession = async (username: string) => {
        setIsBusy(`disc-${username}`);
        try {
            const res = await fetchWithAuth('/api/radius/sessions/disconnect', {
                method: 'POST',
                body: JSON.stringify({ username }),
            });
            const data = await res.json();
            setStatusMessage({ type: data.success ? 'success' : 'error', text: data.message });
            await loadSessions(sessionNasFilter);
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err?.message || 'Gagal mengirim CoA Disconnect.' });
        } finally {
            setIsBusy(null);
        }
    };

    const handleLoadScript = async () => {
        try {
            const qs = new URLSearchParams();
            if (scriptServerIp.trim()) qs.set('radiusServerIp', scriptServerIp.trim());
            if (scriptSecret.trim()) qs.set('radiusSecret', scriptSecret.trim());
            const res = await fetchWithAuth(`/api/radius/mikrotik-script?${qs.toString()}`);
            const data = await res.json();
            if (data.script) setMikrotikScript(data.script);
        } catch (err: any) {
            setStatusMessage({ type: 'error', text: err?.message || 'Gagal memuat script MikroTik.' });
        }
    };

    return (
        <div className="space-y-6">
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

            {/* 1. Mode & Koneksi RADIUS */}
            <Card title="Konfigurasi Server RADIUS (Lokal & Eksternal)">
                <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className={labelClasses}>Mode Provisioning Jaringan</label>
                            <select
                                value={settings.mode}
                                onChange={(e) => updateField('mode', e.target.value as RadiusSettingsConfig['mode'])}
                                className={inputClasses}
                            >
                                <option value="mikrotik">MikroTik API Langsung</option>
                                <option value="radius">Full RADIUS (PPPoE & Hotspot Multi-NAS)</option>
                                <option value="hybrid">Hybrid (RADIUS + MikroTik API)</option>
                            </select>
                            <p className="text-xs text-gray-500 mt-1">
                                Pilih <strong>Full RADIUS</strong> untuk operasi Multi-NAS tanpa ketergantungan API MikroTik, atau <strong>Hybrid</strong> saat masa migrasi.
                            </p>
                        </div>

                        <div>
                            <label className={labelClasses}>Lokasi Database FreeRADIUS</label>
                            <select
                                value={settings.connectionType}
                                onChange={(e) => updateField('connectionType', e.target.value as RadiusSettingsConfig['connectionType'])}
                                className={inputClasses}
                            >
                                <option value="local">Lokal (Container FreeRADIUS + MariaDB VPS ini)</option>
                                <option value="external">Eksternal RADIUS Server (IP / Host Terpisah)</option>
                            </select>
                        </div>
                    </div>

                    {settings.connectionType === 'external' && (
                        <div className="p-4 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20 grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div>
                                <label className={labelClasses}>External DB Host / IP</label>
                                <input
                                    type="text"
                                    value={settings.externalDb.host}
                                    onChange={(e) => updateExternalDb('host', e.target.value)}
                                    placeholder="103.x.x.x"
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>Port MySQL/MariaDB</label>
                                <input
                                    type="number"
                                    value={settings.externalDb.port}
                                    onChange={(e) => updateExternalDb('port', Number(e.target.value) || 3306)}
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>Nama Database RADIUS</label>
                                <input
                                    type="text"
                                    value={settings.externalDb.database}
                                    onChange={(e) => updateExternalDb('database', e.target.value)}
                                    placeholder="radius"
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>DB Username</label>
                                <input
                                    type="text"
                                    value={settings.externalDb.user}
                                    onChange={(e) => updateExternalDb('user', e.target.value)}
                                    placeholder="radius"
                                    className={inputClasses}
                                />
                            </div>
                            <div className="md:col-span-2">
                                <label className={labelClasses}>DB Password</label>
                                <input
                                    type="password"
                                    value={settings.externalDb.password}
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
                            {isBusy === 'test' ? 'Menguji...' : 'Test Koneksi RADIUS DB'}
                        </button>
                        <button
                            type="button"
                            onClick={handleInitSchema}
                            disabled={!!isBusy}
                            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                        >
                            {isBusy === 'schema' ? 'Membuat Skema...' : 'Inisialisasi Skema FreeRADIUS'}
                        </button>
                        <button
                            type="button"
                            onClick={handleSyncAll}
                            disabled={!!isBusy}
                            className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                        >
                            {isBusy === 'sync' ? 'Menyinkronkan...' : 'Sync Paket & Pelanggan ke RADIUS'}
                        </button>
                    </div>
                </div>
            </Card>

            {/* 2. Konfigurasi Isolir Profile & Halaman Isolir */}
            <Card title="Profil Isolir & Halaman Isolir (RADIUS)">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                        <label className={labelClasses}>Nama Group Isolir (RADIUS)</label>
                        <input
                            type="text"
                            value={settings.isolirGroupName}
                            onChange={(e) => updateField('isolirGroupName', e.target.value)}
                            className={inputClasses}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>MikroTik-Group / Profile Isolir</label>
                        <input
                            type="text"
                            value={settings.isolirProfileName}
                            onChange={(e) => updateField('isolirProfileName', e.target.value)}
                            className={inputClasses}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Framed-Pool Isolir</label>
                        <input
                            type="text"
                            value={settings.isolirPoolName}
                            onChange={(e) => updateField('isolirPoolName', e.target.value)}
                            className={inputClasses}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>MikroTik-Address-List Isolir</label>
                        <input
                            type="text"
                            value={settings.isolirAddressList}
                            onChange={(e) => updateField('isolirAddressList', e.target.value)}
                            className={inputClasses}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Rate-Limit Isolir</label>
                        <input
                            type="text"
                            value={settings.isolirRateLimit}
                            onChange={(e) => updateField('isolirRateLimit', e.target.value)}
                            placeholder="128k/128k"
                            className={inputClasses}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Port CoA Default (UDP)</label>
                        <input
                            type="number"
                            value={settings.defaultCoaPort}
                            onChange={(e) => updateField('defaultCoaPort', Number(e.target.value) || 3799)}
                            className={inputClasses}
                        />
                    </div>
                </div>
            </Card>

            {/* 3. Multi-NAS Manager */}
            <Card title={`Manajemen Multi-NAS / Router MikroTik (${nasList.length})`}>
                <form onSubmit={handleAddNas} className="grid grid-cols-1 md:grid-cols-5 gap-3 mb-4">
                    <input
                        type="text"
                        required
                        placeholder="IP Router NAS (10.x.x.x)"
                        value={nasForm.nasname}
                        onChange={(e) => setNasForm({ ...nasForm, nasname: e.target.value })}
                        className={inputClasses}
                    />
                    <input
                        type="text"
                        placeholder="Nama Singkat (Router-1)"
                        value={nasForm.shortname}
                        onChange={(e) => setNasForm({ ...nasForm, shortname: e.target.value })}
                        className={inputClasses}
                    />
                    <input
                        type="text"
                        required
                        placeholder="RADIUS Secret"
                        value={nasForm.secret}
                        onChange={(e) => setNasForm({ ...nasForm, secret: e.target.value })}
                        className={inputClasses}
                    />
                    <input
                        type="number"
                        placeholder="CoA Port (3799)"
                        value={nasForm.ports}
                        onChange={(e) => setNasForm({ ...nasForm, ports: Number(e.target.value) || 3799 })}
                        className={inputClasses}
                    />
                    <button
                        type="submit"
                        disabled={isBusy === 'nas'}
                        className="mt-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                    >
                        + Tambah NAS
                    </button>
                </form>

                <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                        <thead className="bg-gray-50 dark:bg-gray-900/40">
                            <tr>
                                <th className="px-3 py-2 text-left font-semibold">IP NAS</th>
                                <th className="px-3 py-2 text-left font-semibold">Nama</th>
                                <th className="px-3 py-2 text-left font-semibold">CoA Port</th>
                                <th className="px-3 py-2 text-left font-semibold">Secret</th>
                                <th className="px-3 py-2 text-right font-semibold">Aksi</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                            {nasList.length > 0 ? (
                                nasList.map((nas) => (
                                    <tr key={nas.id}>
                                        <td className="px-3 py-2 font-mono">{nas.nasname}</td>
                                        <td className="px-3 py-2">{nas.shortname || '-'}</td>
                                        <td className="px-3 py-2">{nas.ports || 3799}</td>
                                        <td className="px-3 py-2 font-mono text-xs">{nas.secret}</td>
                                        <td className="px-3 py-2 text-right">
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteNas(nas.id)}
                                                className="text-red-600 hover:underline text-xs font-semibold"
                                            >
                                                Hapus
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            ) : (
                                <tr>
                                    <td colSpan={5} className="px-3 py-4 text-center text-gray-500">
                                        Belum ada router NAS terdaftar.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </Card>

            {/* 4. Sesi Online Aktif RADIUS (radacct) */}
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

                <div className="overflow-x-auto max-h-72 overflow-y-auto">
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
                                    <td colSpan={5} className="px-3 py-4 text-center text-gray-500">
                                        Tidak ada sesi aktif tercatat di radacct.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </Card>

            {/* 5. Generator Script MikroTik */}
            <Card title="Generator Script MikroTik (PPPoE + Hotspot + Isolir + CoA)">
                <div className="flex flex-wrap gap-2 mb-3">
                    <input
                        type="text"
                        placeholder="IP Server RADIUS (VPS)"
                        value={scriptServerIp}
                        onChange={(e) => setScriptServerIp(e.target.value)}
                        className="px-3 py-1.5 border rounded-md text-sm bg-white dark:bg-gray-700 dark:border-gray-600"
                    />
                    <input
                        type="text"
                        placeholder="Secret NAS"
                        value={scriptSecret}
                        onChange={(e) => setScriptSecret(e.target.value)}
                        className="px-3 py-1.5 border rounded-md text-sm bg-white dark:bg-gray-700 dark:border-gray-600"
                    />
                    <button
                        type="button"
                        onClick={handleLoadScript}
                        className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-md text-sm font-semibold"
                    >
                        Generate Script MikroTik
                    </button>
                </div>
                {mikrotikScript && (
                    <pre className="p-3 rounded-lg bg-gray-900 text-green-300 text-xs overflow-x-auto font-mono whitespace-pre-wrap">
                        {mikrotikScript}
                    </pre>
                )}
            </Card>
        </div>
    );
};

export default RadiusSettings;
