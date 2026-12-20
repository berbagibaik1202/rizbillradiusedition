import React, { useEffect, useRef, useState } from 'react';
import Card from '../../common/Card';
import { fetchWithAuth } from '~/components/api';

const API_URL = '/api/admin';
const DEFAULT_BACKUP_EXTENSION = '.riz';
const RESTORE_JOB_STORAGE_KEY = 'database_restore_job_id';

type RestoreJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

type RestoreJob = {
    id: string;
    status: RestoreJobStatus;
    processed_count: number;
    progress_percent: number;
    message: string | null;
    error_message: string | null;
    backup_path?: string | null;
    original_filename?: string | null;
    total_statements?: number;
    started_at?: string | null;
    finished_at?: string | null;
    created_at?: string | null;
    updated_at?: string | null;
};

type BackupJob = {
    id: string;
    status: 'running' | 'completed' | 'failed';
    fileName: string;
    bytesWritten: number;
    sizeBytes: number;
    engine?: string | null;
    downloadUrl?: string | null;
    message?: string | null;
    error?: string | null;
};

const formatFileSize = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const DatabaseSettings: React.FC = () => {
    const [isBackingUp, setIsBackingUp] = useState(false);
    const [backupJob, setBackupJob] = useState<BackupJob | null>(null);
    const [isRestoring, setIsRestoring] = useState(false);
    const [isCanceling, setIsCanceling] = useState(false);
    const [feedback, setFeedback] = useState<{ type: 'success' | 'error', message: string } | null>(null);
    const [restoreJob, setRestoreJob] = useState<RestoreJob | null>(null);
    const [retentionConfig, setRetentionConfig] = useState({
        autoCleanupEnabled: true,
        radpostauthDays: 30,
        radacctDays: 180,
        whatsappLogsDays: 90,
        paidInvoicesMonths: 0,
    });
    const [retentionStats, setRetentionStats] = useState<{
        invoices: { total: number; paid: number; unpaid: number; sizeMb: number };
        payments: { total: number; sizeMb: number };
        radacct: { total: number; active: number; finished: number; sizeMb: number };
        radpostauth: { total: number; sizeMb: number };
        whatsappLogs: { total: number; sizeMb: number };
    } | null>(null);
    const [archiveInvoiceMonths, setArchiveInvoiceMonths] = useState(24);
    const [retentionBusy, setRetentionBusy] = useState<string | null>(null);
    const [retentionFeedback, setRetentionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const reloadTimerRef = useRef<number | null>(null);
    const reloadScheduledRef = useRef(false);

    const normalizeRestoreJob = (job: any): RestoreJob => ({
        ...job,
        processed_count: Number(job?.processed_count || 0),
        progress_percent: Number(job?.progress_percent || 0),
        total_statements: Number(job?.total_statements || 0),
    });

    const rememberRestoreJobId = (jobId: string) => {
        window.localStorage.setItem(RESTORE_JOB_STORAGE_KEY, jobId);
    };

    const forgetRestoreJobId = () => {
        window.localStorage.removeItem(RESTORE_JOB_STORAGE_KEY);
    };

    const fetchRestoreJob = async (jobId?: string) => {
        const url = jobId
            ? `${API_URL}/database/restore/jobs/${encodeURIComponent(jobId)}`
            : `${API_URL}/database/restore/jobs/active`;

        const res = await fetchWithAuth(url);
        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
            throw new Error(data.message || 'Failed to fetch database restore job.');
        }

        return data.job ? normalizeRestoreJob(data.job) : null;
    };

    const loadActiveRestoreJob = async () => {
        try {
            const storedJobId = window.localStorage.getItem(RESTORE_JOB_STORAGE_KEY);
            if (storedJobId) {
                try {
                    const storedJob = await fetchRestoreJob(storedJobId);
                    if (storedJob) {
                        setRestoreJob(storedJob);
                        return;
                    }
                } catch {
                    forgetRestoreJobId();
                }
            }

            const job = await fetchRestoreJob();
            setRestoreJob(job);
            if (!job) {
                reloadScheduledRef.current = false;
                forgetRestoreJobId();
            } else {
                rememberRestoreJobId(job.id);
            }
        } catch (error: any) {
            setFeedback({ type: 'error', message: error.message });
        }
    };

    const loadRestoreJobById = async (jobId: string) => {
        const job = await fetchRestoreJob(jobId);
        setRestoreJob(job);
        return job;
    };

    const handleCancelRestore = async () => {
        if (!restoreJob || !['queued', 'running'].includes(restoreJob.status)) {
            return;
        }

        if (!window.confirm('Cancel the current database restore job? The job will be stopped and marked as canceled.')) {
            return;
        }

        setIsCanceling(true);
        setFeedback(null);

        try {
            const res = await fetchWithAuth(`${API_URL}/database/restore/jobs/${encodeURIComponent(restoreJob.id)}/cancel`, {
                method: 'POST',
            });
            const data = await res.json().catch(() => ({}));

            if (!res.ok) {
                throw new Error(data.message || 'Failed to cancel database restore job.');
            }

            if (data.job) {
                const normalizedJob = normalizeRestoreJob(data.job);
                setRestoreJob(normalizedJob);
                rememberRestoreJobId(normalizedJob.id);
            }

            setFeedback({
                type: 'success',
                message: data.message || 'Database restore job canceled.',
            });
        } catch (error: any) {
            setFeedback({ type: 'error', message: error.message });
        } finally {
            setIsCanceling(false);
        }
    };

    const loadRetentionStats = async () => {
        try {
            const res = await fetchWithAuth(`${API_URL}/database/retention-stats`);
            const data = await res.json();
            if (res.ok && data.success) {
                if (data.retention) setRetentionConfig(data.retention);
                if (data.stats) setRetentionStats(data.stats);
            }
        } catch {}
    };

    useEffect(() => {
        void loadActiveRestoreJob();
        void loadRetentionStats();
    }, []);

    const handleSaveRetention = async () => {
        setRetentionBusy('save');
        setRetentionFeedback(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/database/retention-settings`, {
                method: 'PUT',
                body: JSON.stringify(retentionConfig),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal menyimpan pengaturan retensi.');
            setRetentionFeedback({ type: 'success', message: data.message });
            await loadRetentionStats();
        } catch (err: any) {
            setRetentionFeedback({ type: 'error', message: err.message });
        } finally {
            setRetentionBusy(null);
        }
    };

    const handleRunLogCleanup = async () => {
        if (!window.confirm('Bersihkan log RADIUS (radpostauth, radacct selesai) dan log WhatsApp yang lebih lama dari batas hari di atas? Data pelanggan & invoice tidak akan tersentuh.')) {
            return;
        }
        setRetentionBusy('logs');
        setRetentionFeedback(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/database/retention-cleanup`, {
                method: 'POST',
                body: JSON.stringify({
                    radpostauthDays: retentionConfig.radpostauthDays,
                    radacctDays: retentionConfig.radacctDays,
                    whatsappLogsDays: retentionConfig.whatsappLogsDays,
                    paidInvoicesMonths: 0,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal menjalankan pembersihan log.');
            setRetentionFeedback({ type: 'success', message: data.message });
            await loadRetentionStats();
        } catch (err: any) {
            setRetentionFeedback({ type: 'error', message: err.message });
        } finally {
            setRetentionBusy(null);
        }
    };

    const handleExportPaidInvoices = async () => {
        setRetentionBusy('export-inv');
        setRetentionFeedback(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/database/export-paid-invoices?olderThanMonths=${archiveInvoiceMonths}`);
            if (!res.ok) throw new Error('Gagal mengexport arsip invoice Paid.');
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `archive-paid-invoices-older-${archiveInvoiceMonths}m.csv`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
        } catch (err: any) {
            setRetentionFeedback({ type: 'error', message: err.message });
        } finally {
            setRetentionBusy(null);
        }
    };

    const handlePrunePaidInvoices = async () => {
        if (!window.confirm(`HAPUS permanen semua invoice berstatus PAID yang jatuh temponya lebih lama dari ${archiveInvoiceMonths} bulan? Pastikan Anda sudah klik "Export CSV Arsip" terlebih dahulu. Invoice Unpaid/Overdue TIDAK akan dihapus.`)) {
            return;
        }
        setRetentionBusy('prune-inv');
        setRetentionFeedback(null);
        try {
            const res = await fetchWithAuth(`${API_URL}/database/retention-cleanup`, {
                method: 'POST',
                body: JSON.stringify({
                    radpostauthDays: 0,
                    radacctDays: 0,
                    whatsappLogsDays: 0,
                    paidInvoicesMonths: archiveInvoiceMonths,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal membersihkan invoice Paid lama.');
            setRetentionFeedback({ type: 'success', message: data.message });
            await loadRetentionStats();
        } catch (err: any) {
            setRetentionFeedback({ type: 'error', message: err.message });
        } finally {
            setRetentionBusy(null);
        }
    };

    useEffect(() => {
        if (!restoreJob || restoreJob.status !== 'completed' || restoreJob.progress_percent < 100 || reloadScheduledRef.current) {
            return;
        }

        reloadScheduledRef.current = true;
        forgetRestoreJobId();
        setFeedback({ type: 'success', message: 'Database restored successfully. Reloading page...' });
        reloadTimerRef.current = window.setTimeout(() => {
            window.location.reload();
        }, 1500);

        return () => {
            if (reloadTimerRef.current) {
                window.clearTimeout(reloadTimerRef.current);
            }
        };
    }, [restoreJob?.status, restoreJob?.progress_percent]);

    useEffect(() => {
        if (!restoreJob || restoreJob.status === 'completed' || restoreJob.status === 'failed' || restoreJob.status === 'canceled') {
            if (restoreJob) {
                forgetRestoreJobId();
            }
            return;
        }

        const interval = window.setInterval(() => {
            void loadRestoreJobById(restoreJob.id).catch((error: any) => {
                setFeedback({ type: 'error', message: error.message });
            });
        }, 3000);

        return () => {
            window.clearInterval(interval);
        };
    }, [restoreJob?.id, restoreJob?.status]);

    useEffect(() => {
        return () => {
            if (reloadTimerRef.current) {
                window.clearTimeout(reloadTimerRef.current);
            }
        };
    }, []);

    const triggerNativeDownload = (downloadUrl: string, fileName: string) => {
        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = fileName;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    const handleBackup = async () => {
        setIsBackingUp(true);
        setFeedback(null);
        setBackupJob(null);
        try {
            const normalizedExt = DEFAULT_BACKUP_EXTENSION;
            const startRes = await fetchWithAuth(`${API_URL}/database/backup/start`, {
                method: 'POST',
                body: JSON.stringify({ ext: normalizedExt }),
            });
            const startData = await startRes.json();
            const initialJob: BackupJob | null = startData?.job || null;
            if (!initialJob?.id) {
                throw new Error(startData?.message || 'Gagal memulai proses backup database.');
            }
            setBackupJob(initialJob);

            const maxWaitMs = 15 * 60 * 1000;
            const startedAt = Date.now();

            while (Date.now() - startedAt < maxWaitMs) {
                await new Promise((resolve) => window.setTimeout(resolve, 1200));
                const statusRes = await fetchWithAuth(`${API_URL}/database/backup/status/${encodeURIComponent(initialJob.id)}`, {
                    cache: 'no-store',
                });
                const statusData = await statusRes.json();
                const latestJob: BackupJob | null = statusData?.job || null;
                if (!latestJob) {
                    throw new Error('Status backup tidak ditemukan di server.');
                }
                setBackupJob(latestJob);

                if (latestJob.status === 'completed') {
                    if (!latestJob.downloadUrl) {
                        throw new Error('Link unduhan backup tidak tersedia.');
                    }
                    triggerNativeDownload(latestJob.downloadUrl, latestJob.fileName);
                    setFeedback({
                        type: 'success',
                        message: `Backup siap (${formatFileSize(latestJob.sizeBytes)})! Unduhan dimulai otomatis.`,
                    });
                    return;
                }

                if (latestJob.status === 'failed') {
                    throw new Error(latestJob.error || latestJob.message || 'Gagal membuat backup database.');
                }
            }

            throw new Error('Proses backup melebihi batas waktu tunggu. Silakan coba lagi.');
        } catch (error: any) {
            const rawMsg = String(error?.message || '');
            const friendlyMsg = rawMsg.toLowerCase().includes('failed to fetch')
                ? 'Koneksi ke server terputus saat menghubungi endpoint backup (Failed to fetch). Pastikan container backend aktif, lalu coba lagi.'
                : (rawMsg || 'Failed to create backup.');
            setFeedback({ type: 'error', message: friendlyMsg });
        } finally {
            setIsBackingUp(false);
        }
    };

    const handleRestoreClick = () => {
        if (restoreJob && (restoreJob.status === 'queued' || restoreJob.status === 'running')) {
            setFeedback({ type: 'error', message: 'Restore job is already running.' });
            return;
        }

        fileInputRef.current?.click();
    };

    const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        if (!window.confirm('Are you sure you want to restore the database from this file? This action is irreversible and will OVERWRITE ALL existing data.')) {
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
            return;
        }

        setIsRestoring(true);
        setFeedback(null);
        reloadScheduledRef.current = false;

        const formData = new FormData();
        formData.append('backup', file);

        try {
            const res = await fetchWithAuth(`${API_URL}/database/restore`, {
                method: 'POST',
                body: formData,
            });

            const data = await res.json().catch(() => ({}));
            if (!res.ok && res.status !== 202 && res.status !== 409) {
                throw new Error(data.message || 'Failed to restore database.');
            }

            if (data.job) {
                const normalizedJob = normalizeRestoreJob(data.job);
                setRestoreJob(normalizedJob);
                rememberRestoreJobId(normalizedJob.id);
            }

            setFeedback({
                type: res.status === 409 ? 'error' : 'success',
                message: data.message || 'Database restore job queued.',
            });
        } catch (error: any) {
            setFeedback({ type: 'error', message: error.message });
        } finally {
            setIsRestoring(false);
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
        }
    };

    const isRestoreJobActive = Boolean(restoreJob && (restoreJob.status === 'queued' || restoreJob.status === 'running'));
    const restoreProgress = restoreJob ? Math.max(0, Math.min(100, restoreJob.progress_percent || 0)) : 0;
    const restoreStatusClass = restoreJob?.status === 'failed'
        ? 'bg-red-500'
        : restoreJob?.status === 'completed'
            ? 'bg-green-500'
            : restoreJob?.status === 'canceled'
                ? 'bg-yellow-500'
                : 'bg-blue-500';
    const canCancelRestore = Boolean(restoreJob && (restoreJob.status === 'queued' || restoreJob.status === 'running'));

    return (
        <>
        <Card title="Database Management">
            <div className="space-y-6">
                {feedback && (
                    <div className={`p-3 rounded-md text-sm ${feedback.type === 'success' ? 'bg-green-100 dark:bg-green-900/50 text-green-800 dark:text-green-300' : 'bg-red-100 dark:bg-red-900/50 text-red-800 dark:text-red-300'}`}>
                        {feedback.message}
                    </div>
                )}

                <div className="border p-4 rounded-md dark:border-gray-700 space-y-3">
                    <h3 className="font-semibold text-lg text-gray-800 dark:text-gray-200">Backup</h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                        Download a full backup of the MySQL database. The export is always standard SQL and will be
                        saved with the default <code>.riz</code> extension for consistency.
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                        <button
                            onClick={handleBackup}
                            disabled={isBackingUp}
                            className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 font-semibold shadow-sm transition-colors flex items-center disabled:bg-blue-400"
                        >
                            {isBackingUp && <svg className="animate-spin -ml-1 mr-3 h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 0 1 4 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>}
                            {isBackingUp
                                ? `Membuat Backup${backupJob?.bytesWritten ? ` (${formatFileSize(backupJob.bytesWritten)})` : '...'}`
                                : 'Download Database Backup'}
                        </button>
                        {backupJob?.status === 'completed' && backupJob.downloadUrl && (
                            <a
                                href={backupJob.downloadUrl}
                                download={backupJob.fileName}
                                className="px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 font-semibold shadow-sm text-sm transition-colors"
                            >
                                Unduh File ({formatFileSize(backupJob.sizeBytes)})
                            </a>
                        )}
                    </div>
                </div>

                <div className="border border-red-400 dark:border-red-600 p-4 rounded-md space-y-3">
                    <h3 className="font-semibold text-lg text-red-700 dark:text-red-400">Restore</h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                        <strong className="font-bold">Warning:</strong> Restoring from an SQL file will completely overwrite and replace all current data in the database. This action is irreversible and cannot be undone. Proceed with extreme caution.
                    </p>
                    <div className="flex flex-wrap gap-3">
                        <button
                            onClick={handleRestoreClick}
                            disabled={isRestoring || isRestoreJobActive}
                            className="px-4 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 font-semibold shadow-sm transition-colors flex items-center disabled:bg-red-400"
                        >
                            {isRestoring && <svg className="animate-spin -ml-1 mr-3 h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 0 1 4 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>}
                            {isRestoring ? 'Uploading...' : isRestoreJobActive ? 'Restore Running...' : 'Restore from Backup'}
                        </button>
                        {canCancelRestore && (
                            <button
                                onClick={handleCancelRestore}
                                disabled={isCanceling}
                                className="px-4 py-2 bg-yellow-600 text-white rounded-md hover:bg-yellow-700 font-semibold shadow-sm transition-colors flex items-center disabled:bg-yellow-400"
                            >
                                {isCanceling && <svg className="animate-spin -ml-1 mr-3 h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 0 1 4 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>}
                                {isCanceling ? 'Canceling...' : 'Cancel Restore'}
                            </button>
                        )}
                    </div>
                    <input
                        type="file"
                        ref={fileInputRef}
                        onChange={handleFileChange}
                        className="hidden"
                    />

                    {restoreJob && (
                        <div className={`border rounded-md p-4 ${restoreJob.status === 'failed' ? 'border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/20' : restoreJob.status === 'canceled' ? 'border-yellow-200 bg-yellow-50 dark:border-yellow-900/50 dark:bg-yellow-950/20' : 'border-blue-200 bg-blue-50 dark:border-blue-900/50 dark:bg-blue-950/20'}`}>
                            <div className="flex items-start justify-between gap-4">
                                <div>
                                    <p className="font-semibold text-gray-800 dark:text-gray-100">
                                        Database Restore Job ({restoreJob.status})
                                    </p>
                                    <p className="text-sm mt-1 text-gray-700 dark:text-gray-300">
                                        {restoreJob.message || 'Restore job is being processed.'}
                                    </p>
                                    <div className="mt-3">
                                        <div className="flex items-center justify-between text-xs font-semibold mb-1 text-gray-700 dark:text-gray-300">
                                            <span>Progress</span>
                                            <span>{restoreProgress}%</span>
                                        </div>
                                        <div className="h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                                            <div
                                                className={`h-full rounded-full transition-all duration-500 ${restoreStatusClass}`}
                                                style={{ width: `${restoreProgress}%` }}
                                            />
                                        </div>
                                    </div>
                                </div>
                                <div className="text-right text-xs text-gray-600 dark:text-gray-400">
                                    <p className="font-mono break-all">{restoreJob.id}</p>
                                    <p className="mt-1">Processed: {restoreJob.processed_count}</p>
                                    {restoreJob.total_statements ? (
                                        <p className="mt-1">Statements: {restoreJob.total_statements}</p>
                                    ) : null}
                                </div>
                            </div>
                            {restoreJob.error_message && (
                                <p className="mt-3 text-sm text-red-700 dark:text-red-300">
                                    {restoreJob.error_message}
                                </p>
                            )}
                            {restoreJob.status === 'canceled' && !restoreJob.error_message && (
                                <p className="mt-3 text-sm text-yellow-700 dark:text-yellow-300">
                                    Restore job was canceled.
                                </p>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </Card>

        <Card title="Manajemen & Pembersihan Data Lama (Data Retention)" className="mt-6">
            <div className="space-y-6">
                {retentionFeedback && (
                    <div className={`p-3 rounded-md text-sm ${
                        retentionFeedback.type === 'success'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800'
                            : 'bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800'
                    }`}>
                        {retentionFeedback.message}
                    </div>
                )}

                {/* Table Statistics */}
                {retentionStats && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50">
                            <p className="text-[11px] font-semibold uppercase text-slate-500">Invoices</p>
                            <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{retentionStats.invoices.total.toLocaleString('id-ID')}</p>
                            <p className="text-[11px] text-slate-500">Paid: {retentionStats.invoices.paid} • Unpaid: {retentionStats.invoices.unpaid} • {retentionStats.invoices.sizeMb} MB</p>
                        </div>
                        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50">
                            <p className="text-[11px] font-semibold uppercase text-slate-500">Payments</p>
                            <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{retentionStats.payments.total.toLocaleString('id-ID')}</p>
                            <p className="text-[11px] text-slate-500">Ukuran: {retentionStats.payments.sizeMb} MB</p>
                        </div>
                        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50">
                            <p className="text-[11px] font-semibold uppercase text-slate-500">RADIUS radacct</p>
                            <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{retentionStats.radacct.total.toLocaleString('id-ID')}</p>
                            <p className="text-[11px] text-slate-500">Aktif: {retentionStats.radacct.active} • Selesai: {retentionStats.radacct.finished} • {retentionStats.radacct.sizeMb} MB</p>
                        </div>
                        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50">
                            <p className="text-[11px] font-semibold uppercase text-slate-500">RADIUS Auth Log</p>
                            <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{retentionStats.radpostauth.total.toLocaleString('id-ID')}</p>
                            <p className="text-[11px] text-slate-500">radpostauth • {retentionStats.radpostauth.sizeMb} MB</p>
                        </div>
                        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50">
                            <p className="text-[11px] font-semibold uppercase text-slate-500">WhatsApp Logs</p>
                            <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{retentionStats.whatsappLogs.total.toLocaleString('id-ID')}</p>
                            <p className="text-[11px] text-slate-500">Ukuran: {retentionStats.whatsappLogs.sizeMb} MB</p>
                        </div>
                    </div>
                )}

                {/* Auto-Cleanup Policy */}
                <div className="pt-4 border-t dark:border-gray-700 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">Aturan Pembersihan Otomatis Harian (Log RADIUS &amp; WA)</h4>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                Isi <code>0</code> untuk menonaktifkan pemangkasan pada tabel tertentu. Sesi PPPoE/Hotspot aktif dan invoice Unpaid tidak pernah dihapus.
                            </p>
                        </div>
                        <label className="inline-flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={retentionConfig.autoCleanupEnabled}
                                onChange={(e) => setRetentionConfig((prev) => ({ ...prev, autoCleanupEnabled: e.target.checked }))}
                                className="h-4 w-4 text-indigo-600 rounded"
                            />
                            Auto-Cleanup Harian Aktif
                        </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">Simpan Log Auth RADIUS (`radpostauth`) — Hari</label>
                            <input
                                type="number"
                                min={0}
                                value={retentionConfig.radpostauthDays}
                                onChange={(e) => setRetentionConfig((prev) => ({ ...prev, radpostauthDays: Math.max(0, Number(e.target.value) || 0) }))}
                                className="mt-1 w-full px-3 py-2 text-sm border rounded-md bg-white dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">Simpan Riwayat Sesi (`radacct` selesai) — Hari</label>
                            <input
                                type="number"
                                min={0}
                                value={retentionConfig.radacctDays}
                                onChange={(e) => setRetentionConfig((prev) => ({ ...prev, radacctDays: Math.max(0, Number(e.target.value) || 0) }))}
                                className="mt-1 w-full px-3 py-2 text-sm border rounded-md bg-white dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">Simpan Log WhatsApp (`whatsapp_logs`) — Hari</label>
                            <input
                                type="number"
                                min={0}
                                value={retentionConfig.whatsappLogsDays}
                                onChange={(e) => setRetentionConfig((prev) => ({ ...prev, whatsappLogsDays: Math.max(0, Number(e.target.value) || 0) }))}
                                className="mt-1 w-full px-3 py-2 text-sm border rounded-md bg-white dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                            />
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={handleSaveRetention}
                            disabled={!!retentionBusy}
                            className="px-4 py-2 text-sm font-semibold rounded-md bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                        >
                            {retentionBusy === 'save' ? 'Menyimpan...' : 'Simpan Aturan Retention'}
                        </button>
                        <button
                            type="button"
                            onClick={handleRunLogCleanup}
                            disabled={!!retentionBusy}
                            className="px-4 py-2 text-sm font-semibold rounded-md bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-50"
                        >
                            {retentionBusy === 'logs' ? 'Membersihkan...' : 'Bersihkan Log Lama Sekarang'}
                        </button>
                    </div>
                </div>

                {/* Paid Invoices Archive & Prune */}
                <div className="pt-4 border-t dark:border-gray-700 space-y-3">
                    <div>
                        <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">Arsip &amp; Pembersihan Invoice Lunas (Paid) Lama</h4>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            Export dulu ke CSV sebagai arsip pembukuan sebelum menghapus invoice <strong>Paid</strong> yang sudah sangat lama. Invoice <strong>Unpaid / Overdue</strong> tidak pernah terhapus.
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2 text-sm">
                            <span className="text-gray-600 dark:text-gray-300">Lebih lama dari:</span>
                            <select
                                value={archiveInvoiceMonths}
                                onChange={(e) => setArchiveInvoiceMonths(Number(e.target.value))}
                                className="px-3 py-1.5 border rounded-md bg-white dark:bg-gray-800 dark:border-gray-600 dark:text-white text-sm"
                            >
                                <option value={6}>6 Bulan</option>
                                <option value={12}>12 Bulan (1 Tahun)</option>
                                <option value={24}>24 Bulan (2 Tahun)</option>
                                <option value={36}>36 Bulan (3 Tahun)</option>
                            </select>
                        </div>
                        <button
                            type="button"
                            onClick={handleExportPaidInvoices}
                            disabled={!!retentionBusy}
                            className="px-3.5 py-2 text-xs font-semibold rounded-md bg-teal-600 hover:bg-teal-700 text-white disabled:opacity-50"
                        >
                            {retentionBusy === 'export-inv' ? 'Mengexport...' : 'Export CSV Arsip Invoice Paid'}
                        </button>
                        <button
                            type="button"
                            onClick={handlePrunePaidInvoices}
                            disabled={!!retentionBusy}
                            className="px-3.5 py-2 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
                        >
                            {retentionBusy === 'prune-inv' ? 'Menghapus...' : `Hapus Invoice Paid > ${archiveInvoiceMonths} Bulan`}
                        </button>
                    </div>
                </div>
            </div>
        </Card>
    </>
    );
};

export default DatabaseSettings;
