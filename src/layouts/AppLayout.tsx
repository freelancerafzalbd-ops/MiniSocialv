import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Home, Coins, Users, Wallet, MoreHorizontal, ShieldCheck, LogOut, WifiOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { UserAvatar } from '../components/SafeImage';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/earn', label: 'Earn', icon: Coins, end: false },
  { to: '/social', label: 'Social', icon: Users, end: false },
  { to: '/wallet', label: 'Wallet', icon: Wallet, end: false },
  { to: '/more', label: 'More', icon: MoreHorizontal, end: false },
];

export const AppLayout: React.FC = () => {
  const { user, settings, logout } = useAuth();
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();

  const isAdmin = user && ['super_admin', 'admin', 'moderator'].includes(user.role_slug);

  const handleLogout = async () => {
    await logout();
    navigate('/auth');
  };

  return (
    <div className="min-h-screen bg-[#101114] text-white flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 bg-[#14161B] border-r border-[#2A2E39] z-30">
        <div className="h-16 flex items-center px-6 border-b border-[#2A2E39]">
          <NavLink to="/" className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 flex items-center gap-2.5">
            <img src="/icon.svg" alt="MiniSocial" className="h-7 w-7 rounded-lg" />
            <span>{settings?.site_name || 'MiniSocial'}</span>
          </NavLink>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#FF334F] text-white'
                    : 'text-[#A0A4AE] hover:text-white hover:bg-[#1B1D23]'
                }`
              }
            >
              <Icon className="h-4.5 w-4.5 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}

          {isAdmin && (
            <div className="pt-4 mt-4 border-t border-[#2A2E39]">
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#1B1D23] text-white border border-[#2A2E39]'
                      : 'text-[#A0A4AE] hover:text-white hover:bg-[#1B1D23]'
                  }`
                }
              >
                <ShieldCheck className="h-4.5 w-4.5 text-[#FF334F] shrink-0" />
                <span>Admin Panel</span>
              </NavLink>
            </div>
          )}
        </nav>

        <div className="p-4 border-t border-[#2A2E39] space-y-3">
          <PWAInstallButton />
          {user && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar src={user.avatar_url} name={user.name} size="sm" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white truncate">{user.name}</div>
                  <div className="text-xs text-[#A0A4AE] truncate">@{user.username}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="p-2 text-[#A0A4AE] hover:text-[#FF334F] transition-colors rounded-lg hover:bg-[#1B1D23]"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Viewport */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Compact Top Bar (mobile & tablet + slim desktop bar) */}
        <header className="sticky top-0 z-20 h-14 bg-[#101114]/90 backdrop-blur-md border-b border-[#2A2E39] px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 lg:hidden min-w-0">
            <img src="/icon.svg" alt="MiniSocial" className="h-6 w-6 rounded-md shrink-0" />
            <span className="font-display font-bold text-base tracking-tight text-white whitespace-nowrap truncate">
              {settings?.site_name || 'MiniSocial'}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-6 text-sm text-[#A0A4AE]">
            <span className="whitespace-nowrap shrink-0">Welcome back, <strong className="text-white font-medium">{user?.name || 'Member'}</strong></span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton compact />
            </div>
            {user && (
              <NavLink
                to="/wallet"
                className="px-3 py-1.5 rounded-xl bg-[#1B1D23] border border-[#2A2E39] text-xs font-mono tabular-nums text-white hover:border-[#FF334F]/50 transition-colors whitespace-nowrap shrink-0"
              >
                ${Number(user.available_balance || 0).toFixed(2)}
              </NavLink>
            )}
          </div>
        </header>

        {/* Offline Banner */}
        {!isOnline && (
          <div className="bg-amber-600/20 border-b border-amber-500/40 px-4 py-2 flex items-center gap-2 text-xs text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>You are offline. Financial actions and reward claims are disabled until reconnected.</span>
          </div>
        )}

        {/* Main Content */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          <Outlet />
        </main>

        {/* Mobile Fixed Bottom Navigation (5 required tabs) */}
        <nav
          aria-label="Primary navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-16 pb-safe bg-[#14161B]/95 backdrop-blur-md border-t border-[#2A2E39] grid grid-cols-5 items-center"
        >
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center h-full min-h-[44px] transition-colors ${
                  isActive ? 'text-[#FF334F]' : 'text-[#A0A4AE] hover:text-white'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span className="text-[11px] font-medium mt-1 whitespace-nowrap">{label}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
};
