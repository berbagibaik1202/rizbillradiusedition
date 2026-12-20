import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Card from '~/components/common/Card';
import type { AdminPage } from '~/screens/AdminDashboard';
import { CashMutation, formatRupiah, formatDateTimeDisplay } from '~/types';
import { fetchWithAuth } from '~/components/api';

const API_URL = '/api';

interface DashboardSummary {
    serverTime: string;
    routerStatsEnabled: boolean;
    routerStats?: {
        pppoeOnline: number;
        hotspotOnline: number;
        onlineVouchers: number;
    };
    totals: {
        totalCustomers: number;
        activeCustomers: number;
        pendingRegistrations: number;
        revenueThisMonth: number;
        revenueLastMonth: number;
        expenseThisMonth: number;
        cashBalance: number;
        totalOverdue: { count: number; amount: number };
        totalUnpaid: { count: number; amount: number };
        resellerCount: number;
    };
    recentTransactions: CashMutation[];
}

const iconBadgeClasses = {
  blue: 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400',
  green: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400',
  yellow: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400',
  red: 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400',
  purple: 'bg-purple-50 text-purple-600 dark:bg-purple-500/10 dark:text-purple-400',
  teal: 'bg-teal-50 text-teal-600 dark:bg-teal-500/10 dark:text-teal-400',
  indigo: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400',
  pink: 'bg-pink-50 text-pink-600 dark:bg-pink-500/10 dark:text-pink-400',
  orange: 'bg-orange-50 text-orange-600 dark:bg-orange-500/10 dark:text-orange-400',
};

const StatCard: React.FC<{ title: string; value: string; icon: React.ReactNode; color: keyof typeof iconBadgeClasses; subValue?: string; onClick?: () => void; isLoading?: boolean; }> = ({ title, value, icon, color, subValue, onClick, isLoading }) => (
    <button
        onClick={onClick}
        disabled={!onClick || isLoading}
        className={`w-full text-left group transition-all duration-150 ${onClick ? 'cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/40 rounded-xl' : 'cursor-default'}`}
    >
        <div className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-saas-xs dark:shadow-none p-4 sm:p-5 group-hover:border-indigo-300/80 dark:group-hover:border-indigo-500/40 group-hover:shadow-saas-sm transition-all flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{title}</p>
                {isLoading ? (
                    <div className="mt-2 h-7 w-24 bg-slate-200 dark:bg-slate-800 rounded animate-pulse"></div>
                ) : (
                    <p className="mt-1.5 text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums break-all">{value}</p>
                )}
                {subValue && <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-1 tabular-nums">{subValue}</p>}
            </div>
            <div className={`flex-shrink-0 p-2.5 rounded-lg ${iconBadgeClasses[color]}`}>
                {icon}
            </div>
        </div>
    </button>
);

const ServerTimeClock: React.FC = () => {
    const [time, setTime] = useState<Date | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let timerId: number | undefined;

        const fetchAndStartClock = async () => {
            try {
                const res = await fetchWithAuth(`${API_URL}/admin/server-time`);
                if (!res.ok) throw new Error('Failed to fetch time');
                const data = await res.json();
                const serverTime = new Date(data.serverTime);
                setTime(serverTime);

                // Hapus interval yang mungkin sudah ada sebelumnya
                if (timerId) clearInterval(timerId);

                // Mulai interval baru untuk memperbarui jam setiap detik
                timerId = window.setInterval(() => {
                    setTime(prevTime => prevTime ? new Date(prevTime.getTime() + 1000) : null);
                }, 1000);

            } catch (err: any) {
                console.error("Failed to fetch server time:", err);
                setError("Failed to load time");
            }
        };

        fetchAndStartClock();

        // Fungsi cleanup untuk membersihkan interval saat komponen dilepas
        return () => {
            if (timerId) {
                clearInterval(timerId);
            }
        };
    }, []); // Array dependensi kosong memastikan ini hanya berjalan sekali saat komponen dimuat

    if (error) {
        return <span className="text-sm font-medium text-red-500 dark:text-red-400">{error}</span>;
    }

    if (!time) {
        return <span className="text-sm font-medium text-gray-500 dark:text-gray-400">Loading server time...</span>;
    }

    return (
        <div className="text-right">
            <p className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                {time.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })}
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
                {time.toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
            </p>
        </div>
    );
};

const Dashboard: React.FC<{ setPage: (page: AdminPage) => void }> = ({ setPage }) => {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);

  const fetchDashboardData = useCallback(async () => {
      setErrors([]);
      setIsInitialLoading(true);

      try {
          const res = await fetchWithAuth(`${API_URL}/admin/dashboard-summary`);
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
              throw new Error(data.message || 'Failed to load dashboard summary.');
          }

          setSummary(data as DashboardSummary);
      } catch (err: any) {
          setErrors([err.message || 'Failed to load dashboard summary.']);
      } finally {
          setIsInitialLoading(false);
      }
  }, []);

  useEffect(() => {
      fetchDashboardData();
  }, [fetchDashboardData]);
  
  const stats = useMemo(() => {
    const totalCustomers = summary?.totals.totalCustomers ?? 0;
    const activeCustomers = summary?.totals.activeCustomers ?? 0;
    const pendingRegistrations = summary?.totals.pendingRegistrations ?? 0;
    const revenueThisMonth = summary?.totals.revenueThisMonth ?? 0;
    const revenueLastMonth = summary?.totals.revenueLastMonth ?? 0;
    const expenseThisMonth = summary?.totals.expenseThisMonth ?? 0;
    const cashBalance = summary?.totals.cashBalance ?? 0;
    const totalOverdue = summary?.totals.totalOverdue ?? { count: 0, amount: 0 };
    const totalUnpaid = summary?.totals.totalUnpaid ?? { count: 0, amount: 0 };
    const resellerCount = summary?.totals.resellerCount ?? 0;
    const recentTransactions = summary?.recentTransactions ?? [];
    const onlinePppoe = summary?.routerStats?.pppoeOnline ?? 0;
    const onlineHotspot = summary?.routerStats?.hotspotOnline ?? 0;
    const onlineVouchers = summary?.routerStats?.onlineVouchers ?? 0;

    return {
        totalCustomers, activeCustomers, pendingRegistrations,
        revenueThisMonth, revenueLastMonth, expenseThisMonth, cashBalance, totalOverdue, totalUnpaid,
        onlinePppoe, onlineHotspot, onlineVouchers,
        resellerCount, recentTransactions
    };
  }, [summary]);

  // Clean SaaS 20px icons for KPI Cards
  const UsersIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M15 21a6 6 0 00-9-5.197M15 11a4 4 0 110-5.292M12 4.354a4 4 0 010 5.292" /></svg>;
  const UserPlusIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path d="M8 9a3 3 0 100-6 3 3 0 000 6zM8 11a6 6 0 016 6H2a6 6 0 016-6zM16 11a1 1 0 10-2 0v1h-1a1 1 0 100 2h1v1a1 1 0 102 0v-1h1a1 1 0 100-2h-1v-1z" /></svg>;
  const DollarIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v.01M12 6v-1m0-1V4m0 2.01M12 14v4m0 2v-2m0-2.01M12 16.01V16m0 2.01V18m0 2v-2" /></svg>;
  const AlertIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>;
  const WifiIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M8.111 16.555a5.5 5.5 0 017.778 0M12 20.25a.75.75 0 100-1.5.75.75 0 000 1.5zM4.444 12.889a10 10 0 0115.112 0" /></svg>;
  const NetworkIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M8.684 13.342C8.886 12.938 9 12.482 9 12s-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.367 2.684 3 3 0 00-5.367-2.684z" /></svg>;
  const TicketIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 5v2m0 4v2m0 4v2M5 5h14a2 2 0 012 2v3a2 2 0 000 4v3a2 2 0 01-2 2H5a2 2 0 01-2-2v-3a2 2 0 000-4V7a2 2 0 012-2h14z" /></svg>;
  const ResellerIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z" /></svg>;
  
  if (isInitialLoading) {
      return (
          <div className="text-center p-10">
              <p className="text-gray-600 dark:text-gray-400">Loading dashboard data...</p>
          </div>
      );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">Dashboard Overview</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Ringkasan operasional billing, keuangan, dan sesi aktif FreeRADIUS.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setPage('nas_radius')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
              summary?.routerStatsEnabled
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${summary?.routerStatsEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}></span>
            RADIUS Server: {summary ? (summary.routerStatsEnabled ? 'Online' : 'Unavailable') : 'Checking...'}
          </button>
          <div className="px-3 py-1.5 rounded-full bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs">
            <ServerTimeClock />
          </div>
        </div>
      </div>

      {errors.length > 0 && (
        <Card className="bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800">
          <p className="font-semibold text-rose-700 dark:text-rose-300 text-sm">Data Loading Error</p>
          <ul className="list-disc list-inside text-xs text-rose-600 dark:text-rose-300 mt-1">
            {errors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        </Card>
      )}

      <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-4 gap-4">
              <StatCard title="Penerimaan Bulan Ini" value={formatRupiah(stats.revenueThisMonth)} icon={<DollarIcon />} color="green" onClick={() => setPage('transactions')} />
              <StatCard title="Pengeluaran Bulan Ini" value={formatRupiah(stats.expenseThisMonth)} icon={<DollarIcon />} color="red" onClick={() => setPage('transactions')} />
              <StatCard title="Saldo Kas" value={formatRupiah(stats.cashBalance)} icon={<DollarIcon />} color="blue" onClick={() => setPage('transactions')} />
              <StatCard title="Penerimaan Bulan Lalu" value={formatRupiah(stats.revenueLastMonth)} icon={<DollarIcon />} color="teal" onClick={() => setPage('transactions')} />
              <StatCard title="Overdue Invoices" value={stats.totalOverdue.count.toString()} subValue={formatRupiah(stats.totalOverdue.amount)} icon={<AlertIcon />} color="red" onClick={() => window.location.hash = 'admin/billing?status=Overdue'} />
              <StatCard title="Unpaid Invoices" value={stats.totalUnpaid.count.toString()} subValue={formatRupiah(stats.totalUnpaid.amount)} icon={<AlertIcon />} color="orange" onClick={() => window.location.hash = 'admin/billing?status=Unpaid'} />
              
              <StatCard title="Total Customers" value={stats.totalCustomers.toString()} icon={<UsersIcon />} color="blue" onClick={() => setPage('customers')} />
              <StatCard title="Active Customers" value={stats.activeCustomers.toString()} icon={<UsersIcon />} color="teal" onClick={() => window.location.hash = 'admin/customers?status=Active'} />
              <StatCard title="Pending Registrations" value={stats.pendingRegistrations.toString()} icon={<UserPlusIcon />} color="purple" onClick={() => window.location.hash = 'admin/customers?status=Unregister'} />
              
              <StatCard title="PPPoE Online" value={stats.onlinePppoe.toString()} subValue={summary?.routerStatsEnabled ? undefined : 'Data RADIUS tidak tersedia'} icon={<NetworkIcon />} color="indigo" onClick={() => setPage('pppoe_active')} />
              
              <StatCard title="Hotspot Online" value={stats.onlineHotspot.toString()} subValue={summary?.routerStatsEnabled ? undefined : 'Data RADIUS tidak tersedia'} icon={<WifiIcon />} color="pink" onClick={() => setPage('hotspot_active')} />
              <StatCard title="Online Vouchers" value={stats.onlineVouchers.toString()} subValue={summary?.routerStatsEnabled ? undefined : 'Data RADIUS tidak tersedia'} icon={<TicketIcon />} color="yellow" onClick={() => setPage('hotspot_vouchers')} />
              <StatCard title="Resellers" value={stats.resellerCount.toString()} icon={<ResellerIcon />} color="orange" onClick={() => setPage('users')} />
          </div>

          <Card title="Recent Cash Mutations">
              <div className="overflow-x-auto">
                  {stats.recentTransactions.length > 0 ? (
                      <table className="min-w-full divide-y divide-slate-200/80 dark:divide-slate-800">
                          <thead className="bg-slate-50/80 dark:bg-slate-900/50">
                              <tr>
                                  <th className="px-4 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Date</th>
                                  <th className="px-4 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Type</th>
                                  <th className="px-4 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Name</th>
                                  <th className="px-4 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Description</th>
                                  <th className="px-4 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Amount</th>
                                  <th className="px-4 py-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Method</th>
                              </tr>
                          </thead>
                          <tbody className="bg-white dark:bg-[#111827] divide-y divide-slate-100 dark:divide-slate-800/80">
                              {stats.recentTransactions.map(tx => (
                                  <tr key={tx.id}>
                                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{formatDateTimeDisplay(tx.date)}</td>
                                      <td className={`px-6 py-4 whitespace-nowrap text-sm font-semibold ${tx.direction === 'in' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                                          {tx.direction === 'in' ? 'Cash In' : 'Cash Out'}
                                      </td>
                                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100">
                                          {tx.customer_name || tx.user_name || tx.created_by_name || '-'}
                                      </td>
                                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{tx.description || tx.category}</td>
                                      <td className={`px-6 py-4 whitespace-nowrap text-sm font-semibold ${tx.direction === 'in' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{formatRupiah(tx.amount)}</td>
                                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{tx.method || '-'}</td>
                                  </tr>
                              ))}
                          </tbody>
                      </table>
                  ) : (
                      <p className="text-center text-sm text-gray-500 dark:text-gray-400 py-4">No recent transactions found.</p>
                  )}
              </div>
          </Card>

      </>
      
    </div>
  );
};

export default Dashboard;
