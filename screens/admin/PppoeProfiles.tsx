import React, { useState, useEffect, useCallback } from 'react';
import Card from '../../components/common/Card';
import DeleteConfirmationModal from '../../components/common/DeleteConfirmationModal';
import { PppoeProfile, PppoeUser } from '../../types';
import { fetchWithAuth } from '~/components/api';

const API_URL = '/api';

// --- Form Modal ---
interface ProfileFormModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (profile: Omit<PppoeProfile, 'id' | 'userCount'> & { id?: string }) => Promise<void>;
    profile: PppoeProfile | null;
    isSaving: boolean;
}

const ProfileFormModal: React.FC<ProfileFormModalProps> = ({ isOpen, onClose, onSave, profile, isSaving }) => {
    const isEditing = Boolean(profile?.id);
    const [formData, setFormData] = useState({
        name: '',
        mikrotikGroup: '',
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
                    localAddress: profile.localAddress || '',
                    remoteAddressPool: profile.remoteAddressPool || '',
                    rateLimit: profile.rateLimit || '',
                });
            } else {
                setFormData({ name: '', mikrotikGroup: '', localAddress: '', remoteAddressPool: '', rateLimit: '' });
            }
        }
    }, [profile, isOpen]);

    if (!isOpen) return null;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSave({ ...formData, id: profile?.id });
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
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
                            <label htmlFor="pppoe-profile-pool" className={labelClasses}>
                                Nama IP Pool MikroTik (<code className="font-mono">Framed-Pool</code> — Opsional)
                            </label>
                            <input
                                id="pppoe-profile-pool"
                                type="text"
                                name="remoteAddressPool"
                                placeholder="Kosongkan jika pakai pool bawaan /ppp profile MikroTik"
                                value={formData.remoteAddressPool}
                                onChange={handleInputChange}
                                className={`${inputClasses} font-mono`}
                            />
                            <p className={hintClasses}>
                                Jika diisi, harus persis sama dengan nama di <code className="font-mono">/ip pool</code> MikroTik (contoh: <code className="font-mono">pool-pppoe</code>). <strong>Kosongkan</strong> jika tidak ingin menimpa pool dari <code className="font-mono">/ppp profile</code> MikroTik.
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
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [editingProfile, setEditingProfile] = useState<PppoeProfile | null>(null);
    const [deletingProfile, setDeletingProfile] = useState<PppoeProfile | null>(null);
    const [error, setError] = useState<string | null>(null);

    const fetchAllData = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        try {
            const [profilesRes, usersRes] = await Promise.all([
                fetchWithAuth(`${API_URL}/pppoe/profiles`),
                fetchWithAuth(`${API_URL}/pppoe/users`),
            ]);
            if (!profilesRes.ok || !usersRes.ok) throw new Error('Failed to fetch initial data.');

            setProfiles(await profilesRes.json());
            setUsers(await usersRes.json());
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
                isSaving={isSaving}
            />
            <DeleteConfirmationModal
                isOpen={!!deletingProfile}
                onClose={() => setDeletingProfile(null)}
                onConfirm={handleDeleteProfile}
                itemName={deletingProfile?.name || ''}
                itemType="PPPoE profile"
                isLoading={isDeleting}
            />
            <div className="flex justify-between items-center">
                <h2 className="text-2xl font-bold text-gray-800 dark:text-gray-100">PPPoE Profiles</h2>
                <button
                    onClick={() => setEditingProfile({} as PppoeProfile)}
                    className="bg-blue-600 text-white px-4 py-2 rounded-md hover:bg-blue-700 font-semibold shadow-sm"
                >
                    Add New Profile
                </button>
            </div>
            {error && (
                 <div className="bg-red-100 border-l-4 border-red-500 text-red-700 p-4 rounded-md" role="alert">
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
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">IP Pool (Framed-Pool)</th>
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
                                    <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-gray-500 dark:text-gray-400">
                                        {profile.remoteAddressPool || (profile.mikrotikGroup ? <span className="text-xs italic font-sans text-slate-400">Ikuti Group MikroTik</span> : '-')}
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
        </div>
    );
};

export default PppoeProfiles;