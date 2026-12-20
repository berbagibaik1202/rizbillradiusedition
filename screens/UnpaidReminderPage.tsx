import React, { useEffect, useState } from 'react';

interface UnpaidReminderData {
    appName: string;
    appLogoUrl: string;
    title: string;
    message: string;
    detectedIp?: string;
    detectedBy?: 'ip' | 'query' | null;
    matched: boolean;
    customer: {
        id: string;
        name: string;
        packageName: string;
    } | null;
    invoice: {
        id: string;
        amount: number;
        dueDate: string;
        status: string;
        daysUntilDue: number | null;
        paymentHashUrl: string;
    } | null;
}

const formatRupiah = (amount: number) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(amount || 0);

const formatDateId = (value?: string | null) => {
    if (!value) return '-';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
};

const UnpaidReminderPage: React.FC = () => {
    const [data, setData] = useState<UnpaidReminderData | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [query, setQuery] = useState('');
    const [isSearching, setIsSearching] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchReminder = async (lookupQuery = '') => {
        setError(null);
        if (lookupQuery) setIsSearching(true);
        else setIsLoading(true);
        try {
            const qs = lookupQuery ? `?query=${encodeURIComponent(lookupQuery)}` : '';
            const res = await fetch(`/api/public/unpaid-reminder${qs}`);
            const json = await res.json();
            if (!res.ok) throw new Error(json.message || 'Gagal memuat info tagihan.');
            setData(json);
            if (lookupQuery && !json.matched) {
                setError('Data pelanggan tidak ditemukan. Periksa kembali No. HP, ID Pelanggan, atau Username PPPoE Anda.');
            }
        } catch (err: any) {
            setError(err.message || 'Terjadi kesalahan koneksi.');
        } finally {
            setIsLoading(false);
            setIsSearching(false);
        }
    };

    useEffect(() => {
        void fetchReminder('');
    }, []);

    const handleSearch = (e: React.FormEvent) => {
        e.preventDefault();
        if (!query.trim()) return;
        void fetchReminder(query.trim());
    };

    const dueBadge = () => {
        const days = data?.invoice?.daysUntilDue;
        if (days === null || days === undefined) return null;
        if (days < 0) {
            return (
                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300">
                    Lewat jatuh tempo ({Math.abs(days)} hari)
                </span>
            );
        }
        if (days === 0) {
            return (
                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                    Jatuh tempo HARI INI
                </span>
            );
        }
        return (
            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                Jatuh tempo {days} hari lagi
            </span>
        );
    };

    return (
        <div className="min-h-screen w-full bg-slate-50 dark:bg-[#0B1120] flex items-center justify-center p-4">
            <div className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden">
                <div className="bg-gradient-to-r from-amber-500 to-orange-500 px-6 py-5 text-white">
                    <div className="flex items-center gap-3">
                        {data?.appLogoUrl && (
                            <img
                                src={data.appLogoUrl}
                                alt={data.appName}
                                className="h-10 w-10 rounded-lg bg-white/95 p-1 object-contain"
                            />
                        )}
                        <div>
                            <p className="text-xs uppercase tracking-wider text-amber-100 font-semibold">
                                {data?.appName || 'Layanan Internet'}
                            </p>
                            <h1 className="text-lg font-bold leading-snug">
                                {data?.title || 'Pengingat Jatuh Tempo Tagihan'}
                            </h1>
                        </div>
                    </div>
                </div>

                <div className="p-6 space-y-5">
                    {isLoading ? (
                        <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                            Memeriksa informasi tagihan Anda...
                        </div>
                    ) : (
                        <>
                            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                {data?.message || 'Tagihan internet Anda akan segera jatuh tempo. Silakan lakukan pembayaran agar layanan tetap aktif tanpa gangguan.'}
                            </p>

                            {data?.matched && data.customer ? (
                                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
                                    <div className="flex items-start justify-between gap-2 flex-wrap">
                                        <div>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">Pelanggan</p>
                                            <p className="text-base font-semibold text-slate-900 dark:text-white">{data.customer.name}</p>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                                ID: {data.customer.id} • Paket: {data.customer.packageName}
                                            </p>
                                        </div>
                                        {dueBadge()}
                                    </div>

                                    {data.invoice ? (
                                        <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-3">
                                            <div className="flex items-center justify-between text-sm">
                                                <span className="text-slate-500 dark:text-slate-400">Nomor Invoice</span>
                                                <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{data.invoice.id}</span>
                                            </div>
                                            <div className="flex items-center justify-between text-sm">
                                                <span className="text-slate-500 dark:text-slate-400">Jatuh Tempo</span>
                                                <span className="font-medium text-slate-800 dark:text-slate-200">{formatDateId(data.invoice.dueDate)}</span>
                                            </div>
                                            <div className="flex items-center justify-between">
                                                <span className="text-sm text-slate-500 dark:text-slate-400">Total Tagihan</span>
                                                <span className="text-xl font-bold text-indigo-600 dark:text-indigo-400">
                                                    {formatRupiah(data.invoice.amount)}
                                                </span>
                                            </div>

                                            <a
                                                href={data.invoice.paymentHashUrl}
                                                className="mt-2 block w-full text-center px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-sm transition-colors"
                                            >
                                                Bayar Tagihan Sekarang →
                                            </a>
                                        </div>
                                    ) : (
                                        <div className="pt-3 border-t border-slate-200 dark:border-slate-700 text-sm text-emerald-700 dark:text-emerald-300 font-medium">
                                            Tidak ada tagihan yang belum dibayar. Terima kasih!
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <form onSubmit={handleSearch} className="space-y-3">
                                    <label htmlFor="reminder-lookup" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                        Cek Tagihan &amp; Dapatkan Link Pembayaran
                                    </label>
                                    <div className="flex gap-2">
                                        <input
                                            id="reminder-lookup"
                                            type="text"
                                            value={query}
                                            onChange={(e) => setQuery(e.target.value)}
                                            placeholder="Masukkan No. HP, ID Pelanggan, atau Username..."
                                            className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                                            required
                                        />
                                        <button
                                            type="submit"
                                            disabled={isSearching}
                                            className="px-4 py-2 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                                        >
                                            {isSearching ? 'Mencari...' : 'Cek'}
                                        </button>
                                    </div>
                                </form>
                            )}

                            {error && (
                                <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg px-3 py-2">
                                    {error}
                                </div>
                            )}

                            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                                <span>Koneksi internet Anda tetap aktif selama masa pengingat.</span>
                                <button
                                    type="button"
                                    onClick={() => window.location.assign('https://www.google.com')}
                                    className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap ml-2"
                                >
                                    Lanjutkan Browsing
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default UnpaidReminderPage;
