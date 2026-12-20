import React, { useState } from 'react';
import { PppoeProfile } from '../../types';
import { fetchWithAuth } from '~/components/api';

interface PppoeImportRadiusModalProps {
    isOpen: boolean;
    onClose: () => void;
    profiles: PppoeProfile[];
    onImported: () => Promise<void> | void;
}

interface PreviewItem {
    name: string;
    password: string;
    profile: string;
    comment: string;
    remoteAddress: string;
    disabled: boolean;
}

const PppoeImportRadiusModal: React.FC<PppoeImportRadiusModalProps> = ({
    isOpen,
    onClose,
    profiles,
    onImported,
}) => {
    const [content, setContent] = useState('');
    const [fileName, setFileName] = useState('');
    const [defaultProfile, setDefaultProfile] = useState('');
    const [skipExisting, setSkipExisting] = useState(false);
    const [autoCreateProfiles, setAutoCreateProfiles] = useState(true);

    const [isLoading, setIsLoading] = useState(false);
    const [previewData, setPreviewData] = useState<{
        total: number;
        profiles: string[];
        withoutPassword: number;
        preview: PreviewItem[];
    } | null>(null);
    const [resultMessage, setResultMessage] = useState<{ type: 'success' | 'error'; text: string; errors?: string[] } | null>(null);

    if (!isOpen) return null;

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setFileName(file.name);
        setPreviewData(null);
        setResultMessage(null);
        const reader = new FileReader();
        reader.onload = () => {
            setContent(String(reader.result || ''));
        };
        reader.readAsText(file);
    };

    const handlePreview = async () => {
        if (!content.trim()) {
            setResultMessage({ type: 'error', text: 'Upload file backup atau paste isi export MikroTik terlebih dahulu.' });
            return;
        }
        setIsLoading(true);
        setResultMessage(null);
        try {
            const res = await fetchWithAuth('/api/pppoe/users/import-preview', {
                method: 'POST',
                body: JSON.stringify({ content, format: 'auto' }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal membaca data backup.');
            setPreviewData({
                total: Number(data.total || 0),
                profiles: Array.isArray(data.profiles) ? data.profiles : [],
                withoutPassword: Number(data.withoutPassword || 0),
                preview: Array.isArray(data.preview) ? data.preview : [],
            });
            if (Number(data.total || 0) === 0) {
                setResultMessage({
                    type: 'error',
                    text: 'Tidak ada user PPPoE yang terdeteksi. Pastikan format .rsc (/ppp secret export show-sensitive), CSV, atau JSON valid.',
                });
            }
        } catch (err: any) {
            setResultMessage({ type: 'error', text: err.message });
        } finally {
            setIsLoading(false);
        }
    };

    const handleImport = async () => {
        if (!content.trim()) {
            setResultMessage({ type: 'error', text: 'Data backup masih kosong.' });
            return;
        }
        setIsLoading(true);
        setResultMessage(null);
        try {
            const res = await fetchWithAuth('/api/pppoe/users/import-radius', {
                method: 'POST',
                body: JSON.stringify({
                    content,
                    format: 'auto',
                    defaultProfile,
                    skipExisting,
                    autoCreateProfiles,
                }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Gagal mengimport PPPoE user ke RADIUS.');
            setResultMessage({
                type: 'success',
                text: data.message,
                errors: Array.isArray(data.errors) ? data.errors : [],
            });
            await onImported();
        } catch (err: any) {
            setResultMessage({ type: 'error', text: err.message });
        } finally {
            setIsLoading(false);
        }
    };

    const handleResetAndClose = () => {
        setContent('');
        setFileName('');
        setPreviewData(null);
        setResultMessage(null);
        onClose();
    };

    return (
        <div className="fixed z-30 inset-0 overflow-y-auto">
            <div className="flex items-center justify-center min-h-screen p-4">
                <div className="fixed inset-0 bg-gray-600/75 dark:bg-black/80" onClick={handleResetAndClose}></div>
                <div className="relative bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 z-40 w-full max-w-3xl space-y-4">
                    <div className="flex items-center justify-between border-b dark:border-gray-700 pb-3">
                        <div>
                            <h3 className="text-lg font-bold text-gray-800 dark:text-gray-100">
                                Import Backup PPPoE User MikroTik ke RADIUS
                            </h3>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                Mendukung file export MikroTik <code className="font-mono">.rsc</code>, <code className="font-mono">.csv</code>, maupun <code className="font-mono">.json</code>.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={handleResetAndClose}
                            className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 text-xl font-bold px-2"
                        >
                            &times;
                        </button>
                    </div>

                    <div className="p-3 rounded-md bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-100 space-y-1">
                        <div className="font-semibold">Cara export dari MikroTik (agar password ikut terbawa):</div>
                        <div>
                            <strong>RouterOS v7:</strong> <code className="font-mono bg-white/70 dark:bg-gray-900 px-1.5 py-0.5 rounded">/ppp secret export show-sensitive file=pppoe-backup</code>
                        </div>
                        <div>
                            <strong>RouterOS v6:</strong> <code className="font-mono bg-white/70 dark:bg-gray-900 px-1.5 py-0.5 rounded">/ppp secret export file=pppoe-backup</code>
                        </div>
                        <div>
                            Atau format CSV: <code className="font-mono bg-white/70 dark:bg-gray-900 px-1.5 py-0.5 rounded">name,password,profile,comment,remote-address,disabled</code>
                        </div>
                    </div>

                    <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <label className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-xs font-semibold cursor-pointer">
                                Pilih File (.rsc / .csv / .json / .txt)
                                <input
                                    type="file"
                                    accept=".rsc,.csv,.txt,.json"
                                    onChange={handleFileUpload}
                                    className="hidden"
                                />
                            </label>
                            {fileName && (
                                <span className="text-xs font-mono text-gray-600 dark:text-gray-300">
                                    File: {fileName}
                                </span>
                            )}
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                                Atau paste langsung isi backup di sini:
                            </label>
                            <textarea
                                rows={6}
                                value={content}
                                onChange={(e) => {
                                    setContent(e.target.value);
                                    setPreviewData(null);
                                }}
                                placeholder={'/ppp secret\nadd name=budi password=12345 profile=10Mbps service=pppoe comment="310890001"'}
                                className="w-full p-2.5 text-xs font-mono border rounded-md bg-gray-50 dark:bg-gray-900 dark:border-gray-600 dark:text-gray-100"
                            />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                            <div>
                                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                                    Default Profile (fallback)
                                </label>
                                <select
                                    value={defaultProfile}
                                    onChange={(e) => setDefaultProfile(e.target.value)}
                                    className="mt-1 w-full px-2.5 py-1.5 text-xs border rounded-md bg-white dark:bg-gray-700 dark:border-gray-600"
                                >
                                    <option value="">-- Gunakan profile dari backup --</option>
                                    {profiles.map((p) => (
                                        <option key={p.id} value={p.name}>
                                            {p.name}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <label className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 pt-4">
                                <input
                                    type="checkbox"
                                    checked={skipExisting}
                                    onChange={(e) => setSkipExisting(e.target.checked)}
                                    className="rounded"
                                />
                                Lewati jika username sudah ada
                            </label>
                            <label className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 pt-4">
                                <input
                                    type="checkbox"
                                    checked={autoCreateProfiles}
                                    onChange={(e) => setAutoCreateProfiles(e.target.checked)}
                                    className="rounded"
                                />
                                Auto-buat profile di RADIUS
                            </label>
                        </div>
                    </div>

                    {resultMessage && (
                        <div
                            className={`p-3 rounded-md text-xs border ${
                                resultMessage.type === 'success'
                                    ? 'bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200'
                                    : 'bg-red-50 dark:bg-red-900/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                            }`}
                        >
                            <div className="font-semibold">{resultMessage.text}</div>
                            {resultMessage.errors && resultMessage.errors.length > 0 && (
                                <ul className="mt-1 list-disc pl-4 space-y-0.5">
                                    {resultMessage.errors.map((e, i) => (
                                        <li key={i}>{e}</li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}

                    {previewData && previewData.total > 0 && (
                        <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-3 text-xs">
                                <span className="px-2.5 py-1 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-200 font-semibold">
                                    Terdeteksi: {previewData.total} user PPPoE
                                </span>
                                <span className="px-2.5 py-1 rounded bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">
                                    Profile: {previewData.profiles.length > 0 ? previewData.profiles.join(', ') : '-'}
                                </span>
                                {previewData.withoutPassword > 0 && (
                                    <span className="px-2.5 py-1 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200">
                                        {previewData.withoutPassword} user tanpa password (pastikan pakai show-sensitive)
                                    </span>
                                )}
                            </div>
                            <div className="max-h-48 overflow-y-auto border dark:border-gray-700 rounded-md">
                                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                                    <thead className="bg-gray-50 dark:bg-gray-900/50">
                                        <tr>
                                            <th className="px-2.5 py-1.5 text-left">Username</th>
                                            <th className="px-2.5 py-1.5 text-left">Password</th>
                                            <th className="px-2.5 py-1.5 text-left">Profile</th>
                                            <th className="px-2.5 py-1.5 text-left">IP Statis</th>
                                            <th className="px-2.5 py-1.5 text-left">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-200 dark:divide-gray-700 font-mono">
                                        {previewData.preview.map((u) => (
                                            <tr key={u.name}>
                                                <td className="px-2.5 py-1">{u.name}</td>
                                                <td className="px-2.5 py-1">{u.password ? '••••••' : '(kosong)'}</td>
                                                <td className="px-2.5 py-1">{u.profile || defaultProfile || '-'}</td>
                                                <td className="px-2.5 py-1">{u.remoteAddress || '-'}</td>
                                                <td className="px-2.5 py-1">{u.disabled ? 'Disabled' : 'Aktif'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    <div className="flex justify-end gap-2 pt-3 border-t dark:border-gray-700">
                        <button
                            type="button"
                            onClick={handleResetAndClose}
                            className="px-4 py-2 bg-gray-200 dark:bg-gray-600 dark:text-gray-200 rounded-md text-sm font-medium hover:bg-gray-300 dark:hover:bg-gray-500"
                        >
                            Tutup
                        </button>
                        <button
                            type="button"
                            onClick={handlePreview}
                            disabled={isLoading || !content.trim()}
                            className="px-4 py-2 bg-slate-700 hover:bg-slate-800 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                        >
                            {isLoading ? 'Memproses...' : 'Preview Data'}
                        </button>
                        <button
                            type="button"
                            onClick={handleImport}
                            disabled={isLoading || !content.trim()}
                            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-sm font-semibold disabled:opacity-50"
                        >
                            {isLoading ? 'Mengimport...' : 'Import ke RADIUS'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PppoeImportRadiusModal;
