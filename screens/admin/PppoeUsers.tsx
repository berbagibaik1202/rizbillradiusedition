import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Card from '../../components/common/Card';
import DeleteConfirmationModal from '../../components/common/DeleteConfirmationModal';
import PppoeImportRadiusModal from '../../components/admin/PppoeImportRadiusModal';
import { PppoeUser, PppoeProfile, Customer } from '../../types';
import { fetchWithAuth } from '~/components/api';

const API_URL = '/api';

const normalizePppoeUsers = (payload: unknown): PppoeUser[] => {
    if (!Array.isArray(payload)) return [];
    return payload.map((user: any) => ({
        id: String(user?.id || ''),
        name: String(user?.name || ''),
        password: user?.password ? String(user.password) : undefined,
        service: String(user?.service || 'pppoe'),
        profile: String(user?.profile || ''),
        comment: String(user?.comment || ''),
        disabled: Boolean(user?.disabled),
        active: Boolean(user?.active),
    }));
};

// --- Icon Components for Bulk Actions ---
const EnableIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>;
const DisableIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 1a9 9 0 100 18 9 9 0 000-18zM7 9a1 1 0 000 2h6a1 1 0 100-2H7z" clipRule="evenodd" /></svg>;
const TrashIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>;
const CloseIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>;


// --- User Form Modal ---
interface UserFormModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (data: { id?: string; name: string; password?: string; profile: string; comment: string }) => Promise<void>;
    user: PppoeUser | null;
    profiles: PppoeProfile[];
    isSaving: boolean;
}

const UserFormModal: React.FC<UserFormModalProps> = ({ isOpen, onClose, onSave, user, profiles, isSaving }) => {
    const getInitialState = useCallback(() => ({
        name: '',
        password: '',
        profile: profiles[0]?.name || '',
        comment: '',
    }), [profiles]);

    const [formData, setFormData] = useState(getInitialState());

    useEffect(() => {
        if (isOpen) {
            if (user) {
                setFormData({
                    name: user.name,
                    password: '', // Always clear password for editing for security
                    profile: user.profile,
                    comment: user.comment,
                });
            } else {
                setFormData(getInitialState());
            }
        }
    }, [user, isOpen, getInitialState]);

    if (!isOpen) return null;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSave({ ...formData, id: user?.id });
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    const inputClasses = "w-full p-2 border rounded bg-gray-50 dark:bg-gray-700 dark:border-gray-600 dark:text-white dark:placeholder-gray-400 focus:ring-blue-500 focus:border-blue-500";

    return (
        <div className="fixed z-20 inset-0 overflow-y-auto">
            <div className="flex items-center justify-center min-h-screen p-4">
                <div className="fixed inset-0 bg-gray-500 bg-opacity-75 dark:bg-black/80" onClick={onClose}></div>
                <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 z-30 w-full max-w-lg">
                    <h2 className="text-lg font-semibold mb-4 dark:text-gray-200">{user ? 'Edit PPPoE User' : 'Add New PPPoE User'}</h2>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div>
                            <label htmlFor="name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Username</label>
                            <input type="text" name="name" id="name" value={formData.name} onChange={handleInputChange} className={`mt-1 ${inputClasses}`} required disabled={!!user} />
                        </div>
                        <div>
                            <label htmlFor="password" aria-label="Password" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Password</label>
                            <input type="password" name="password" id="password" value={formData.password} onChange={handleInputChange} className={`mt-1 ${inputClasses}`} placeholder={user ? 'Leave blank to keep unchanged' : 'Required'} required={!user} />
                        </div>
                        <div>
                            <label htmlFor="profile" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Profile</label>
                            <select name="profile" id="profile" value={formData.profile} onChange={handleInputChange} className={`mt-1 ${inputClasses}`}>
                                {profiles.map(p => <option key={p.id} value={p.name}>{p.name}</option>)}
                            </select>
                        </div>
                         <div>
                            <label htmlFor="comment" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Comment (Customer ID)</label>
                            <input type="text" name="comment" id="comment" value={formData.comment} onChange={handleInputChange} className={`mt-1 ${inputClasses}`} placeholder="Optional: Link to customer" />
                        </div>
                        <div className="flex justify-end space-x-2 pt-4">
                            <button type="button" onClick={onClose} className="px-4 py-2 bg-gray-200 dark:bg-gray-600 dark:text-gray-300 rounded hover:bg-gray-300 dark:hover:bg-gray-500">Cancel</button>
                            <button type="submit" disabled={isSaving} className="px-4 py-2 bg-blue-600 text-white rounded disabled:bg-blue-400">
                                {isSaving ? 'Saving...' : 'Save User'}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    );
};


// --- Main Component ---
const PppoeUsers: React.FC = () => {
    const [users, setUsers] = useState<PppoeUser[]>([]);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isExporting, setIsExporting] = useState<string | null>(null);
    const [profiles, setProfiles] = useState<PppoeProfile[]>([]);
    const [customers, setCustomers] = useState<Customer[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [editingUser, setEditingUser] = useState<PppoeUser | null>(null);
    const [deletingUser, setDeletingUser] = useState<PppoeUser | null>(null);
    const [actionInProgress, setActionInProgress] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
    const [deletingMode, setDeletingMode] = useState<'single' | 'bulk' | null>(null);
    const [bulkActionInProgress, setBulkActionInProgress] = useState<string | null>(null);
    const [isRouterOnline, setIsRouterOnline] = useState(true);
    const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
    const [enabledFilter, setEnabledFilter] = useState<'all' | 'enabled' | 'disabled'>('all');

    // Pagination state
    const [currentPage, setCurrentPage] = useState(1);
    const ITEMS_PER_PAGE = 20;


    const refreshUsersLive = useCallback(async (showSpinner = false) => {
        if (showSpinner) setIsRefreshing(true);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/users?includeActive=true`);
            const headerOnline = res.headers.get('X-Router-Online');
            setIsRouterOnline(headerOnline !== 'false');
            setUsers(normalizePppoeUsers(await res.json()));
            setLastUpdated(new Date());
        } catch (err) {
            console.warn('Background refresh PPPoE users failed:', err);
            setIsRouterOnline(false);
        } finally {
            if (showSpinner) setIsRefreshing(false);
        }
    }, []);

    const fetchInitialData = useCallback(async () => {
        setError(null);
        setIsLoading(true);
        try {
            const results = await Promise.allSettled([
                fetchWithAuth(`${API_URL}/pppoe/users?includeActive=true`),
                fetchWithAuth(`${API_URL}/pppoe/profiles`),
                fetchWithAuth(`${API_URL}/customers`),
            ]);

            const [usersResult, profilesResult, customersResult] = results;

            if (usersResult.status === 'fulfilled') {
                const headerOnline = usersResult.value.headers.get('X-Router-Online');
                setIsRouterOnline(headerOnline !== 'false');
                setUsers(normalizePppoeUsers(await usersResult.value.json()));
                setLastUpdated(new Date());
            } else {
                setIsRouterOnline(false);
            }
            if (profilesResult.status === 'fulfilled') {
                setProfiles(await profilesResult.value.json());
            }
            if (customersResult.status === 'fulfilled') {
                setCustomers(await customersResult.value.json());
            }

            const requiredFailures = [usersResult, profilesResult, customersResult]
                .filter(result => result.status === 'rejected') as PromiseRejectedResult[];
            if (requiredFailures.length > 0) {
                throw requiredFailures[0].reason;
            }
        } catch (err: any) {
            console.error("Failed to fetch data:", err);
            setError("A network error occurred while fetching data.");
            setIsRouterOnline(false);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchInitialData();
    }, [fetchInitialData]);

    useEffect(() => {
        const interval = setInterval(() => {
            if (!document.hidden) {
                refreshUsersLive(false);
            }
        }, 10000);

        const handleVisibilityChange = () => {
            if (!document.hidden) {
                refreshUsersLive(false);
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [refreshUsersLive]);

    const handleAddUser = () => {
        setEditingUser(null);
        setIsModalOpen(true);
    };

    const handleEditUser = (user: PppoeUser) => {
        setEditingUser(user);
        setIsModalOpen(true);
    };
    
    const handleSaveUser = async (userData: { id?: string; name: string; password?: string; profile: string; comment: string }) => {
        setIsSaving(true);
        setError(null);
        const isEditing = !!userData.id;
        const url = isEditing ? `${API_URL}/pppoe/users/${userData.id}` : `${API_URL}/pppoe/users`;
        const method = isEditing ? 'PUT' : 'POST';

        try {
            const res = await fetchWithAuth(url, {
                method,
                body: JSON.stringify(userData),
            });
            setUsers(normalizePppoeUsers(await res.json()));
            setIsModalOpen(false);
            void refreshUsersLive(false);
        } catch (err: any) {
            console.error("Failed to save user:", err);
            setError(err.message);
        } finally {
            setIsSaving(false);
        }
    };

    const confirmDelete = async () => {
        if (deletingMode === 'single' && deletingUser) {
            setActionInProgress(deletingUser.id);
            setError(null);
            try {
                const res = await fetchWithAuth(`${API_URL}/pppoe/users/${deletingUser.id}`, { method: 'DELETE' });
                setUsers(normalizePppoeUsers(await res.json()));
                void refreshUsersLive(false);
            } catch (err: any) {
                setError(err.message);
            } finally {
                setActionInProgress(null);
            }
        } else if (deletingMode === 'bulk') {
            setBulkActionInProgress('delete');
            setError(null);
            try {
                const res = await fetchWithAuth(`${API_URL}/pppoe/users/bulk-delete`, {
                    method: 'POST',
                    body: JSON.stringify({ ids: selectedUsers }),
                });
                setUsers(normalizePppoeUsers(await res.json()));
                setSelectedUsers([]);
                void refreshUsersLive(false);
            } catch (err: any) {
                setError(err.message);
            } finally {
                setBulkActionInProgress(null);
            }
        }
        setDeletingUser(null);
        setDeletingMode(null);
    };
    
     const handleToggleUserStatus = async (user: PppoeUser) => {
        const action = user.disabled ? 'enable' : 'disable';
        setActionInProgress(user.id);
        setError(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/users/${user.id}/${action}`, { method: 'POST' });
            setUsers(normalizePppoeUsers(await res.json()));
            void refreshUsersLive(false);
        } catch (err: any) {
            console.error(`Failed to ${action} user:`, err);
            setError(err.message);
        } finally {
            setActionInProgress(null);
        }
    };

    const handleReconnectUser = async (username: string) => {
        setActionInProgress(username); // Using username as ID for this action
        setError(null);
        try {
            const encodedUsername = encodeURIComponent(username);
            const res = await fetchWithAuth(`${API_URL}/pppoe/users/${encodedUsername}/reconnect`, { method: 'POST' });
            setUsers(normalizePppoeUsers(await res.json()));
            void refreshUsersLive(false);
        } catch (err: any) {
            console.error('Failed to reconnect user:', err);
            setError(err.message);
        } finally {
            setActionInProgress(null);
        }
    };
    
    const customersMap = useMemo(() => {
        return customers.reduce((acc, customer) => {
            acc[customer.id] = customer.name;
            return acc;
        }, {} as Record<string, string>);
    }, [customers]);

    const filterCounts = useMemo(() => {
        return {
            online: users.filter(u => u.active).length,
            offline: users.filter(u => !u.active).length,
            enabled: users.filter(u => !u.disabled).length,
            disabled: users.filter(u => u.disabled).length,
        };
    }, [users]);

    const filteredUsers = useMemo(() => {
        return users
            .filter(u => {
                if (!searchQuery) return true;
                const lowercasedQuery = searchQuery.toLowerCase();
                return String(u.name || '').toLowerCase().includes(lowercasedQuery) ||
                    String(u.profile || '').toLowerCase().includes(lowercasedQuery) ||
                    String(u.comment || '').toLowerCase().includes(lowercasedQuery) ||
                    String(customersMap[u.comment] || '').toLowerCase().includes(lowercasedQuery);
            })
            .filter(u => {
                if (statusFilter === 'all') return true;
                return statusFilter === 'online' ? u.active : !u.active;
            })
            .filter(u => {
                if (enabledFilter === 'all') return true;
                return enabledFilter === 'enabled' ? !u.disabled : u.disabled;
            });
    }, [users, searchQuery, customersMap, statusFilter, enabledFilter]);
    
    // Reset page number when filters change
    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, statusFilter, enabledFilter]);

    // Pagination logic
    const totalPages = Math.ceil(filteredUsers.length / ITEMS_PER_PAGE);
    const paginatedUsers = useMemo(() => {
        const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
        return filteredUsers.slice(startIndex, startIndex + ITEMS_PER_PAGE);
    }, [filteredUsers, currentPage]);

    
    const handleSelectOne = (userId: string, isSelected: boolean) => {
        setSelectedUsers(prev => isSelected ? [...prev, userId] : prev.filter(id => id !== userId));
    };

    const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
        const pageIds = paginatedUsers.map(u => u.id);
        if (e.target.checked) {
            setSelectedUsers(prev => [...new Set([...prev, ...pageIds])]);
        } else {
            setSelectedUsers(prev => prev.filter(id => !pageIds.includes(id)));
        }
    };

    const areAllOnPageSelected = paginatedUsers.length > 0 && paginatedUsers.every(u => selectedUsers.includes(u.id));
    
    const handleBulkAction = async (action: 'enable' | 'disable') => {
        setBulkActionInProgress(action);
        setError(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/users/bulk-action`, {
                method: 'POST',
                body: JSON.stringify({ action, ids: selectedUsers }),
            });
            setUsers(normalizePppoeUsers(await res.json()));
            setSelectedUsers([]);
            void refreshUsersLive(false);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setBulkActionInProgress(null);
        }
    };

    const handleExportUsers = async (format: 'rsc' | 'csv') => {
        setIsExporting(format);
        setError(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/pppoe/users/export?format=${format}`);
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.message || 'Gagal mengexport PPPoE users.');
            }
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            const dateStamp = new Date().toISOString().slice(0, 10);
            a.href = url;
            a.download = format === 'csv' ? `pppoe-users-${dateStamp}.csv` : `pppoe-users-mikrotik-${dateStamp}.rsc`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
        } catch (err: any) {
            setError(err.message || 'Gagal mengexport PPPoE users.');
        } finally {
            setIsExporting(null);
        }
    };

    const handleDeleteSelected = () => {
        if (selectedUsers.length > 0) {
            setDeletingMode('bulk');
            setDeletingUser({} as PppoeUser); // Dummy object to open modal
        }
    };

    const FilterButton: React.FC<{
        active: boolean;
        onClick: () => void;
        children: React.ReactNode;
        count?: number;
    }> = ({ active, onClick, children, count }) => (
        <button
            type="button"
            onClick={onClick}
            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
                active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-600 border dark:border-gray-600'
            }`}
        >
            {children}
            {typeof count === 'number' && <span className="ml-1.5 opacity-75">({count})</span>}
        </button>
    );


    return (
        <div className="space-y-6">
            <UserFormModal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                onSave={handleSaveUser}
                user={editingUser}
                profiles={profiles}
                isSaving={isSaving}
            />
            <PppoeImportRadiusModal
                isOpen={isImportModalOpen}
                onClose={() => setIsImportModalOpen(false)}
                profiles={profiles}
                onImported={() => fetchInitialData()}
            />
            <DeleteConfirmationModal
                isOpen={deletingMode !== null}
                onClose={() => { setDeletingUser(null); setDeletingMode(null); }}
                onConfirm={confirmDelete}
                itemName={deletingMode === 'bulk' ? `${selectedUsers.length} user(s)` : deletingUser?.name || ''}
                itemType="PPPoE User"
                isLoading={actionInProgress === deletingUser?.id || bulkActionInProgress === 'delete'}
            />

            <div className="flex justify-between items-center flex-wrap gap-4">
                <div className="flex items-center gap-3 flex-wrap">
                    <h2 className="text-2xl font-bold text-gray-800 dark:text-gray-100">PPPoE Users</h2>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                        Live 10d{lastUpdated ? ` • ${lastUpdated.toLocaleTimeString('id-ID')}` : ''}
                    </span>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        onClick={() => refreshUsersLive(true)}
                        disabled={isRefreshing || isLoading}
                        className="bg-blue-600 text-white px-3 py-2 rounded-md hover:bg-blue-700 font-semibold shadow-sm transition-colors disabled:opacity-50"
                        title="Perbarui status online & daftar user dari RADIUS sekarang"
                    >
                        {isRefreshing ? 'Refreshing...' : 'Refresh'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setIsImportModalOpen(true)}
                        className="bg-indigo-600 text-white px-4 py-2 rounded-md hover:bg-indigo-700 font-semibold shadow-sm transition-colors"
                    >
                        Import Backup (.rsc / CSV)
                    </button>
                    <button
                        type="button"
                        onClick={() => handleExportUsers('rsc')}
                        disabled={!!isExporting}
                        className="bg-teal-600 text-white px-4 py-2 rounded-md hover:bg-teal-700 font-semibold shadow-sm transition-colors disabled:opacity-50"
                        title="Download file .rsc siap import ke MikroTik (/import file-name=...)"
                    >
                        {isExporting === 'rsc' ? 'Exporting...' : 'Export MikroTik (.rsc)'}
                    </button>
                    <button
                        type="button"
                        onClick={() => handleExportUsers('csv')}
                        disabled={!!isExporting}
                        className="bg-slate-600 text-white px-3 py-2 rounded-md hover:bg-slate-700 font-semibold shadow-sm transition-colors disabled:opacity-50"
                        title="Download backup daftar user dalam format CSV"
                    >
                        {isExporting === 'csv' ? '...' : 'Export CSV'}
                    </button>
                    <button onClick={handleAddUser} disabled={!isRouterOnline} className="bg-green-600 text-white px-4 py-2 rounded-md hover:bg-green-700 font-semibold shadow-sm transition-colors disabled:bg-gray-400">Add User</button>
                </div>
            </div>
             {!isRouterOnline && (
                <div className="bg-yellow-100 dark:bg-yellow-800/30 border-l-4 border-yellow-500 text-yellow-700 dark:text-yellow-300 p-4 rounded-md" role="alert">
                    <p className="font-bold">RADIUS Server Tidak Terjangkau</p>
                    <p>Menampilkan data cache lokal. Status sesi aktif tidak tersedia sementara.</p>
                </div>
            )}
             {error && <div className="bg-red-100 dark:bg-red-900/40 border-l-4 border-red-500 text-red-700 dark:text-red-300 p-4 rounded-md" role="alert"><p className="font-bold">Error</p><p>{error}</p></div>}
            <Card>
                <div className="border-b dark:border-gray-700 pb-4 mb-4 space-y-4 px-4 pt-4">
                     <div>
                        <input
                            type="text"
                            placeholder="Search by username, profile, customer ID or name..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="pl-4 pr-4 py-2 border dark:border-gray-600 rounded-md w-full sm:w-96 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-800 dark:text-white"
                        />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                        <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-gray-600 dark:text-gray-300">Status:</span>
                            <FilterButton active={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>All</FilterButton>
                            <FilterButton active={statusFilter === 'online'} onClick={() => setStatusFilter('online')} count={filterCounts.online}>Online</FilterButton>
                            <FilterButton active={statusFilter === 'offline'} onClick={() => setStatusFilter('offline')} count={filterCounts.offline}>Offline</FilterButton>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-gray-600 dark:text-gray-300">Config:</span>
                            <FilterButton active={enabledFilter === 'all'} onClick={() => setEnabledFilter('all')}>All</FilterButton>
                            <FilterButton active={enabledFilter === 'enabled'} onClick={() => setEnabledFilter('enabled')} count={filterCounts.enabled}>Enabled</FilterButton>
                            <FilterButton active={enabledFilter === 'disabled'} onClick={() => setEnabledFilter('disabled')} count={filterCounts.disabled}>Disabled</FilterButton>
                        </div>
                    </div>

                    {selectedUsers.length > 0 && (
                        <div className="pt-4 flex items-center justify-start gap-4">
                            <span className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                                {selectedUsers.length} selected
                            </span>
                            <div className="flex items-center gap-2">
                                <button onClick={() => handleBulkAction('enable')} disabled={!!bulkActionInProgress || !isRouterOnline} className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-white bg-green-600 rounded-md hover:bg-green-700 transition-colors shadow-sm disabled:bg-gray-400">
                                    <EnableIcon /> <span>Enable</span>
                                </button>
                                <button onClick={() => handleBulkAction('disable')} disabled={!!bulkActionInProgress || !isRouterOnline} className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-white bg-orange-500 rounded-md hover:bg-orange-600 transition-colors shadow-sm disabled:bg-gray-400">
                                    <DisableIcon /> <span>Disable</span>
                                </button>
                                <button onClick={handleDeleteSelected} disabled={!!bulkActionInProgress || !isRouterOnline} className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-white bg-red-600 rounded-md hover:bg-red-700 transition-colors shadow-sm disabled:bg-gray-400">
                                <TrashIcon /> <span>Delete</span>
                                </button>
                            </div>
                            <button onClick={() => setSelectedUsers([])} className="p-1.5 text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-full" aria-label="Clear selection">
                                <CloseIcon />
                            </button>
                        </div>
                    )}
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left text-gray-500 dark:text-gray-400">
                        <thead className="text-xs text-gray-700 uppercase bg-gray-50 dark:bg-gray-700 dark:text-gray-400">
                        <tr>
                            <th scope="col" className="p-4">
                                <input
                                    type="checkbox"
                                    className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
                                    onChange={handleSelectAll}
                                    checked={areAllOnPageSelected}
                                    aria-label="Select all users on this page"
                                />
                            </th>
                            <th scope="col" className="px-6 py-3">Status</th>
                            <th scope="col" className="px-6 py-3">Username</th>
                            <th scope="col" className="px-6 py-3">Profile</th>
                            <th scope="col" className="px-6 py-3">Linked Customer</th>
                            <th scope="col" className="px-6 py-3 text-right">Actions</th>
                        </tr>
                        </thead>
                        <tbody>
                        {paginatedUsers.length > 0 ? paginatedUsers.map((user, index) => (
                            <tr key={user.id || `${user.name}-${index}`} className={`border-b dark:border-gray-700 ${user.disabled ? 'bg-gray-50 dark:bg-gray-700/60' : 'bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-600'}`}>
                                <td className="p-4" onClick={(e) => e.stopPropagation()}>
                                    <input
                                        type="checkbox"
                                        className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
                                        checked={selectedUsers.includes(user.id)}
                                        onChange={(e) => handleSelectOne(user.id, e.target.checked)}
                                        aria-label={`Select user ${user.name}`}
                                    />
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap">
                                    <div>
                                        <div className="flex items-center space-x-2">
                                            <span 
                                                className={`h-2.5 w-2.5 rounded-full ${user.active ? 'bg-green-500 animate-pulse' : 'bg-gray-400'}`} 
                                                title={user.active ? 'User is online and connected' : 'User is offline'}
                                            ></span>
                                            <span className={`text-sm font-medium ${user.active ? 'text-green-600 dark:text-green-400' : 'text-gray-500 dark:text-gray-400'}`}>
                                                {user.active ? 'Online' : 'Offline'}
                                            </span>
                                        </div>
                                        <div 
                                            className={`text-xs pl-[18px] ${user.disabled ? 'text-red-600 dark:text-red-500' : 'text-gray-500 dark:text-gray-400'}`}
                                            title={user.disabled ? 'User is disabled in configuration' : 'User is enabled in configuration'}
                                        >
                                            {user.disabled ? 'Disabled' : 'Enabled'}
                                        </div>
                                    </div>
                                </td>
                                <td className={`px-6 py-4 whitespace-nowrap text-sm font-medium ${user.disabled ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'}`}>{user.name}</td>
                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{user.profile}</td>
                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                                    {user.comment ? `${customersMap[user.comment] || 'N/A'} (${user.comment})` : <span className="text-gray-400">-</span>}
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-2">
                                    {user.active && !user.disabled && <button onClick={() => handleReconnectUser(user.name)} disabled={actionInProgress === user.name || !isRouterOnline} className="text-yellow-600 hover:text-yellow-900 dark:text-yellow-500 dark:hover:text-yellow-400 disabled:text-gray-400 dark:disabled:text-gray-500">Reconnect</button>}
                                    <button onClick={() => handleToggleUserStatus(user)} disabled={actionInProgress === user.id || !isRouterOnline} className={`${user.disabled ? 'text-green-600 hover:text-green-900 dark:text-green-500 dark:hover:text-green-400' : 'text-red-600 hover:text-red-900 dark:text-red-500 dark:hover:text-red-400'} disabled:text-gray-400 dark:disabled:text-gray-500`}>
                                        {user.disabled ? 'Enable' : 'Disable'}
                                    </button>
                                    <button onClick={() => handleEditUser(user)} disabled={!isRouterOnline} className="text-blue-600 hover:text-blue-900 dark:text-blue-500 dark:hover:text-blue-400 disabled:text-gray-400 dark:disabled:text-gray-500">Edit</button>
                                    <button onClick={() => { setDeletingUser(user); setDeletingMode('single'); }} disabled={actionInProgress === user.id || !isRouterOnline} className="text-red-600 hover:text-red-900 dark:text-red-500 dark:hover:text-red-400 disabled:text-gray-400 dark:disabled:text-gray-500">Delete</button>
                                </td>
                            </tr>
                        )) : (
                             <tr>
                                <td colSpan={6} className="px-6 py-10 text-center text-gray-500 dark:text-gray-400">
                                    {isLoading ? 'Loading...' : (searchQuery ? 'No users match your search.' : 'No PPPoE users found in the local database. Try syncing with the router.')}
                                </td>
                            </tr>
                        )}
                        </tbody>
                    </table>
                </div>
                <div className="flex items-center justify-between p-4 border-t dark:border-gray-700">
                    <span className="text-sm text-gray-700 dark:text-gray-300">
                        Showing {Math.min((currentPage - 1) * ITEMS_PER_PAGE + 1, filteredUsers.length)}
                        {' to '}
                        {Math.min(currentPage * ITEMS_PER_PAGE, filteredUsers.length)}
                        {' of '}
                        {filteredUsers.length} results
                    </span>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                            disabled={currentPage === 1}
                            className="px-3 py-1.5 text-sm font-medium text-gray-600 bg-white border border-gray-300 rounded-md hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-gray-800 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                        >
                            Previous
                        </button>
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                            Page {currentPage} of {totalPages > 0 ? totalPages : 1}
                        </span>
                        <button
                            onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                            disabled={currentPage === totalPages || totalPages === 0}
                            className="px-3 py-1.5 text-sm font-medium text-gray-600 bg-white border border-gray-300 rounded-md hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-gray-800 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                        >
                            Next
                        </button>
                    </div>
                </div>
            </Card>
        </div>
    );
};

export default PppoeUsers;
