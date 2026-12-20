import React, { useState, useEffect } from 'react';
import AdminDashboard from './screens/AdminDashboard';
import CustomerPortal from './screens/CustomerPortal';
import CustomerLogin from './screens/CustomerLogin';
import AdminLogin from './screens/AdminLogin';
import { Customer, AdminUser, ApiSettings } from './types';
import ResellerDashboard from './screens/ResellerDashboard';
import TechnicianDashboard, { TechnicianPage } from './screens/TechnicianDashboard';
import Chatbot from './components/common/Chatbot';
import PublicPaymentPage from './screens/PublicPaymentPage'; // Import halaman baru
import UnpaidReminderPage from './screens/UnpaidReminderPage';
import appLogo from './logo.png';
import NotificationBell from './components/admin/NotificationBell';

type Route = 'admin' | 'login' | 'portal' | 'loading' | 'pay' | 'unpaid-reminder'; // Tambahkan rute 'pay' & 'unpaid-reminder'
type Theme = 'light' | 'dark';
type AdminPage = 'dashboard' | 'customers' | 'billing' | 'transactions' | 'reports' | 'packages' | 'complaints' | 'map' | 'odp' | 'odc' | 'fiber_calculator' | 'nas_radius' | 'vpn_management' | 'pppoe_users' | 'pppoe_active' | 'pppoe_profiles' | 'hotspot_users' | 'hotspot_profiles' | 'hotspot_vouchers' | 'hotspot_active' | 'users' | 'settings' | 'whatsapp' | 'acs_devices' | 'apiKey' | 'ppob_management' | 'ppob_transactions' | 'olt_management';

const SESSION_KEY = 'rizkitechbill_session';
const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000; // 7 hari dalam milidetik
const PWA_INSTALLED_STORAGE_KEY = 'rizkitechbill_pwa_installed';

type DeferredPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

// Helper function to decode JWT payload
function decodeJwt(token: string) {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    // Add padding to handle base64 strings that are not a multiple of 4, preventing 'atob' errors.
    const paddedBase64 = base64 + '=='.substring(0, (4 - base64.length % 4) % 4);
    const jsonPayload = decodeURIComponent(atob(paddedBase64).split('').map(function(c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));

    return JSON.parse(jsonPayload);
  } catch (e) {
    console.error("Failed to decode JWT:", e);
    return null;
  }
}


const App: React.FC = () => {
  const [route, setRoute] = useState<Route>('loading');
  const [loggedInCustomer, setLoggedInCustomer] = useState<Customer | null>(null);
  const [loggedInAdmin, setLoggedInAdmin] = useState<AdminUser | null>(null);
  const [appSettings, setAppSettings] = useState<ApiSettings | null>(null);
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('theme') as Theme) || 'light');
  const [page, setPage] = useState<AdminPage | TechnicianPage>('dashboard');
  const [invoiceIdForPayment, setInvoiceIdForPayment] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<DeferredPromptEvent | null>(null);
  const [showInstallButton, setShowInstallButton] = useState(false);
  const [showManualInstallHint, setShowManualInstallHint] = useState(false);
  const [isVideoPlayerActive, setIsVideoPlayerActive] = useState(false);

  useEffect(() => {
    const root = window.document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prevTheme => prevTheme === 'light' ? 'dark' : 'light');
  };
  
  // Menangani sinkronisasi login/logout antar tab
  useEffect(() => {
    const handleStorageChange = (event: StorageEvent) => {
        if (event.key === SESSION_KEY) {
            // Jika sesi berubah (login/logout/update) di tab lain, muat ulang halaman ini
            // untuk menyinkronkan status. Ini adalah cara paling sederhana dan kuat.
            window.location.reload();
        }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => {
        window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  useEffect(() => {
    // Menangani pembaruan data dalam tab yang sama (misalnya setelah pembaruan profil)
    const handleSessionUpdate = () => {
        console.log('Session updated event received. Reloading customer data.');
        const sessionJSON = localStorage.getItem(SESSION_KEY);
        if (sessionJSON) {
            try {
                const { token } = JSON.parse(sessionJSON);
                if (token) {
                    const decoded = decodeJwt(token);
                    // Pastikan kita hanya memperbarui data pelanggan, bukan admin
                    if (decoded && !['admin', 'reseller', 'technician'].includes(decoded.role)) {
                        setLoggedInCustomer(decoded);
                    }
                }
            } catch (e) {
                console.error("Failed to parse session on update:", e);
            }
        }
    };

    window.addEventListener('sessionUpdated', handleSessionUpdate);

    return () => {
        window.removeEventListener('sessionUpdated', handleSessionUpdate);
    };
  }, []);

  useEffect(() => {
    const syncInstallVisibility = () => {
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (isStandalone) {
        localStorage.setItem(PWA_INSTALLED_STORAGE_KEY, 'true');
      }

      if (isStandalone || localStorage.getItem(PWA_INSTALLED_STORAGE_KEY) === 'true') {
        setInstallPrompt(null);
        setShowInstallButton(false);
        setShowManualInstallHint(false);
        return true;
      }

      return false;
    };

    const ua = window.navigator.userAgent.toLowerCase();
    const isIosSafari = /iphone|ipad|ipod/.test(ua) && /safari/.test(ua) && !/chrome|crios|edg|opr/.test(ua);

    if (!syncInstallVisibility() && isIosSafari) {
      setShowManualInstallHint(true);
      setShowInstallButton(true);
    }

    const handleBeforeInstall = (e: Event) => {
        e.preventDefault();
        const bpEvent = e as DeferredPromptEvent;
        setInstallPrompt(bpEvent);
        setShowInstallButton(true);
        setShowManualInstallHint(false);
    };
    const handleAppInstalled = () => {
      localStorage.setItem(PWA_INSTALLED_STORAGE_KEY, 'true');
      setInstallPrompt(null);
      setShowInstallButton(false);
      setShowManualInstallHint(false);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncInstallVisibility();
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!installPrompt) {
      return;
    }

    setShowInstallButton(false);
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      localStorage.setItem(PWA_INSTALLED_STORAGE_KEY, 'true');
      setShowManualInstallHint(false);
    } else {
      setTimeout(() => setShowInstallButton(true), 10000);
    }
    setInstallPrompt(null);
  };

  const handleCloseInstallPopup = () => {
    setShowInstallButton(false);
  };

  useEffect(() => {
    const fetchAppSettings = async () => {
        try {
            const res = await fetch('/api/public/settings');
            if (res.ok) {
                setAppSettings(await res.json());
            } else {
                console.error(`Failed to fetch public app settings. Status: ${res.status}. Using fallback name.`);
                setAppSettings({ app: { appName: 'RIZKITECHBILL', appLogoUrl: '' } } as ApiSettings);
            }
        } catch (e) { 
            console.error("Failed to fetch app settings.", e); 
            setAppSettings({ app: { appName: 'RIZKITECHBILL', appLogoUrl: '' } } as ApiSettings);
        }
    };
    fetchAppSettings();

    // Pulihkan sesi dari localStorage
    const sessionJSON = localStorage.getItem(SESSION_KEY);
    if (sessionJSON) {
        try {
            const { token, timestamp } = JSON.parse(sessionJSON);
            
            // Periksa kedaluwarsa sesi 7 hari
            if (Date.now() - timestamp > SESSION_DURATION) {
                localStorage.removeItem(SESSION_KEY);
                return;
            }

            const decoded = decodeJwt(token);
            // Periksa kedaluwarsa token JWT internal
            if (decoded && decoded.exp * 1000 > Date.now()) {
                if (decoded.role === 'admin' || decoded.role === 'reseller' || decoded.role === 'technician') {
                    setLoggedInAdmin(decoded);
                } else {
                    setLoggedInCustomer(decoded);
                }
            } else {
                localStorage.removeItem(SESSION_KEY);
            }
        } catch (e) {
            console.error("Failed to parse session from localStorage:", e);
            localStorage.removeItem(SESSION_KEY);
        }
    }
  }, []);

  // Logika routing utama
  useEffect(() => {
    const handleHashChange = () => {
        const hash = window.location.hash.substring(1);
        const hashParts = hash.split('/');
        const baseRoute = hashParts[0] as 'admin' | 'technician' | 'portal' | 'login' | 'pay' | 'unpaid-reminder';
        const pageName = hashParts[1] as AdminPage | TechnicianPage;

        switch (baseRoute) {
            case 'admin': case 'technician':
                setRoute('admin');
                break;
            case 'portal':
                setRoute('portal');
                break;
            case 'login':
                setRoute('login');
                break;
            case 'pay':
                setInvoiceIdForPayment(hashParts[1] || null);
                setRoute('pay');
                break;
            case 'unpaid-reminder':
                setRoute('unpaid-reminder');
                break;
            default:
                if (loggedInAdmin) {
                    window.location.hash = loggedInAdmin.role === 'technician' ? 'technician/tasks' : 'admin';
                } else if (loggedInCustomer) {
                    window.location.hash = 'portal';
                } else {
                    window.location.hash = 'login';
                }
                break;
        }

        // Set page state for dashboards
        const validAdminPages: AdminPage[] = ['dashboard', 'customers', 'billing', 'transactions', 'reports', 'packages', 'complaints', 'map', 'odp', 'odc', 'fiber_calculator', 'nas_radius', 'vpn_management', 'pppoe_users', 'pppoe_active', 'pppoe_profiles', 'hotspot_users', 'hotspot_profiles', 'hotspot_vouchers', 'hotspot_active', 'users', 'settings', 'whatsapp', 'acs_devices', 'apiKey', 'ppob_management', 'ppob_transactions', 'olt_management'];
        const validTechnicianPages: TechnicianPage[] = ['tasks', 'customers', 'odp', 'odc'];

        if ((baseRoute === 'admin' && validAdminPages.includes(pageName as AdminPage)) || (baseRoute === 'technician' && validTechnicianPages.includes(pageName as TechnicianPage))) {
            setPage(pageName);
        }
    };
    
    if (route !== 'loading' && route !== 'pay' && route !== 'unpaid-reminder') {
        if (loggedInAdmin) {
            const currentBaseRoute = window.location.hash.substring(1).split('/')[0];
            if (currentBaseRoute !== 'admin' && currentBaseRoute !== 'technician' && currentBaseRoute !== 'unpaid-reminder' && currentBaseRoute !== 'pay') {
                window.location.hash = loggedInAdmin.role === 'technician' ? 'technician/tasks' : 'admin';
            }
        } else if (loggedInCustomer) {
            const currentBaseRoute = window.location.hash.substring(1).split('/')[0];
            if (route !== 'portal' && currentBaseRoute !== 'unpaid-reminder' && currentBaseRoute !== 'pay') {
                window.location.hash = 'portal';
            }
        } else {
            if (route === 'portal') window.location.hash = 'login';
        }
    }

    window.addEventListener('hashchange', handleHashChange);
    handleHashChange(); // Atur rute awal

    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [loggedInAdmin, loggedInCustomer, route]);


  const handleCustomerLoginSuccess = (token: string) => {
    const sessionData = { token, timestamp: Date.now() };
    localStorage.setItem(SESSION_KEY, JSON.stringify(sessionData));
    const decoded = decodeJwt(token);
    if(decoded) {
      setLoggedInCustomer(decoded);
    }
    window.location.hash = 'portal';
  };

  const handleAdminLoginSuccess = (token: string) => {
    const sessionData = { token, timestamp: Date.now() };
    localStorage.setItem(SESSION_KEY, JSON.stringify(sessionData));
    const decoded = decodeJwt(token);
    if(decoded) {
      setLoggedInAdmin(decoded);
    }
    if (decoded?.role === 'technician') {
        window.location.hash = 'technician/tasks';
    } else {
        window.location.hash = 'admin';
    }
  };

  const handleLogout = () => {
    const wasAdmin = !!loggedInAdmin;
    setLoggedInCustomer(null);
    setLoggedInAdmin(null);
    localStorage.removeItem(SESSION_KEY);
    if (wasAdmin) {
        window.location.hash = 'admin'; // Admin login page
    } else {
        window.location.hash = 'login'; // Customer login page
    }
  };

  const renderContent = () => {
    switch (route) {
        case 'admin':
            if (!loggedInAdmin) {
                return <div className="flex items-center justify-center w-full h-full p-4 md:p-6 lg:p-8"><AdminLogin onLoginSuccess={handleAdminLoginSuccess} appSettings={appSettings} /></div>;
            }
            switch (loggedInAdmin.role) {
                case 'admin':
                    return <AdminDashboard user={loggedInAdmin} />;
                case 'reseller':
                    return <ResellerDashboard user={loggedInAdmin} appSettings={appSettings?.app} />;
                case 'technician':
                    return <TechnicianDashboard user={loggedInAdmin} page={page as TechnicianPage} />;
                default:
                    handleLogout();
                    return <div className="text-center p-10">Peran pengguna tidak valid. Keluar...</div>;
            }
        
        case 'portal':
            if (loggedInCustomer) {
                 return <CustomerPortal customer={loggedInCustomer} onVideoPlayerModeChange={setIsVideoPlayerActive} />;
            }
            return <div className="text-center p-10">Loading...</div>;

        case 'login':
             if (loggedInCustomer) {
                return <div className="text-center p-10">Redirecting...</div>;
             }
             return <div className="flex items-center justify-center w-full h-full p-4 md:p-6 lg:p-8"><CustomerLogin onLoginSuccess={handleCustomerLoginSuccess} appSettings={appSettings} /></div>;

        case 'pay':
            if (invoiceIdForPayment) {
                return <div className="flex items-center justify-center w-full h-full p-4 md:p-6 lg:p-8"><PublicPaymentPage invoiceId={invoiceIdForPayment} /></div>;
            }
            return <div className="text-center p-10">Invalid payment link.</div>;

        case 'unpaid-reminder':
            return <UnpaidReminderPage />;

        case 'loading':
        default:
            return <div className="text-center p-10">Loading application...</div>;
    }
  };

  const mainClasses = route === 'unpaid-reminder' || route === 'pay'
    ? 'flex-1 overflow-y-auto'
    : (loggedInAdmin || (loggedInCustomer && route === 'portal'))
      ? 'flex-1 flex overflow-hidden'
      : 'container mx-auto flex-1';

  const currentUser = loggedInAdmin || loggedInCustomer;

  return (
    <div className="h-screen bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="bg-white/90 dark:bg-[#0F1523]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 z-20 relative">
        <nav className="max-w-full mx-auto px-3 sm:px-5 py-2.5 flex justify-between items-center">
          <div className="flex items-center space-x-2.5">
            {loggedInAdmin && (
              <button
                className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 md:hidden transition-colors"
                aria-label="Open sidebar"
                onClick={() => window.dispatchEvent(new CustomEvent('toggleAdminSidebar'))}
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            )}
            {appSettings?.app?.appLogoUrl || appLogo ? (
              <img src={appSettings?.app?.appLogoUrl || appLogo} alt="App Logo" className="h-8 w-8 rounded-lg object-contain" />
            ) : (
              <div className="h-8 w-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white shadow-saas-xs">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </div>
            )}
            <div className="flex items-center gap-2">
              <h1 className="text-[16px] sm:text-[17px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {appSettings?.app?.appName || 'RizBill RADIUS'}
              </h1>
              <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/30">
                RADIUS
              </span>
            </div>
          </div>
          <div className="flex items-center space-x-2.5 sm:space-x-3">
            <button
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
              aria-label="Toggle theme"
              title={theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
            >
              {theme === 'light' ? (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-slate-600" viewBox="0 0 20 20" fill="currentColor"><path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" /></svg>
                  <span className="hidden sm:inline">Dark</span>
                </>
              ) : (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-amber-400" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm4 8a4 4 0 11-8 0 4 4 0 018 0zm-.464 4.95l.707.707a1 1 0 001.414-1.414l-.707-.707a1 1 0 00-1.414 1.414zm2.12-10.607a1 1 0 010 1.414l-.706.707a1 1 0 11-1.414-1.414l.707-.707a1 1 0 011.414 0zM17 11a1 1 0 100-2h-1a1 1 0 100 2h1zm-7 4a1 1 0 011 1v1a1 1 0 11-2 0v-1a1 1 0 011-1zM5.05 6.464A1 1 0 106.465 5.05l-.708-.707a1 1 0 00-1.414 1.414l.707.707zm-.707 7.072l.707-.707a1 1 0 10-1.414-1.414l-.707.707a1 1 0 101.414 1.414zM3 11a1 1 0 100-2H2a1 1 0 100 2h1z" clipRule="evenodd" /></svg>
                  <span className="hidden sm:inline">Light</span>
                </>
              )}
            </button>
            {loggedInAdmin ? (
                <div className="flex items-center space-x-2.5">
                    <NotificationBell />
                    <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100/80 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70">
                        <div className="h-6 w-6 rounded-full bg-indigo-600 text-white text-xs font-semibold flex items-center justify-center uppercase">
                            {loggedInAdmin.username.slice(0, 1)}
                        </div>
                        <span className="text-xs text-slate-700 dark:text-slate-200">
                            <span className="font-semibold">{loggedInAdmin.username}</span>
                            <span className="text-slate-400 dark:text-slate-500 ml-1">({loggedInAdmin.role})</span>
                        </span>
                    </div>
                    <button
                        onClick={handleLogout}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:text-red-600 hover:border-red-200 dark:hover:bg-red-950/40 dark:hover:text-red-400 dark:hover:border-red-900/50 transition-colors"
                    >
                        Logout
                    </button>
                </div>
            ) : loggedInCustomer ? (
                <div className="flex items-center space-x-2.5">
                    <span className="text-xs text-slate-600 dark:text-slate-300 hidden sm:inline">
                        Halo, <span className="font-semibold text-slate-900 dark:text-slate-100">{loggedInCustomer.name.split(' ')[0]}</span>
                    </span>
                    <button
                        onClick={handleLogout}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:text-red-600 transition-colors"
                    >
                        Logout
                    </button>
                </div>
            ) : (
              (route !== 'pay' && route !== 'unpaid-reminder') &&
              <>
                <a
                  href="#admin"
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    route === 'admin'
                      ? 'bg-indigo-600 text-white shadow-saas-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Admin | Reseller
                </a>
                <a
                  href="#login"
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    route === 'login'
                      ? 'bg-emerald-600 text-white shadow-saas-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Customer
                </a>
              </>
            )}
          </div>
        </nav>
      </header>
      <main className={mainClasses}>
        {renderContent()}
      </main>
      {currentUser && (
        <Chatbot
            user={currentUser}
            role={loggedInAdmin ? 'admin' : 'customer'}
            hideFloatingButton={Boolean(loggedInCustomer && isVideoPlayerActive)}
        />
      )}
      {showInstallButton && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-800">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">
                  {installPrompt ? 'Install Aplikasi' : 'Cara Install Aplikasi'}
                </h2>
                <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                  {installPrompt
                    ? 'Install aplikasi ini agar lebih cepat diakses langsung dari layar utama atau desktop.'
                    : 'Untuk iPhone atau Safari, buka menu Share lalu pilih "Add to Home Screen".'}
                </p>
              </div>
              <button
                onClick={handleCloseInstallPopup}
                className="rounded-full p-2 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
                aria-label="Tutup popup install"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </button>
            </div>

            {showManualInstallHint && (
              <div className="mt-4 rounded-xl bg-blue-50 p-4 text-sm text-blue-900 dark:bg-blue-900/30 dark:text-blue-100">
                <p>Buka menu browser, lalu pilih:</p>
                <p className="mt-2 font-medium">Share → Add to Home Screen</p>
              </div>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={handleCloseInstallPopup}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
              >
                Nanti
              </button>
              {installPrompt && (
                <button
                  onClick={handleInstallClick}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Install
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
