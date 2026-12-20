import React, { useState } from 'react';
import Card from '../components/common/Card';
import { ApiSettings } from '../types';

interface AdminLoginProps {
    onLoginSuccess: (token: string) => void;
    appSettings: ApiSettings | null;
}

const AdminLogin: React.FC<AdminLoginProps> = ({ onLoginSuccess, appSettings }) => {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);

        try {
            const res = await fetch('/api/public/admin/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password }),
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.message || 'Login failed');
            }

            if (data.success && data.token) {
                onLoginSuccess(data.token);
            } else {
                setError(data.message || 'Username atau password Salah.');
            }

        } catch (err: any) {
            setError(err.message || 'An unexpected error occurred.');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <Card className="w-full max-w-md shadow-saas-md dark:shadow-none">
            <div className="flex flex-col items-center mb-6">
                <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 mb-4">
                    <img
                        src={appSettings?.app?.appLogoUrl || '/logo.png'}
                        alt="App Logo"
                        className="h-12 w-12 object-contain"
                    />
                </div>
                <h2 className="text-xl font-semibold tracking-tight text-center text-slate-900 dark:text-slate-100">
                    {appSettings?.app?.appName || 'RizBill RADIUS'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Masuk ke Portal Admin &amp; Reseller
                </p>
            </div>
            <form onSubmit={handleLogin} className="space-y-4">
                <div>
                    <label htmlFor="username" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Username
                    </label>
                    <input
                        id="username"
                        name="username"
                        type="text"
                        autoComplete="username"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="mt-1.5 block w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg shadow-saas-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 text-sm bg-white dark:bg-slate-900/70 dark:text-slate-100 transition-colors"
                        placeholder="adminrizkitech"
                    />
                </div>

                <div>
                    <label htmlFor="password" aria-label="Password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Password
                    </label>
                    <input
                        id="password"
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="mt-1.5 block w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg shadow-saas-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 text-sm bg-white dark:bg-slate-900/70 dark:text-slate-100 transition-colors"
                        placeholder="••••••••"
                    />
                </div>

                {error && (
                    <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 text-center">
                        {error}
                    </div>
                )}

                <div className="pt-2">
                    <button
                        type="submit"
                        disabled={isLoading}
                        className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-lg shadow-saas-xs text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-60 disabled:cursor-wait transition-colors"
                    >
                        {isLoading ? 'Memproses...' : 'Masuk'}
                    </button>
                </div>
            </form>
        </Card>
    );
};

export default AdminLogin;