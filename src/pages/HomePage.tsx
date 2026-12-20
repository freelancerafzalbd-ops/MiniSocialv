import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarCheck2, Users, Wallet, Coins, Megaphone } from 'lucide-react';
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { api, extractErrorMessage, formatMoney, timeAgo } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { CardSkeleton, SkeletonBlock } from '../components/Skeleton';
import { UserAvatar } from '../components/SafeImage';

interface DashboardData {
  wallet: {
    available_balance: number;
    pending_balance: number;
    total_earned: number;
    today_earnings: number;
  };
  referrals: {
    total_referrals: number;
    total_commission: number;
  };
  checkin_today: boolean;
  recent_transactions: Array<{
    id: number;
    tx_type: string;
    direction: 'credit' | 'debit';
    amount: number;
    status: string;
    description: string;
    created_at: string;
  }>;
  announcements: Array<{ id: number; title: string; body: string; created_at: string }>;
  quick_channels: Array<{ slug: string; title: string; route_key: string; reward_amount: number; category: string }>;
  earning_chart: Array<{ date: string; amount: number }>;
  unread_notifications: number;
}

export const HomePage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/dashboard');
      setData(res.data.data);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleQuickCheckin = async () => {
    setClaiming(true);
    try {
      const res = await api.post('/earn/daily-checkin/claim');
      showToast(res.data.message, 'success');
      await Promise.all([load(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setClaiming(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <SkeletonBlock className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Profile Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-[#2A2E39]">
        <div className="flex items-center gap-3.5 min-w-0">
          <UserAvatar src={user?.avatar_url} name={user?.name || 'Member'} size="lg" />
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold text-white truncate">{user?.name}</h1>
            <div className="text-xs text-[#A0A4AE] flex items-center gap-2 mt-0.5">
              <span>@{user?.username}</span>
              <span aria-hidden="true">·</span>
              <span>Level {user?.level ?? 1}</span>
              <span aria-hidden="true">·</span>
              <span>{user?.role_name}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!data?.checkin_today ? (
            <button
              type="button"
              disabled={claiming}
              onClick={() => void handleQuickCheckin()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#FF334F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#E62944] disabled:opacity-60 transition-colors min-h-[44px] whitespace-nowrap"
            >
              <CalendarCheck2 className="h-4 w-4" />
              <span>{claiming ? 'Claiming...' : 'Claim Daily Check-In'}</span>
            </button>
          ) : (
            <Link
              to="/earn"
              className="inline-flex items-center gap-2 rounded-xl bg-[#1B1D23] border border-[#2A2E39] px-4 py-2.5 text-sm font-medium text-white hover:border-[#FF334F]/50 transition-colors min-h-[44px] whitespace-nowrap"
            >
              <Coins className="h-4 w-4 text-[#FF334F]" />
              <span>Explore Channels</span>
            </Link>
          )}
        </div>
      </div>

      {/* 4 Primary KPIs */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="text-xs text-[#A0A4AE]">Available Balance</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {formatMoney(data?.wallet.available_balance, 2)}
          </div>
          <Link to="/wallet" className="mt-3 inline-flex items-center gap-1 text-xs text-[#FF334F] hover:underline">
            <span>Manage wallet</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="text-xs text-[#A0A4AE]">Pending Earnings</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {formatMoney(data?.wallet.pending_balance, 4)}
          </div>
          <div className="mt-3 text-xs text-[#A0A4AE]">Awaiting review approval</div>
        </div>

        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="text-xs text-[#A0A4AE]">Today’s Earnings</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {formatMoney(data?.wallet.today_earnings, 4)}
          </div>
          <div className="mt-3 text-xs text-[#A0A4AE]">Verified ledger credits</div>
        </div>

        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="text-xs text-[#A0A4AE]">Lifetime Earnings</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {formatMoney(data?.wallet.total_earned, 2)}
          </div>
          <div className="mt-3 text-xs text-[#A0A4AE]">
            {data?.referrals.total_referrals ?? 0} referrals · {formatMoney(data?.referrals.total_commission)}
          </div>
        </div>
      </div>

      {/* Main Split: 7-Day Activity Chart + Quick Earning Shortcuts */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-white">7-Day Earning Activity</h2>
            <span className="text-xs text-[#A0A4AE]">Approved credits (USD)</span>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.earning_chart || []}>
                <XAxis dataKey="date" stroke="#717684" fontSize={12} tickLine={false} axisLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  contentStyle={{ backgroundColor: '#101114', border: '1px solid #2A2E39', borderRadius: 12, fontSize: 12 }}
                />
                <Bar dataKey="amount" fill="#FF334F" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-white">Quick Earn</h2>
            <Link to="/earn" className="text-xs text-[#FF334F] hover:underline">View all 15</Link>
          </div>
          <div className="divide-y divide-[#2A2E39]">
            {(data?.quick_channels || []).map((ch) => (
              <Link
                key={ch.slug}
                to={ch.route_key === 'social' ? '/social' : ch.route_key === 'referrals' ? '/more' : `/earn?tab=${ch.route_key}`}
                className="flex items-center justify-between py-3 hover:text-[#FF334F] transition-colors gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white truncate">{ch.title}</div>
                  <div className="text-xs text-[#A0A4AE]">{ch.category}</div>
                </div>
                <span className="font-mono tabular-nums text-xs text-white shrink-0">
                  {formatMoney(ch.reward_amount, 3)}
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Split: Recent Transactions + Announcements & Referral */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-white">Recent Ledger Activity</h2>
            <Link to="/wallet" className="text-xs text-[#A0A4AE] hover:text-white">Full ledger</Link>
          </div>
          {!data?.recent_transactions.length ? (
            <div className="py-10 text-center text-sm text-[#A0A4AE]">
              No transactions yet. Claim your daily check-in or complete a task to record your first ledger entry.
            </div>
          ) : (
            <div className="divide-y divide-[#2A2E39]">
              {data.recent_transactions.map((tx) => (
                <div key={tx.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm text-white truncate">{tx.description}</div>
                    <div className="text-xs text-[#A0A4AE] flex items-center gap-2 mt-0.5">
                      <span>{tx.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>{timeAgo(tx.created_at)}</span>
                    </div>
                  </div>
                  <span className={`font-mono tabular-nums text-sm font-medium shrink-0 ${tx.direction === 'credit' ? 'text-emerald-400' : 'text-[#A0A4AE]'}`}>
                    {tx.direction === 'credit' ? '+' : '-'}{formatMoney(tx.amount, 4)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <Megaphone className="h-4 w-4 text-[#FF334F]" />
              <span>Announcements</span>
            </div>
            {(data?.announcements || []).map((a) => (
              <div key={a.id} className="pt-2 border-t border-[#2A2E39] first:border-0 first:pt-0">
                <div className="text-sm font-medium text-white">{a.title}</div>
                <p className="mt-1 text-xs text-[#A0A4AE] leading-relaxed">{a.body}</p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <Users className="h-4 w-4 text-[#FF334F]" />
              <span>Referral Program</span>
            </div>
            <p className="mt-2 text-xs text-[#A0A4AE]">Share your code to earn ongoing commissions.</p>
            <div className="mt-3 flex items-center justify-between rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2">
              <span className="font-mono text-sm text-white">{user?.referral_code}</span>
              <Link to="/more" className="text-xs font-medium text-[#FF334F] hover:underline">Share</Link>
            </div>
          </div>

          <Link
            to="/wallet"
            className="flex items-center justify-between rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-4 hover:border-[#FF334F]/50 transition-colors"
          >
            <div className="flex items-center gap-2.5 text-sm font-medium">
              <Wallet className="h-4 w-4 text-[#FF334F]" />
              <span>Withdraw via bKash, Nagad, PayPal, USDT</span>
            </div>
            <ArrowUpRight className="h-4 w-4 text-[#A0A4AE]" />
          </Link>
        </div>
      </div>
    </div>
  );
};
