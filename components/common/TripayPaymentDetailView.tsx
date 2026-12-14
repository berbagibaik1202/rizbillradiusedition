import React, { useEffect, useMemo, useState } from 'react';
import { TripayPaymentDetails, formatRupiah } from '~/types';

interface TripayPaymentDetailViewProps {
    payment: TripayPaymentDetails;
    channelIconUrl?: string;
    subtitle?: string;
    isCheckingStatus?: boolean;
    onCheckStatus?: () => Promise<void> | void;
    onChangeMethod?: () => void;
    onClose?: () => void;
    autoPollIntervalMs?: number;
}

const formatCountdown = (secondsLeft: number): string => {
    if (secondsLeft <= 0) return '00:00:00';
    const hrs = Math.floor(secondsLeft / 3600);
    const mins = Math.floor((secondsLeft % 3600) / 60);
    const secs = secondsLeft % 60;
    return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
};

const formatExpiredDateTime = (unixSeconds: number): string => {
    if (!unixSeconds) return '-';
    try {
        return new Date(unixSeconds * 1000).toLocaleString('id-ID', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return '-';
    }
};

/**
 * Safely renders Tripay instruction step text while preserving simple <b>/<strong> emphasis
 * without using dangerouslySetInnerHTML.
 */
const renderFormattedStep = (rawStep: string): React.ReactNode => {
    const cleaned = String(rawStep || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?(?!b\b|strong\b)[a-z][^>]*>/gi, '');

    const parts = cleaned.split(/(<(?:b|strong)>.*?<\/(?:b|strong)>)/gi);
    return parts.map((part, idx) => {
        const match = part.match(/^<(?:b|strong)>(.*?)<\/(?:b|strong)>$/i);
        if (match) {
            return (
                <strong key={idx} className="font-semibold text-gray-900 dark:text-gray-100">
                    {match[1]}
                </strong>
            );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
};

const TripayPaymentDetailView: React.FC<TripayPaymentDetailViewProps> = ({
    payment,
    channelIconUrl,
    subtitle,
    isCheckingStatus = false,
    onCheckStatus,
    onChangeMethod,
    onClose,
    autoPollIntervalMs = 10000,
}) => {
    const [copiedField, setCopiedField] = useState<'code' | 'amount' | 'ref' | null>(null);
    const [openInstructionIdx, setOpenInstructionIdx] = useState<number>(0);
    const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

    const normalizedStatus = String(payment.status || 'UNPAID').toUpperCase();
    const isPaid = normalizedStatus === 'PAID';
    const secondsLeft = payment.expiredTime ? Math.max(0, payment.expiredTime - nowSec) : 0;
    const isExpired =
        normalizedStatus === 'EXPIRED' ||
        normalizedStatus === 'FAILED' ||
        (normalizedStatus === 'UNPAID' && payment.expiredTime > 0 && secondsLeft <= 0);

    useEffect(() => {
        if (isPaid || isExpired || !payment.expiredTime) return;
        const timer = window.setInterval(() => {
            setNowSec(Math.floor(Date.now() / 1000));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [isPaid, isExpired, payment.expiredTime]);

    useEffect(() => {
        if (!onCheckStatus || isPaid || isExpired || autoPollIntervalMs <= 0) return;
        const pollTimer = window.setInterval(() => {
            onCheckStatus();
        }, autoPollIntervalMs);
        return () => window.clearInterval(pollTimer);
    }, [onCheckStatus, isPaid, isExpired, autoPollIntervalMs]);

    const copyToClipboard = async (value: string, field: 'code' | 'amount' | 'ref') => {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(value);
            } else {
                const textarea = document.createElement('textarea');
                textarea.value = value;
                textarea.style.position = 'fixed';
                textarea.style.opacity = '0';
                document.body.appendChild(textarea);
                textarea.select();
                document.execCommand('copy');
                document.body.removeChild(textarea);
            }
            setCopiedField(field);
            window.setTimeout(() => {
                setCopiedField((prev) => (prev === field ? null : prev));
            }, 2000);
        } catch {
            // Ignore clipboard errors on restricted contexts
        }
    };

    const baseAmount = useMemo(() => {
        const fee = Number(payment.feeCustomer || 0);
        return fee > 0 ? Math.max(0, Number(payment.amount || 0) - fee) : Number(payment.amount || 0);
    }, [payment.amount, payment.feeCustomer]);

    const isQrMethod = Boolean(payment.qrUrl);
    const hasPayCode = Boolean(payment.payCode);
    const hasDirectAppLink = Boolean(payment.payUrl) && !isQrMethod && !hasPayCode;

    if (isPaid) {
        return (
            <div className="text-center py-6 space-y-4">
                <div className="mx-auto w-16 h-16 rounded-full bg-green-100 dark:bg-green-900/40 flex items-center justify-center text-green-600 dark:text-green-400">
                    <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                </div>
                <div>
                    <h3 className="text-xl font-bold text-green-600 dark:text-green-400">Pembayaran Berhasil!</h3>
                    <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
                        Transaksi <strong>{payment.merchantRef || payment.reference}</strong> sebesar{' '}
                        <strong>{formatRupiah(payment.amount)}</strong> telah lunas.
                    </p>
                </div>
                {onClose && (
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-5 py-2.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-semibold transition-colors"
                    >
                        Selesai
                    </button>
                )}
            </div>
        );
    }

    return (
        <div className="space-y-4 text-left">
            {/* Header Metode & Status */}
            <div className="flex items-start justify-between gap-3 border-b border-gray-200 dark:border-gray-700 pb-3">
                <div className="flex items-center gap-3 min-w-0">
                    {channelIconUrl && (
                        <div className="bg-white rounded-md p-1.5 border border-gray-200 shrink-0">
                            <img src={channelIconUrl} alt={payment.paymentName} className="h-6 w-auto object-contain" />
                        </div>
                    )}
                    <div className="min-w-0">
                        <p className="text-xs uppercase tracking-wider text-gray-500 dark:text-gray-400 font-semibold">
                            {subtitle || 'Detail Pembayaran'}
                        </p>
                        <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">
                            {payment.paymentName}
                        </h3>
                    </div>
                </div>
                <span
                    className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${
                        isExpired
                            ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                    }`}
                >
                    {isExpired ? 'Kedaluwarsa' : 'Menunggu Pembayaran'}
                </span>
            </div>

            {/* Countdown Batas Waktu */}
            {payment.expiredTime > 0 && (
                <div
                    className={`rounded-lg px-3.5 py-2.5 flex items-center justify-between text-xs sm:text-sm ${
                        isExpired
                            ? 'bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                            : 'bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
                    }`}
                >
                    <div>
                        <p className="font-semibold">{isExpired ? 'Batas waktu pembayaran telah habis' : 'Selesaikan pembayaran sebelum'}</p>
                        <p className="text-xs opacity-80">{formatExpiredDateTime(payment.expiredTime)}</p>
                    </div>
                    {!isExpired && (
                        <span className="font-mono font-bold text-base bg-white/80 dark:bg-gray-900/70 px-2.5 py-1 rounded-md border border-blue-200 dark:border-blue-700">
                            {formatCountdown(secondsLeft)}
                        </span>
                    )}
                </div>
            )}

            {/* Total Pembayaran */}
            <div className="rounded-xl bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-700 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <div>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Total yang Harus Dibayar</p>
                        <p className="text-2xl font-extrabold text-blue-600 dark:text-blue-400">
                            {formatRupiah(payment.amount)}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => copyToClipboard(String(payment.amount), 'amount')}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 bg-white dark:bg-gray-800 hover:bg-blue-50 dark:hover:bg-blue-900/40 transition-colors shrink-0"
                    >
                        {copiedField === 'amount' ? 'Tersalin!' : 'Salin Nominal'}
                    </button>
                </div>

                {payment.feeCustomer > 0 && (
                    <div className="pt-2 border-t border-gray-200 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-400 space-y-1">
                        <div className="flex justify-between">
                            <span>Nominal Tagihan</span>
                            <span>{formatRupiah(baseAmount)}</span>
                        </div>
                        <div className="flex justify-between">
                            <span>Biaya Layanan</span>
                            <span>{formatRupiah(payment.feeCustomer)}</span>
                        </div>
                    </div>
                )}

                {payment.reference && (
                    <div className="pt-2 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                        <span>No. Referensi: <strong className="font-mono text-gray-700 dark:text-gray-200">{payment.reference}</strong></span>
                        <button
                            type="button"
                            onClick={() => copyToClipboard(payment.reference || '', 'ref')}
                            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                        >
                            {copiedField === 'ref' ? 'Tersalin!' : 'Salin'}
                        </button>
                    </div>
                )}
            </div>

            {/* Area QRIS / QR Code */}
            {!isExpired && isQrMethod && payment.qrUrl && (
                <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 text-center space-y-3">
                    <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                        Scan QR Code di bawah ini menggunakan aplikasi e-wallet / m-Banking Anda
                    </p>
                    <div className="inline-block bg-white p-3 rounded-xl border border-gray-200 shadow-sm">
                        <img
                            src={payment.qrUrl}
                            alt={`QR Code ${payment.paymentName}`}
                            className="w-52 h-52 object-contain mx-auto"
                        />
                    </div>
                    <div>
                        <a
                            href={payment.qrUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download={`QR-${payment.merchantRef || payment.reference || 'payment'}.png`}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                        >
                            Unduh / Buka Gambar QR
                        </a>
                    </div>
                </div>
            )}

            {/* Area Kode Bayar / Nomor Virtual Account */}
            {!isExpired && hasPayCode && payment.payCode && (
                <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-2">
                    <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                        Nomor Virtual Account / Kode Pembayaran
                    </p>
                    <div className="flex items-center justify-between gap-2 bg-gray-100 dark:bg-gray-900 rounded-lg px-3.5 py-2.5 border border-gray-200 dark:border-gray-700">
                        <span className="font-mono text-lg sm:text-xl font-bold tracking-wider text-gray-900 dark:text-gray-100 break-all">
                            {payment.payCode}
                        </span>
                        <button
                            type="button"
                            onClick={() => copyToClipboard(payment.payCode || '', 'code')}
                            className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shrink-0 transition-colors"
                        >
                            {copiedField === 'code' ? 'Tersalin!' : 'Salin'}
                        </button>
                    </div>
                </div>
            )}

            {/* Khusus E-Wallet yang memerlukan deep link ke aplikasi (bukan halaman Tripay) */}
            {!isExpired && hasDirectAppLink && payment.payUrl && (
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 p-4 text-center space-y-2">
                    <p className="text-xs text-indigo-800 dark:text-indigo-200">
                        Metode ini memerlukan konfirmasi langsung di aplikasi <strong>{payment.paymentName}</strong>.
                    </p>
                    <a
                        href={payment.payUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors"
                    >
                        Buka Aplikasi {payment.paymentName}
                    </a>
                </div>
            )}

            {/* Panduan Cara Pembayaran */}
            {!isExpired && Array.isArray(payment.instructions) && payment.instructions.length > 0 && (
                <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Panduan Cara Pembayaran
                    </h4>
                    <div className="divide-y divide-gray-200 dark:divide-gray-700 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-800">
                        {payment.instructions.map((instruction, idx) => {
                            const isOpen = openInstructionIdx === idx;
                            return (
                                <div key={`${instruction.title}-${idx}`}>
                                    <button
                                        type="button"
                                        onClick={() => setOpenInstructionIdx(isOpen ? -1 : idx)}
                                        className="w-full px-3.5 py-2.5 flex items-center justify-between text-left text-sm font-semibold text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
                                    >
                                        <span>{instruction.title}</span>
                                        <svg
                                            className={`w-4 h-4 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                                            fill="none"
                                            stroke="currentColor"
                                            viewBox="0 0 24 24"
                                        >
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                        </svg>
                                    </button>
                                    {isOpen && Array.isArray(instruction.steps) && (
                                        <ol className="px-4 pb-3 pt-1 list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-gray-600 dark:text-gray-300 bg-gray-50/70 dark:bg-gray-900/30">
                                            {instruction.steps.map((step, sIdx) => (
                                                <li key={sIdx} className="leading-relaxed">
                                                    {renderFormattedStep(step)}
                                                </li>
                                            ))}
                                        </ol>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Tombol Aksi */}
            <div className="pt-2 flex flex-col sm:flex-row gap-2">
                {!isExpired && onCheckStatus && (
                    <button
                        type="button"
                        onClick={() => onCheckStatus()}
                        disabled={isCheckingStatus}
                        className="flex-1 px-4 py-2.5 rounded-lg bg-green-600 hover:bg-green-700 disabled:bg-green-400 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2"
                    >
                        {isCheckingStatus && (
                            <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                        )}
                        <span>{isCheckingStatus ? 'Memeriksa Status...' : 'Cek Status Pembayaran'}</span>
                    </button>
                )}
                {onChangeMethod && (
                    <button
                        type="button"
                        onClick={onChangeMethod}
                        className="px-4 py-2.5 rounded-lg bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 text-sm font-semibold transition-colors"
                    >
                        {isExpired ? 'Pilih Metode Pembayaran Lain' : 'Ganti Metode'}
                    </button>
                )}
                {onClose && (
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2.5 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 text-sm font-semibold transition-colors"
                    >
                        Tutup
                    </button>
                )}
            </div>
        </div>
    );
};

export default TripayPaymentDetailView;
