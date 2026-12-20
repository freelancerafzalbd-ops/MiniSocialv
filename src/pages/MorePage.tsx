import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Copy, ShieldCheck, LogOut, Bell, LifeBuoy, Camera } from 'lucide-react';
import { api, extractErrorMessage, formatMoney, timeAgo } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { UserAvatar } from '../components/SafeImage';
import { PWAInstallButton } from '../components/PWAInstallButton';

export const MorePage: React.FC = () => {
  const { user, refreshUser, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const avatarRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<'profile' | 'referrals' | 'notifications' | 'support'>('profile');
  const [name, setName] = useState(user?.name || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [country, setCountry] = useState(user?.country || '');
  const [website, setWebsite] = useState(user?.website || '');

  const [referrals, setReferrals] = useState<{
    referral_code: string;
    commission_percent: number;
    signup_bonus: number;
    stats: { total_referred: number; total_commission: number };
    referred_users: Array<Record<string, unknown>>;
  } | null>(null);
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');

  const isAdmin = user && ['super_admin', 'admin', 'moderator'].includes(user.role_slug);

  const loadSection = useCallback(async () => {
    try {
      if (tab === 'referrals') {
        const res = await api.get('/referrals');
        setReferrals(res.data.data);
      } else if (tab === 'notifications') {
        const res = await api.get('/notifications');
        setNotifications(res.data.data || []);
      } else if (tab === 'support') {
        const res = await api.get('/support/tickets');
        setTickets(res.data.data || []);
      }
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  }, [tab, showToast]);

  useEffect(() => {
    void loadSection();
  }, [loadSection]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.put('/auth/profile', { name, bio, country, website });
      await refreshUser();
      showToast('Profile saved.', 'success');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('avatar', file);
      await api.post('/profile/avatar', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      await refreshUser();
      showToast('Avatar updated.', 'success');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const copyRefUrl = () => {
    const url = `${window.location.origin}/auth?ref=${user?.referral_code || ''}`;
    void navigator.clipboard.writeText(url);
    showToast('Referral URL copied.', 'success');
  };

  const handleMarkAllRead = async () => {
    await api.post('/notifications/read-all');
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    showToast('All notifications marked read.', 'success');
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/support/tickets', { subject: ticketSubject, category: 'general', message: ticketMessage });
      showToast('Support ticket opened.', 'success');
      setTicketSubject('');
      setTicketMessage('');
      await loadSection();
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="font-display text-2xl font-bold text-white">Account & More</h1>
        <div className="flex items-center gap-2">
          <PWAInstallButton compact />
          {isAdmin && (
            <Link to="/admin" className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1B1D23] border border-[#FF334F]/50 text-xs font-medium text-white hover:bg-[#23262F]">
              <ShieldCheck className="h-4 w-4 text-[#FF334F]" />
              <span>Admin Panel</span>
            </Link>
          )}
          <button
            type="button"
            onClick={async () => { await logout(); navigate('/auth'); }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1B1D23] border border-[#2A2E39] text-xs text-[#A0A4AE] hover:text-white"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {[
          { key: 'profile', label: 'Profile' },
          { key: 'referrals', label: 'Referrals' },
          { key: 'notifications', label: 'Notifications' },
          { key: 'support', label: 'Support Tickets' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key as typeof tab)}
            className={`px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap min-h-[40px] ${
              tab === item.key ? 'bg-[#FF334F] text-white' : 'bg-[#1B1D23] border border-[#2A2E39] text-[#A0A4AE] hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'profile' ? (
        <form onSubmit={(e) => void handleSaveProfile(e)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-5 max-w-2xl">
          <div className="flex items-center gap-4">
            <div className="relative">
              <UserAvatar src={user?.avatar_url} name={user?.name || 'Member'} size="lg" />
              <button
                type="button"
                onClick={() => avatarRef.current?.click()}
                className="absolute -bottom-1 -right-1 h-7 w-7 rounded-full bg-[#FF334F] text-white flex items-center justify-center"
                aria-label="Upload avatar"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
              <input ref={avatarRef} type="file" accept="image/*" className="hidden" onChange={(e) => void handleAvatarUpload(e)} />
            </div>
            <div>
              <div className="text-base font-semibold text-white">{user?.name}</div>
              <div className="text-xs text-[#A0A4AE]">@{user?.username} · {user?.email}</div>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Full Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
            </div>
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Country</label>
              <input value={country} onChange={(e) => setCountry(e.target.value)} className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#A0A4AE] mb-1.5">Bio</label>
            <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={3} className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
          </div>

          <div>
            <label className="block text-xs text-[#A0A4AE] mb-1.5">Website</label>
            <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://..." className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
          </div>

          <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#FF334F] text-sm font-semibold text-white hover:bg-[#E62944]">Save Profile</button>
        </form>
      ) : tab === 'referrals' ? (
        <div className="space-y-5 max-w-3xl">
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4">
            <h2 className="text-base font-semibold text-white">Your Referral Link</h2>
            <p className="text-xs text-[#A0A4AE]">
              Earn {referrals?.commission_percent ?? 10}% commission on referred members’ verified earnings plus ${referrals?.signup_bonus ?? 0.25} signup bonus.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1 rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 font-mono text-xs text-white truncate">
                {`${window.location.origin}/auth?ref=${user?.referral_code || ''}`}
              </div>
              <button type="button" onClick={copyRefUrl} className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FF334F] text-xs font-semibold text-white hover:bg-[#E62944]">
                <Copy className="h-4 w-4" />
                <span>Copy Link</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-4 pt-3 border-t border-[#2A2E39]">
              <div>
                <div className="text-xs text-[#A0A4AE]">Referred Users</div>
                <div className="mt-1 font-mono tabular-nums text-xl font-bold text-white">{referrals?.stats.total_referred ?? 0}</div>
              </div>
              <div>
                <div className="text-xs text-[#A0A4AE]">Commission Earned</div>
                <div className="mt-1 font-mono tabular-nums text-xl font-bold text-emerald-400">{formatMoney(referrals?.stats.total_commission, 4)}</div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
            <h3 className="text-sm font-semibold text-white mb-3">Referred Members</h3>
            {!referrals?.referred_users.length ? (
              <p className="text-xs text-[#A0A4AE]">No members referred yet.</p>
            ) : (
              <div className="divide-y divide-[#2A2E39]">
                {referrals.referred_users.map((r) => (
                  <div key={String(r.id)} className="py-3 flex items-center justify-between text-sm">
                    <div>
                      <div className="text-white font-medium">{String(r.name)}</div>
                      <div className="text-xs text-[#A0A4AE]">@{String(r.username)} · Joined {timeAgo(String(r.created_at))}</div>
                    </div>
                    <span className="font-mono text-xs text-emerald-400">{formatMoney(Number(r.commission_earned), 4)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : tab === 'notifications' ? (
        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 max-w-2xl space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white flex items-center gap-2"><Bell className="h-4 w-4 text-[#FF334F]" /> Notifications</h2>
            <button type="button" onClick={() => void handleMarkAllRead()} className="text-xs text-[#FF334F] hover:underline">Mark all read</button>
          </div>
          {notifications.length === 0 ? (
            <p className="text-xs text-[#A0A4AE] py-6 text-center">No notifications yet.</p>
          ) : (
            <div className="divide-y divide-[#2A2E39]">
              {notifications.map((n) => (
                <div key={String(n.id)} className="py-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className={`font-medium ${n.is_read ? 'text-[#A0A4AE]' : 'text-white'}`}>{String(n.title)}</span>
                    <span className="text-xs text-[#717684]">{timeAgo(String(n.created_at))}</span>
                  </div>
                  <p className="text-xs text-[#A0A4AE] mt-1">{String(n.body)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="grid lg:grid-cols-2 gap-6">
          <form onSubmit={(e) => void handleCreateTicket(e)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4 h-fit">
            <h2 className="text-base font-semibold text-white flex items-center gap-2"><LifeBuoy className="h-4 w-4 text-[#FF334F]" /> Open Support Ticket</h2>
            <input value={ticketSubject} onChange={(e) => setTicketSubject(e.target.value)} placeholder="Subject" required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
            <textarea value={ticketMessage} onChange={(e) => setTicketMessage(e.target.value)} placeholder="Describe your issue..." rows={4} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
            <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#FF334F] text-xs font-semibold text-white">Submit Ticket</button>
          </form>

          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-3">
            <h3 className="text-base font-semibold text-white">Your Tickets</h3>
            {tickets.length === 0 ? (
              <p className="text-xs text-[#A0A4AE]">No tickets opened.</p>
            ) : (
              <div className="divide-y divide-[#2A2E39]">
                {tickets.map((t) => (
                  <div key={String(t.id)} className="py-3 space-y-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium text-white">{String(t.subject)}</span>
                      <span className="text-xs text-[#A0A4AE] capitalize">{String(t.status)}</span>
                    </div>
                    <p className="text-xs text-[#A0A4AE]">{String(t.message)}</p>
                    {Boolean(t.admin_reply) && (
                      <p className="text-xs text-emerald-400 pt-1">Admin reply: {String(t.admin_reply)}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
