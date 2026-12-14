// screens/customer/TopUpModal.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { fetchWithAuth } from '~/components/api';
import TripayPaymentDetailView from '~/components/common/TripayPaymentDetailView';
import { TripayPaymentDetails } from '~/types';

interface PaymentChannel {
    code: string;
    name: string;
    icon_url: string;
}

interface TopUpModalProps {
    accountType?: 'customer' | 'reseller';
    isOpen: boolean;
    onClose: () => void;
    onSuccess?: () => void;
}

const TopUpModal: React.FC<TopUpModalProps> = ({ isOpen, onClose, onSuccess, accountType = 'customer' }) => {
    const [amount, setAmount] = useState('');
    const [selectedMethod, setSelectedMethod] = useState<string>('');
    const [channels, setChannels] = useState<PaymentChannel[]>([]);
    const [isLoadingChannels, setIsLoadingChannels] = useState(true);
    const [isProcessing, setIsProcessing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [activeTopupId, setActiveTopupId] = useState<string | null>(null);
    const [activePayment, setActivePayment] = useState<TripayPaymentDetails | null>(null);
    const [isCheckingStatus, setIsCheckingStatus] = useState(false);

    useEffect(() => {
        if (isOpen) {
            const fetchChannels = async () => {
                setIsLoadingChannels(true);
                try {
                    const res = await fetchWithAuth(`/api/public/payment-channels`);
                    if (!res.ok) throw new Error('Gagal memuat metode pembayaran.');
                    const channelsData: PaymentChannel[] = await res.json();
                    
                    const ewalletOrder = ['QRIS', 'SHOPEEPAY', 'OVO', 'DANA', 'LINKAJA'];
                    const sortedChannels = channelsData.sort((a, b) => {
                        const aIsEwallet = ewalletOrder.includes(a.code);
                        const bIsEwallet = ewalletOrder.includes(b.code);
                        if (aIsEwallet && !bIsEwallet) return -1;
                        if (!aIsEwallet && bIsEwallet) return 1;
                        if (aIsEwallet && bIsEwallet) return ewalletOrder.indexOf(a.code) - ewalletOrder.indexOf(b.code);
                        return a.name.localeCompare(b.name);
                    });
                    setChannels(sortedChannels);
                    if (sortedChannels.length > 0) {
                        setSelectedMethod(sortedChannels[0].code);
                    }
                } catch (e: any) {
                    setError(e.message);
                } finally {
                    setIsLoadingChannels(false);
                }
            };
            fetchChannels();
        } else {
            setActivePayment(null);
            setActiveTopupId(null);
            setError(null);
        }
    }, [isOpen]);

    const handleClose = () => {
        setActivePayment(null);
        setActiveTopupId(null);
        setError(null);
        onClose();
    };

    const handleTopUp = async () => {
        const topupAmount = parseInt(amount, 10);
        if (isNaN(topupAmount) || topupAmount <= 0) {
            setError('Silakan masukkan jumlah yang valid.');
            return;
        }
        if (!selectedMethod) {
            setError('Silakan pilih metode pembayaran.');
            return;
        }

        setIsProcessing(true);
        setError(null);
        try {
            const res = await fetchWithAuth(accountType === 'reseller' ? '/api/reseller/request-topup' : '/api/customers/affiliate/request-topup', {
                method: 'POST',
                body: JSON.stringify({ amount: topupAmount, method: selectedMethod }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Gagal membuat permintaan isi saldo.');
            
            if (data.paymentDetails) {
                setActiveTopupId(data.topupId || data.paymentDetails.merchantRef || null);
                setActivePayment(data.paymentDetails);
            } else {
                throw new Error('Detail pembayaran tidak tersedia dari payment gateway.');
            }
        } catch (err: any) {
            setError(err.message);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleCheckStatus = useCallback(async () => {
        if (!activeTopupId) return;
        setIsCheckingStatus(true);
        try {
            const endpoint =
                accountType === 'reseller'
                    ? `/api/reseller/topup/${encodeURIComponent(activeTopupId)}/status`
                    : `/api/customers/affiliate/topup/${encodeURIComponent(activeTopupId)}/status`;
            const res = await fetchWithAuth(endpoint);
            if (!res.ok) return;
            const data = await res.json();
            if (data.topupStatus === 'paid' || data.paymentDetails?.status === 'PAID') {
                setActivePayment((prev) => (prev ? { ...prev, status: 'PAID' } : prev));
                onSuccess?.();
            } else if (data.paymentDetails) {
                setActivePayment(data.paymentDetails);
            }
        } catch (err) {
            console.error('[TopUpModal] Error checking topup status:', err);
        } finally {
            setIsCheckingStatus(false);
        }
    }, [activeTopupId, accountType, onSuccess]);

    if (!isOpen) return null;

    const activeChannelIcon = activePayment?.paymentMethod
        ? channels.find((c) => c.code.toUpperCase() === activePayment.paymentMethod?.toUpperCase())?.icon_url
        : undefined;

    return (
        <div className="fixed z-50 inset-0 overflow-y-auto">
            <div className="flex items-center justify-center min-h-screen p-4">
                <div className="fixed inset-0 bg-gray-500 bg-opacity-75 dark:bg-black/80" onClick={handleClose}></div>
                <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl p-6 z-40 w-full max-w-lg max-h-[90vh] overflow-y-auto">
                    {activePayment ? (
                        <TripayPaymentDetailView
                            payment={activePayment}
                            channelIconUrl={activeChannelIcon}
                            subtitle={`Isi Saldo PPOB • ${activeTopupId || ''}`}
                            isCheckingStatus={isCheckingStatus}
                            onCheckStatus={handleCheckStatus}
                            onChangeMethod={() => {
                                setActivePayment(null);
                                setActiveTopupId(null);
                                setError(null);
                            }}
                            onClose={handleClose}
                        />
                    ) : (
                        <>
                            <h3 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-4">Isi Saldo PPOB</h3>
                            
                            {error && <p className="text-red-500 bg-red-100 dark:bg-red-900/50 p-3 rounded-md mb-4 text-sm">{error}</p>}

                            <div className="space-y-4">
                                <div>
                                    <label htmlFor="topupAmount" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Jumlah Isi Saldo (Rp)</label>
                                    <input
                                        type="number"
                                        id="topupAmount"
                                        value={amount}
                                        onChange={(e) => setAmount(e.target.value)}
                                        className="mt-1 w-full p-2 border rounded-md bg-gray-50 dark:bg-gray-700 dark:border-gray-600"
                                        placeholder="Contoh: 50000"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Pilih Metode Pembayaran</label>
                                    <div className="space-y-3 max-h-60 overflow-y-auto pr-2">
                                        {isLoadingChannels ? (
                                            <p>Memuat metode pembayaran...</p>
                                        ) : channels.length > 0 ? (
                                            channels.map(channel => (
                                                <div key={channel.code} onClick={() => setSelectedMethod(channel.code)} className={`p-3 border-2 rounded-lg flex items-center cursor-pointer ${selectedMethod === channel.code ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/50' : 'border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700'}`}>
                                                    <input type="radio" name="payment-method" value={channel.code} checked={selectedMethod === channel.code} onChange={() => {}} className="h-4 w-4 text-indigo-600" />
                                                    <img src={channel.icon_url} alt={channel.name} className="h-6 w-auto mx-4 object-contain" />
                                                    <span className="text-sm font-medium">{channel.name}</span>
                                                </div>
                                            ))
                                        ) : (
                                            <p className="text-sm text-gray-500">Metode pembayaran tidak tersedia.</p>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="mt-6 flex justify-end gap-3">
                                <button onClick={handleClose} type="button" className="px-4 py-2 bg-gray-200 text-gray-800 rounded-md hover:bg-gray-300 dark:bg-gray-600 dark:text-gray-200 dark:hover:bg-gray-500">Batal</button>
                                <button onClick={handleTopUp} disabled={isProcessing || isLoadingChannels} type="button" className="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:bg-indigo-400">
                                    {isProcessing ? 'Memproses...' : 'Lanjutkan ke Pembayaran'}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default TopUpModal;