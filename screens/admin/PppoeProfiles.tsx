import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Card from '../../components/common/Card';
import DeleteConfirmationModal from '../../components/common/DeleteConfirmationModal';
import { PppoeProfile, PppoeUser, RadiusIpPool } from '../../types';
import { fetchWithAuth } from '~/components/api';

const API_URL = '/api';

const ipv4ToIntClient = (ip: string): number | null => {
    const parts = ip.trim().split('.');
    if (parts.length !== 4) return null;
    let acc = 0;
    for (const p of parts) {
        if (!/^\d+$/.test(p)) return null;
        const n = Number(p);
        if (n < 0 || n > 255) return null;
        acc = (acc * 256) + n;
    }
    return acc;
};

// --- IP Pool Form Modal ---
interface IpPoolFormModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (data: { poolName: string; startIp: string; endIp: string }) => Promise<void>;
    isSaving: boolean;
}

const IpPoolFormModal: React.FC<IpPoolFormModalProps> = ({ isOpen, onClose, onSave, isSaving }) => {
    const [poolName, setPoolName] = useState('');
    const [startIp, setStartIp] = useState('10.50.0.2');
    const [endIp, setEndIp] = useState('10.50.0.254');

    useEffect(() => {
        if (isOpen) {
            setPoolName('');
            setStartIp('10.50.0.2');
            setEndIp('10.50.0.254');
        }
    }, [isOpen]);

    const ipRangePreview = useMemo(() => {
        const s = ipv4ToIntClient(startIp);
        const e = ipv4ToIntClient(endIp);
        if (s === null || e === null) return { valid: false, text: 'Format IPv4 belum valid' };
        if (s > e) return { valid: false, text: 'Start IP harus <= End IP' };
        const count = (e - s) + 1;
        if (count > 4096) return { valid: false, text: `Terlalu besar (${count} IP, maks 4096 IP per pool)` };
        return { valid: true, text: `${count} alamat IP akan digenerate ke radippool` };
    }, [startIp, endIp]);

    if (!isOpen) return null;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!ipRangePreview.valid) return;
        onSave({ poolName: poolName.trim(), startIp: startIp.trim(), endIp: endIp.trim() });
    };

    const inputClasses = "mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900/70 dark:placeholder-slate-400 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition-colors font-mono";
    const labelClasses = "block text-xs font-semibold text-slate-700 dark:text-slate-200";
    const hintClasses = "mt-1 text-[11px] text-slate-500 dark:text-slate-400";

    return (
        <div className="fixed z-30 inset-0 overflow-y-auto">
            <div className="flex items-center justify-center min-h-screen p-4">
                <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={onClose}></div>
                <div className="relative bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 rounded-xl shadow-saas-md p-6 z-40 w-full max-w-md">
                    <div className="mb-4 pb-3 border-b border-slate-200/80 dark:border-slate-800">
                        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Tambah RADIUS IP Pool Dinamis</h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            FreeRADIUS (<code className="font-mono">sqlippool</code>) akan membagi IP otomatis dari range ini tanpa perlu membuat <code className="font-mono">/ip pool</code> di MikroTik.
                        </p>
                    </div>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div>
                            <label htmlFor="ip-pool-name" className={labelClasses}>
                                Nama IP Pool <span className="text-rose-500">*</span>
                            </label>
                            <input
                                id="ip-pool-name"
                                type="text"
                                placeholder="contoh: pool-pppoe-1"
                                value={poolName}
                                onChange={(e) => setPoolName(e.target.value)}
                                className={inputClasses}
                                required
                                maxLength={30}
                            />
                            <p className={hintClasses}>Hanya huruf, angka, strip (-), underscore (_), atau titik (maks 30 karakter).</p>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label htmlFor="ip-pool-start" className={labelClasses}>
                                    Start IP <span className="text-rose-500">*</span>
                                </label>
                                <input
                                    id="ip-pool-start"
                                    type="text"
                                    placeholder="10.50.0.2"
                                    value={startIp}
                                    onChange={(e) => setStartIp(e.target.value)}
                                    className={inputClasses}
                                    required
                                />
                            </div>
                            <div>
                                <label htmlFor="ip-pool-end" className={labelClasses}>
                                    End IP <span className="text-rose-500">*</span>
                                </label>
                                <input
                                    id="ip-pool-end"
                                    type="text"
                                    placeholder="10.50.0.254"
                                    value={endIp}
                                    onChange={(e) => setEndIp(e.target.value)}
                                    className={inputClasses}
                                    required
                                />
                            </div>
                        </div>
                        <div className={`text-xs px-3 py-2 rounded-lg border ${
                            ipRangePreview.valid
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                                : 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
                        }`}>
                            {ipRangePreview.text}
                        </div>
                        <div className="flex justify-end space-x-2 pt-3 border-t border-slate-200/80 dark:border-slate-800">
                            <button
                                type="button"
                                onClick={onClose}
                                className="px-4 py-2 text-sm font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg transition-colors"
                            >
                                Batal
                            </button>
                            <button
                                type="submit"
                                disabled={isSaving || !ipRangePreview.valid}
                                className="px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors"
                            >
                                {isSaving ? 'Membuat...' : 'Simpan IP Pool'}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    );
};

// --- Form Modal ---
interface ProfileFormModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (profile: Omit<PppoeProfile, 'id' | 'userCount'> & { id?: string }) => Promise<void>;
    profile: PppoeProfile | null;
    ipPools: RadiusIpPool[];
    isSaving: boolean;
}

const ProfileFormModal: React.FC<ProfileFormModalProps> = ({ isOpen, onClose, onSave, profile, ipPools, isSaving }) => {
    const isEditing = Boolean(profile?.id);
    const [formData, setFormData] = useState({
        name: '',
        mikrotikGroup: '',
        radiusIpPool: '',
        localAddress: '',
        remoteAddressPool: '',
        rateLimit: '',
    });

    useEffect(() => {
        if (isOpen) {
            if (profile && profile.id) {
                setFormData({
                    name: profile.name || '',
                    mikrotikGroup: profile.mikrotikGroup || '',
                    radiusIpPool: profile.radiusIpPool || '',
                    localAddress: profile.localAddress || '',
                    remoteAddressPool: profile.remoteAddressPool || '',
                    rateLimit: profile.rateLimit || '',
                });
            } else {
                setFormData({ name: '', mikrotikGroup: '', radiusIpPool: '', localAddress: '', remoteAddressPool: '', rateLimit: '' });
            }
        }
    }, [profile, isOpen]);

    if (!isOpen) return null;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSave({ ...formData, id: profile?.id });
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
    };
    
    const inputClasses = "mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900/70 dark:placeholder-slate-400 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition-colors";
    const labelClasses = "block text-xs font-semibold text-slate-700 dark:text-slate-200";
    const hintClasses = "mt-1 text-[11px] text-slate-500 dark:text-slate-400";

    return (
        <div className="fixed z-30 inset-0 overflow-y-auto">
            <div className="flex items-center justify-center min-h-screen p-4">
                <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={onClose}></div>
                <div className="relative bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 rounded-xl shadow-saas-md p-6 z-40 w-full max-w-lg">
                    <div className="mb-4 pb-3 border-b border-slate-200/80 dark:border-slate-800">
                        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                            {isEditing ? 'Edit PPPoE Profile (RADIUS)' : 'Tambah PPPoE Profile (RADIUS)'}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Atribut grup ini dikirim FreeRADIUS (<code className="font-mono">radgroupreply</code>) ke router MikroTik saat user PPPoE login.
                        </p>
                    </div>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div>
                            <label htmlFor="pppoe-profile-name" className={labelClasses}>
                                Nama Profile (RADIUS / Billing) <span className="text-rose-500">*</span>
                            </label>
                            <input
                                id="pppoe-profile-name"
                                type="text"
                                name="name"
                                placeholder="contoh: Paket-20Mbps atau GOLD"
                                value={formData.name}
                                onChange={handleInputChange}
                                className={inputClasses}
                                required
                                disabled={isEditing}
                            />
                            <p className={hintClasses}>
                                Nama profile di aplikasi billing &amp; <code className="font-mono">groupname</code> di FreeRADIUS (dipilih pada PPPoE User / Paket).
                            </p>
                        </div>

                        <div>
                            <label htmlFor="pppoe-profile-mikrotik-group" className={labelClasses}>
                                Group PPPoE Profile MikroTik (<code className="font-mono">Mikrotik-Group</code> — Opsional)
                            </label>
                            <input
                                id="pppoe-profile-mikrotik-group"
                                type="text"
                                name="mikrotikGroup"
                                placeholder="contoh: GOLD atau default (persis nama /ppp profile di MikroTik)"
                                value={formData.mikrotikGroup}
                                onChange={handleInputChange}
                                className={`${inputClasses} font-mono`}
                            />
                            <p className={hintClasses}>
                                Samakan persis (huruf besar/kecil) dengan nama <code className="font-mono">/ppp profile</code> di MikroTik. Jika diisi, IP Pool &amp; Rate Limit dapat langsung mengikuti <code className="font-mono">/ppp profile</code> MikroTik.
                            </p>
                        </div>

                        <div>
                            <label htmlFor="pppoe-profile-ratelimit" className={labelClasses}>
                                Rate Limit (<code className="font-mono">Mikrotik-Rate-Limit</code> — Opsional)
                            </label>
                            <input
                                id="pppoe-profile-ratelimit"
                                type="text"
                                name="rateLimit"
                                placeholder={formData.mikrotikGroup ? 'Kosongkan untuk pakai rate limit dari Group MikroTik' : 'contoh: 10M/10M atau 5M/20M'}
                                value={formData.rateLimit}
                                onChange={handleInputChange}
                                className={`${inputClasses} font-mono`}
                            />
                            <p className={hintClasses}>
                                Format RouterOS <code className="font-mono">Upload/Download</code>. <strong>Boleh dikosongkan</strong> jika sudah menggunakan Group PPPoE Profile MikroTik agar kecepatan mengikuti profile di MikroTik.
                            </p>
                        </div>

                        <div>
                            <label htmlFor="pppoe-profile-radius-pool" className={labelClasses}>
                                RADIUS IP Pool Dinamis (<code className="font-mono">Pool-Name</code> — Opsional)
                            </label>
                            <select
                                id="pppoe-profile-radius-pool"
                                name="radiusIpPool"
                                value={formData.radiusIpPool}
                                onChange={handleInputChange}
                                className={inputClasses}
                            >
                                <option value="">— Tidak pakai RADIUS IP Pool (pakai pool MikroTik) —</option>
                                {ipPools.map((pool) => (
                                    <option key={pool.poolName} value={pool.poolName}>
                                        {pool.poolName} ({pool.startIp} - {pool.endIp} • sisa {pool.availableIps}/{pool.totalIps})
                                    </option>
                                ))}
                            </select>
                            <p className={hintClasses}>
                                Jika dipilih, FreeRADIUS (<code className="font-mono">sqlippool</code>) otomatis membagikan IP ke user tanpa perlu setting <code className="font-mono">/ip pool</code> di MikroTik.
                            </p>
                        </div>

                        <div>
                            <label htmlFor="pppoe-profile-pool" className={labelClasses}>
                                Nama IP Pool MikroTik (<code className="font-mono">Framed-Pool</code> — Opsional)
                            </label>
                            <input
                                id="pppoe-profile-pool"
                                type="text"
                                name="remoteAddressPool"
                                placeholder={formData.radiusIpPool ? 'Kosongkan karena sudah pakai RADIUS IP Pool' : 'Kosongkan jika pakai pool bawaan /ppp profile MikroTik'}
                                value={formData.remoteAddressPool}
                                onChange={handleInputChange}
                                className={`${inputClasses} font-mono`}
                            />
                            <p className={hintClasses}>
                                Hanya diisi jika ingin memakai nama <code className="font-mono">/ip pool</code> yang dibuat di MikroTik. <strong>Kosongkan</strong> jika memakai RADIUS IP Pool di atas atau pool bawaan <code className="font-mono">/ppp profile</code> MikroTik.
                            </p>
                        </div>

                        <div>
                            <label htmlFor="pppoe-profile-local" className={labelClasses}>
                                Local Address (Catatan Referensi — Opsional)
                            </label>
                            <input
                                id="pppoe-profile-local"
                                type="text"
                                name="localAddress"
                                placeholder="contoh: 10.10.0.1 (diatur di /ppp profile MikroTik)"
                                value={formData.localAddress}
                                onChange={handleInputChange}
                                className={`${inputClasses} font-mono`}
                            />
                            <p className={hintClasses}>
                                Hanya sebagai catatan referensi; Local Address gateway tetap dikonfigurasi di <code className="font-mono">/ppp profile</code> MikroTik.
                            </p>
                        </div>

                        <div className="flex justify-end space-x-2 pt-3 border-t border-slate-200/80 dark:border-slate-800">
                            <button
                                type="button"
                                onClick={onClose}
                                className="px-4 py-2 text-sm font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg transition-colors"
                            >
                                Batal
                            </button>
                            <button
                                type="submit"
                                disabled={isSaving}
                                className="px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors"
                            >
                                {isSaving ? 'Menyimpan...' : 'Simpan Profile'}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    );
};

// --- Main Component ---
const PppoeProfiles: React.FC = () => {
    const [profiles, setProfiles] = useState<PppoeProfile[]>([]);
    const [users, setUsers] = useState<PppoeUser[]>([]);
    const [ipPools, setIpPools] = useState<RadiusIpPool[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [isPoolModalOpen, setIsPoolModalOpen] = useState(false);
    const [isSavingPool, setIsSavingPool] = useState(false);
    const [deletingPool, setDeletingPool] = useState<RadiusIpPool | null>(null);
    const [releasingPoolName, setReleasingPoolName] = useState<string | null>(null);
    const [editingProfile, setEditingProfile] = useState<PppoeProfile | null>(null);
    const [deletingProfile, setDeletingProfile] = useState<PppoeProfile | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const fetchAllData = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        try {
            const [profilesRes, usersRes, poolsRes] = await Promise.all([
                fetchWithAuth(`${API_URL}/pppoe/profiles`),
                fetchWithAuth(`${API_URL}/pppoe/users`),
                fetchWithAuth(`${API_URL}/pppoe/ip-pools`),
            ]);
            if (!profilesRes.ok || !usersRes.ok) throw new Error('Failed to fetch initial data.');

            setProfiles(await profilesRes.json());
            setUsers(await usersRes.json());
            if (poolsRes.ok) {
                setIpPools(await poolsRes.json());
            }
        } catch (err: any) {
            setError(err.message);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchAllData();
    }, [fetchAllData]);

    const handleSaveProfile = async (profileData: Omit<PppoeProfile, 'id' | 'userCount'> & { id?: string }) => {
        setIsSaving(true);
        setError(null);
        const isEditing = !!profileData.id;
        const url = isEditing ? `${API_URL}/pppoe/profiles/${profileData.id}` : `${API_URL}/pppoe/profiles`;
        const method = isEditing ? 'PUT' : 'POST';

        try {
            const res = await fetchWithAuth(url, {
                method,
                body: JSON.stringify(profileData),
            });
            if (!res.ok) {
                const data = await res.json();
                throw new Error(data.message || `Failed to ${isEditing ? 'update' : 'create'} profile.`);
            }
            await fetchAllData();
        } catch (err: any) {
            setError(err.message);
        } finally {
            setIsSaving(false);
            setEditingProfile(null);
        }
    };

    const handleDeleteProfile = async () => {
        if (!deletingProfile) return;
        setIsDeleting(true);
        setError(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/profiles/${deletingProfile.id}`, { method: 'DELETE' });
            if (!res.ok) {
                 const data = await res.json();
                 throw new Error(data.message || 'Failed to delete profile.');
            }
            await fetchAllData();
        } catch (err: any) {
            setError(err.message);
        } finally {
            setIsDeleting(false);
            setDeletingProfile(null);
        }
    };

    const handleSaveIpPool = async (poolData: { poolName: string; startIp: string; endIp: string }) => {
        setIsSavingPool(true);
        setError(null);
        setNotice(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/ip-pools`, {
                method: 'POST',
                body: JSON.stringify(poolData),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal membuat RADIUS IP Pool.');
            setIpPools(data);
            setIsPoolModalOpen(false);
            setNotice(`RADIUS IP Pool "${poolData.poolName}" (${poolData.startIp} - ${poolData.endIp}) berhasil dibuat.`);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setIsSavingPool(false);
        }
    };

    const handleDeleteIpPool = async () => {
        if (!deletingPool) return;
        setIsDeleting(true);
        setError(null);
        setNotice(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/ip-pools/${encodeURIComponent(deletingPool.poolName)}`, {
                method: 'DELETE',
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal menghapus RADIUS IP Pool.');
            setIpPools(data);
            await fetchAllData();
            setNotice(`RADIUS IP Pool "${deletingPool.poolName}" berhasil dihapus.`);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setIsDeleting(false);
            setDeletingPool(null);
        }
    };

    const handleReleasePoolLeases = async (poolName: string) => {
        setReleasingPoolName(poolName);
        setError(null);
        setNotice(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/ip-pools/${encodeURIComponent(poolName)}/release`, {
                method: 'POST',
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal mereset lease IP Pool.');
            if (Array.isArray(data.pools)) setIpPools(data.pools);
            setNotice(`Lease IP Pool "${poolName}" berhasil direset.`);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setReleasingPoolName(null);
        }
    };
    
    // Calculate user counts for each profile
    const profilesWithCounts = profiles.map(profile => ({
        ...profile,
        userCount: users.filter(user => user.profile === profile.name).length
    }));

    if (isLoading) {
        return <p>Loading profiles...</p>;
    }

    return (
        <div className="space-y-6">
            <ProfileFormModal
                isOpen={!!editingProfile}
                onClose={() => setEditingProfile(null)}
                onSave={handleSaveProfile}
                profile={editingProfile}
                ipPools={ipPools}
                isSaving={isSaving}
            />
            <IpPoolFormModal
                isOpen={isPoolModalOpen}
                onClose={() => setIsPoolModalOpen(false)}
                onSave={handleSaveIpPool}
                isSaving={isSavingPool}
            />
            <DeleteConfirmationModal
                isOpen={!!deletingProfile}
                onClose={() => setDeletingProfile(null)}
                onConfirm={handleDeleteProfile}
                itemName={deletingProfile?.name || ''}
                itemType="PPPoE profile"
                isLoading={isDeleting}
            />
            <DeleteConfirmationModal
                isOpen={!!deletingPool}
                onClose={() => setDeletingPool(null)}
                onConfirm={handleDeleteIpPool}
                itemName={deletingPool?.poolName || ''}
                itemType="RADIUS IP Pool"
                isLoading={isDeleting}
            />
            <div className="flex justify-between items-center flex-wrap gap-3">
                <h2 className="text-2xl font-bold text-gray-800 dark:text-gray-100">PPPoE Profiles &amp; RADIUS IP Pool</h2>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => setIsPoolModalOpen(true)}
                        className="bg-emerald-600 text-white px-4 py-2 rounded-md hover:bg-emerald-700 font-semibold shadow-sm"
                    >
                        + Tambah IP Pool RADIUS
                    </button>
                    <button
                        onClick={() => setEditingProfile({} as PppoeProfile)}
                        className="bg-blue-600 text-white px-4 py-2 rounded-md hover:bg-blue-700 font-semibold shadow-sm"
                    >
                        Add New Profile
                    </button>
                </div>
            </div>
            {notice && (
                <div className="bg-emerald-50 dark:bg-emerald-950/40 border-l-4 border-emerald-500 text-emerald-700 dark:text-emerald-300 p-4 rounded-md text-sm">
                    {notice}
                </div>
            )}
            {error && (
                 <div className="bg-red-100 dark:bg-red-900/40 border-l-4 border-red-500 text-red-700 dark:text-red-300 p-4 rounded-md" role="alert">
                    <p className="font-bold">Error</p>
                    <p>{error}</p>
                 </div>
            )}
            <Card>
                <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                        <thead className="bg-gray-50 dark:bg-gray-700/50">
                            <tr>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Nama Profile</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">MikroTik Group</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Rate Limit</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">IP Pool</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Users</th>
                                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                            {profilesWithCounts.map(profile => (
                                <tr key={profile.id}>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-gray-100">{profile.name}</td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-indigo-600 dark:text-indigo-400">
                                        {profile.mikrotikGroup || <span className="text-gray-400 font-sans">-</span>}
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                                        {profile.rateLimit ? (
                                            <span className="font-mono">{profile.rateLimit}</span>
                                        ) : profile.mikrotikGroup ? (
                                            <span className="text-xs italic text-slate-400">Ikuti Group MikroTik</span>
                                        ) : (
                                            '-'
                                        )}
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                                        {profile.radiusIpPool ? (
                                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-mono font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                                                RADIUS: {profile.radiusIpPool}
                                            </span>
                                        ) : profile.remoteAddressPool ? (
                                            <span className="font-mono">MikroTik: {profile.remoteAddressPool}</span>
                                        ) : profile.mikrotikGroup ? (
                                            <span className="text-xs italic text-slate-400">Ikuti Group MikroTik</span>
                                        ) : (
                                            '-'
                                        )}
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{profile.userCount}</td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-2">
                                        <button onClick={() => setEditingProfile(profile)} className="text-blue-600 dark:text-blue-400 hover:underline">Edit</button>
                                        <button onClick={() => setDeletingProfile(profile)} className="text-red-600 dark:text-red-400 hover:underline">Delete</button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Card>

            {/* Dynamic RADIUS IP Pools Section */}
            <Card>
                <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between flex-wrap gap-3">
                    <div>
                        <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                            RADIUS IP Pool Dinamis (<code className="font-mono text-xs">sqlippool / radippool</code>)
                        </h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                            Range IP di bawah ini dibagi otomatis oleh FreeRADIUS ke semua router MikroTik tanpa perlu membuat <code className="font-mono">/ip pool</code> di MikroTik.
                        </p>
                    </div>
                    <button
                        onClick={() => setIsPoolModalOpen(true)}
                        className="text-xs font-semibold px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                        + Tambah Pool
                    </button>
                </div>
                <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                        <thead className="bg-gray-50 dark:bg-gray-700/50">
                            <tr>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Nama Pool</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Range IP</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Pemakaian</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Tersedia</th>
                                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                            {ipPools.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
                                        Belum ada RADIUS IP Pool dinamis. Klik <strong>+ Tambah IP Pool RADIUS</strong> untuk membuat range IP.
                                    </td>
                                </tr>
                            ) : (
                                ipPools.map((pool) => {
                                    const pct = pool.totalIps > 0 ? Math.round((pool.usedIps / pool.totalIps) * 100) : 0;
                                    return (
                                        <tr key={pool.poolName}>
                                            <td className="px-6 py-4 whitespace-nowrap text-sm font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                                                {pool.poolName}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-gray-700 dark:text-gray-300">
                                                {pool.startIp} – {pool.endIp}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-300">
                                                <div className="flex items-center gap-2">
                                                    <div className="w-24 h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                                                        <div
                                                            className="h-full bg-indigo-500 rounded-full"
                                                            style={{ width: `${Math.min(100, pct)}%` }}
                                                        />
                                                    </div>
                                                    <span className="text-xs font-mono">
                                                        {pool.usedIps}/{pool.totalIps} ({pct}%)
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-gray-600 dark:text-gray-300">
                                                {pool.availableIps} IP
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-3">
                                                <button
                                                    onClick={() => handleReleasePoolLeases(pool.poolName)}
                                                    disabled={releasingPoolName === pool.poolName}
                                                    className="text-amber-600 dark:text-amber-400 hover:underline disabled:opacity-50"
                                                    title="Lepaskan semua lease IP yang menggantung pada pool ini"
                                                >
                                                    {releasingPoolName === pool.poolName ? 'Resetting...' : 'Reset Lease'}
                                                </button>
                                                <button
                                                    onClick={() => setDeletingPool(pool)}
                                                    className="text-red-600 dark:text-red-400 hover:underline"
                                                >
                                                    Delete
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </Card>
        </div>
    );
};

export default PppoeProfiles;