import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download } from 'lucide-react';
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { api, extractErrorMessage, formatMoney, timeAgo } from '../services/api';
import { useToast } from '../context/ToastContext';

type AdminTab =
  | 'overview'
  | 'users'
  | 'roles'
  | 'channels'
  | 'jobs'
  | 'ptc'
  | 'links'
  | 'surveys'
  | 'social-tasks'
  | 'social-rewards'
  | 'moderation'
  | 'finance'
  | 'settings'
  | 'tickets'
  | 'audit';

const ADMIN_TABS: Array<{ key: AdminTab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'users', label: 'Users' },
  { key: 'roles', label: 'Roles' },
  { key: 'channels', label: '15 Channels' },
  { key: 'jobs', label: 'Micro Jobs' },
  { key: 'ptc', label: 'PTC Ads' },
  { key: 'links', label: 'Short Links' },
  { key: 'surveys', label: 'Surveys' },
  { key: 'social-tasks', label: 'Social Tasks' },
  { key: 'social-rewards', label: 'Social Rewards' },
  { key: 'moderation', label: 'Moderation' },
  { key: 'finance', label: 'Wallet & Payments' },
  { key: 'settings', label: 'Settings & PWA' },
  { key: 'tickets', label: 'Support' },
  { key: 'audit', label: 'Security Logs' },
];

export const AdminPage: React.FC = () => {
  const { showToast } = useToast();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);

  // Forms
  const [newJobTitle, setNewJobTitle] = useState('');
  const [newJobReward, setNewJobReward] = useState('0.25');
  const [newJobInst, setNewJobInst] = useState('');
  const [newPtcTitle, setNewPtcTitle] = useState('');
  const [newPtcUrl, setNewPtcUrl] = useState('');
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [newStTitle, setNewStTitle] = useState('');
  const [newStUrl, setNewStUrl] = useState('');
  const [newStPlatform, setNewStPlatform] = useState('facebook');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const endpointMap: Record<AdminTab, string> = {
        overview: '/admin/overview',
        users: '/admin/users',
        roles: '/admin/roles',
        channels: '/admin/channels',
        jobs: '/admin/micro-jobs',
        ptc: '/admin/ptc-ads',
        links: '/admin/short-links',
        surveys: '/admin/surveys',
        'social-tasks': '/admin/social-tasks',
        'social-rewards': '/admin/social-rewards',
        moderation: '/admin/moderation',
        finance: '/admin/finance',
        settings: '/admin/settings',
        tickets: '/admin/tickets',
        audit: '/admin/audit-logs',
      };
      const res = await api.get(endpointMap[tab]);
      setData({ [tab]: res.data.data });
      if (tab === 'settings') {
        const draft: Record<string, string> = {};
        for (const row of res.data.data as Array<{ key: string; value: string }>) {
          draft[row.key] = row.value;
        }
        setSettingsDraft(draft);
      }
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [tab, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    try {
      await fn();
      showToast(okMsg, 'success');
      await load();
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const payload = data[tab] as Record<string, unknown> & Array<Record<string, unknown>> | undefined;

  return (
    <div className="min-h-screen bg-[#101114] text-white flex flex-col lg:flex-row">
      {/* Admin Sidebar */}
      <aside className="lg:w-60 bg-[#14161B] border-b lg:border-b-0 lg:border-r border-[#2A2E39] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="font-display font-bold text-base text-white">Super Admin</span>
          <Link to="/" className="inline-flex items-center gap-1 text-xs text-[#A0A4AE] hover:text-white">
            <ArrowLeft className="h-3.5 w-3.5" /> App
          </Link>
        </div>
        <div className="flex lg:flex-col gap-1 overflow-x-auto pb-1">
          {ADMIN_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`px-3 py-2 rounded-xl text-xs font-medium text-left whitespace-nowrap shrink-0 transition-colors ${
                tab === t.key ? 'bg-[#FF334F] text-white' : 'text-[#A0A4AE] hover:text-white hover:bg-[#1B1D23]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </aside>

      {/* Admin Content */}
      <main className="flex-1 p-5 lg:p-8 max-w-6xl w-full space-y-6">
        <div className="flex items-center justify-between border-b border-[#2A2E39] pb-4">
          <h1 className="font-display text-2xl font-bold text-white">
            {ADMIN_TABS.find((t) => t.key === tab)?.label}
          </h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void api
                  .get('/admin/reports/csv/earnings', { responseType: 'blob' })
                  .then((res) => {
                    const url = URL.createObjectURL(res.data as Blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'minisocial_earnings_report.csv';
                    a.click();
                    URL.revokeObjectURL(url);
                  })
                  .catch((err) => showToast(extractErrorMessage(err), 'error'));
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1B1D23] border border-[#2A2E39] text-xs text-[#A0A4AE] hover:text-white"
            >
              <Download className="h-3.5 w-3.5" /> Earnings CSV
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-[#A0A4AE]">Loading module data...</div>
        ) : tab === 'overview' && payload ? (
          <div className="space-y-6">
            {(() => {
              const ov = payload as unknown as {
                metrics: Record<string, number>;
                analytics: Array<{ date: string; deposits: number; withdrawals: number; earnings: number }>;
              };
              const m = ov.metrics;
              return (
                <>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[
                      ['Total Users', m.total_users, `${m.active_users} active`],
                      ['Approved Deposits', formatMoney(m.total_deposits), 'Verified ledger'],
                      ['Approved Withdrawals', formatMoney(m.total_withdrawals), 'Completed payouts'],
                      ['Total Member Earnings', formatMoney(m.total_earnings), `${m.pending_submissions} pending reviews`],
                    ].map(([label, val, sub]) => (
                      <div key={String(label)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
                        <div className="text-xs text-[#A0A4AE]">{label}</div>
                        <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-white">{val}</div>
                        <div className="mt-1 text-xs text-[#717684]">{sub}</div>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
                    <h2 className="text-sm font-semibold text-white mb-4">7-Day Platform Revenue Flow</h2>
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={ov.analytics}>
                          <XAxis dataKey="date" stroke="#717684" fontSize={12} />
                          <Tooltip contentStyle={{ backgroundColor: '#101114', border: '1px solid #2A2E39', borderRadius: 12 }} />
                          <Legend />
                          <Bar dataKey="deposits" fill="#10B981" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="withdrawals" fill="#FF334F" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="earnings" fill="#A0A4AE" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        ) : tab === 'users' && Array.isArray(payload) ? (
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] overflow-x-auto">
            <table className="w-full text-xs min-w-[700px]">
              <thead className="border-b border-[#2A2E39] text-[#A0A4AE] text-left">
                <tr>
                  <th className="p-3">Member</th>
                  <th className="p-3">Role</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Balance</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39]">
                {payload.map((u) => (
                  <tr key={String(u.id)}>
                    <td className="p-3">
                      <div className="text-white font-medium">{String(u.name)}</div>
                      <div className="text-[#717684]">@{String(u.username)} · {String(u.email)}</div>
                    </td>
                    <td className="p-3 text-[#A0A4AE]">{String(u.role_name)}</td>
                    <td className="p-3 text-[#A0A4AE] capitalize">{String(u.status)}</td>
                    <td className="p-3 text-right font-mono text-white">{formatMoney(Number(u.available_balance))}</td>
                    <td className="p-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() =>
                          void act(
                            () => api.put(`/admin/users/${u.id}`, { status: u.status === 'active' ? 'suspended' : 'active' }),
                            'User status updated.'
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-[#23262F] text-white hover:bg-[#FF334F]"
                      >
                        {u.status === 'active' ? 'Suspend' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === 'channels' && Array.isArray(payload) ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {payload.map((ch) => (
              <div key={String(ch.id)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-white">{String(ch.title)}</div>
                    <div className="text-xs text-[#A0A4AE]">{String(ch.category)} · Limit {String(ch.daily_limit)}/day</div>
                  </div>
                  <span className="font-mono text-xs text-[#FF334F]">{formatMoney(Number(ch.reward_amount), 3)}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void act(
                      () => api.put(`/admin/channels/${ch.id}`, { ...ch, is_enabled: ch.is_enabled ? 0 : 1 }),
                      `Channel ${ch.is_enabled ? 'paused' : 'enabled'}.`
                    )
                  }
                  className={`w-full py-2 rounded-xl text-xs font-medium ${ch.is_enabled ? 'bg-[#23262F] text-white' : 'bg-[#FF334F] text-white'}`}
                >
                  {ch.is_enabled ? 'Enabled — Pause' : 'Paused — Enable'}
                </button>
              </div>
            ))}
          </div>
        ) : tab === 'jobs' && payload ? (
          <div className="space-y-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(
                  () =>
                    api.post('/admin/micro-jobs', {
                      title: newJobTitle,
                      reward_amount: Number(newJobReward),
                      instructions: newJobInst,
                      description: newJobInst.slice(0, 140),
                    }),
                  'Micro job created.'
                ).then(() => { setNewJobTitle(''); setNewJobInst(''); });
              }}
              className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 grid sm:grid-cols-4 gap-3"
            >
              <input value={newJobTitle} onChange={(e) => setNewJobTitle(e.target.value)} placeholder="Job title" required className="sm:col-span-2 rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <input type="number" step="0.01" value={newJobReward} onChange={(e) => setNewJobReward(e.target.value)} placeholder="Reward" required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs font-mono text-white" />
              <button type="submit" className="rounded-xl bg-[#FF334F] text-xs font-semibold text-white py-2">Create Job</button>
              <input value={newJobInst} onChange={(e) => setNewJobInst(e.target.value)} placeholder="Instructions & proof hint" required className="sm:col-span-4 rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
            </form>

            <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">Pending Submissions</h3>
              {((payload as unknown as { submissions: Array<Record<string, unknown>> }).submissions || []).map((s) => (
                <div key={String(s.id)} className="pt-3 border-t border-[#2A2E39] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="text-white font-medium">{String(s.job_title)} — @{String(s.username)}</div>
                    <div className="text-[#A0A4AE] mt-0.5">{String(s.proof_text)} · {String(s.status)}</div>
                  </div>
                  {s.status === 'pending' && (
                    <div className="flex gap-2 shrink-0">
                      <button type="button" onClick={() => void act(() => api.post(`/admin/micro-jobs/submissions/${s.id}/review`, { action: 'approve' }), 'Approved & credited.')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white">Approve</button>
                      <button type="button" onClick={() => void act(() => api.post(`/admin/micro-jobs/submissions/${s.id}/review`, { action: 'reject' }), 'Rejected.')} className="px-3 py-1.5 rounded-lg bg-[#23262F] text-white">Reject</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'ptc' && Array.isArray(payload) ? (
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api.post('/admin/ptc-ads', { title: newPtcTitle, target_url: newPtcUrl, description: 'Sponsored listing' }), 'PTC ad created.').then(() => { setNewPtcTitle(''); setNewPtcUrl(''); });
              }}
              className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 grid sm:grid-cols-3 gap-3"
            >
              <input value={newPtcTitle} onChange={(e) => setNewPtcTitle(e.target.value)} placeholder="Ad title" required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <input value={newPtcUrl} onChange={(e) => setNewPtcUrl(e.target.value)} placeholder="https://..." required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <button type="submit" className="rounded-xl bg-[#FF334F] text-xs font-semibold text-white py-2">Add PTC Ad</button>
            </form>
            <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] divide-y divide-[#2A2E39]">
              {payload.map((ad) => (
                <div key={String(ad.id)} className="p-4 flex items-center justify-between text-xs gap-3">
                  <div>
                    <div className="text-white font-medium">{String(ad.title)}</div>
                    <div className="text-[#A0A4AE]">{String(ad.status)} · {String(ad.clicks_count)}/{String(ad.total_views_bought)} views</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void act(() => api.put(`/admin/ptc-ads/${ad.id}`, { status: ad.status === 'active' ? 'paused' : 'active' }), 'Updated.')}
                    className="px-3 py-1.5 rounded-lg bg-[#23262F] text-white"
                  >
                    {ad.status === 'active' ? 'Pause' : 'Approve / Activate'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'links' && Array.isArray(payload) ? (
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api.post('/admin/short-links', { title: newLinkTitle, target_url: newLinkUrl }), 'Short link added.').then(() => { setNewLinkTitle(''); setNewLinkUrl(''); });
              }}
              className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 grid sm:grid-cols-3 gap-3"
            >
              <input value={newLinkTitle} onChange={(e) => setNewLinkTitle(e.target.value)} placeholder="Short link title" required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <input value={newLinkUrl} onChange={(e) => setNewLinkUrl(e.target.value)} placeholder="https://..." required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <button type="submit" className="rounded-xl bg-[#FF334F] text-xs font-semibold text-white py-2">Add Link</button>
            </form>
            <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] divide-y divide-[#2A2E39]">
              {payload.map((l) => (
                <div key={String(l.id)} className="p-4 flex items-center justify-between text-xs">
                  <div>
                    <div className="text-white font-medium">{String(l.title)}</div>
                    <div className="text-[#A0A4AE]">{String(l.total_completions)} completions · {String(l.status)}</div>
                  </div>
                  <button type="button" onClick={() => void act(() => api.put(`/admin/short-links/${l.id}`, { status: l.status === 'active' ? 'paused' : 'active' }), 'Updated.')} className="px-3 py-1.5 rounded-lg bg-[#23262F] text-white">
                    {l.status === 'active' ? 'Pause' : 'Enable'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'social-tasks' && payload ? (
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(
                  () => api.post('/admin/social-tasks', { platform: newStPlatform, title: newStTitle, target_url: newStUrl, instructions: 'Complete action and attach proof screenshot.' }),
                  'Social task created.'
                ).then(() => { setNewStTitle(''); setNewStUrl(''); });
              }}
              className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 grid sm:grid-cols-4 gap-3"
            >
              <select value={newStPlatform} onChange={(e) => setNewStPlatform(e.target.value)} className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white">
                <option value="facebook">Facebook</option>
                <option value="youtube">YouTube</option>
                <option value="instagram">Instagram</option>
                <option value="tiktok">TikTok</option>
              </select>
              <input value={newStTitle} onChange={(e) => setNewStTitle(e.target.value)} placeholder="Task title" required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <input value={newStUrl} onChange={(e) => setNewStUrl(e.target.value)} placeholder="https://..." required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <button type="submit" className="rounded-xl bg-[#FF334F] text-xs font-semibold text-white py-2">Create Task</button>
            </form>
            <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">Evidence Queue</h3>
              {((payload as unknown as { submissions: Array<Record<string, unknown>> }).submissions || []).map((s) => (
                <div key={String(s.id)} className="pt-3 border-t border-[#2A2E39] flex items-center justify-between text-xs gap-3">
                  <div>
                    <div className="text-white font-medium">{String(s.platform)} · {String(s.task_title)} (@{String(s.account_handle)})</div>
                    <div className="text-[#A0A4AE]">{String(s.status)}</div>
                  </div>
                  {s.status === 'pending' && (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void act(() => api.post(`/admin/social-tasks/submissions/${s.id}/review`, { action: 'approve' }), 'Approved.')} className="px-3 py-1 rounded-lg bg-emerald-600 text-white">Approve</button>
                      <button type="button" onClick={() => void act(() => api.post(`/admin/social-tasks/submissions/${s.id}/review`, { action: 'reject' }), 'Rejected.')} className="px-3 py-1 rounded-lg bg-[#23262F] text-white">Reject</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'social-rewards' && payload ? (
          <div className="grid sm:grid-cols-3 gap-4">
            {((payload as unknown as { rules: Array<Record<string, unknown>> }).rules || []).map((r) => (
              <div key={String(r.action_type)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-base font-semibold text-white capitalize">{String(r.action_type)}</span>
                  <span className="font-mono text-xs text-[#FF334F]">{formatMoney(Number(r.reward_amount), 4)}</span>
                </div>
                <div className="text-xs text-[#A0A4AE]">
                  Budget: {formatMoney(Number(r.budget_spent), 2)} / {formatMoney(Number(r.campaign_budget), 2)} · Limit {String(r.daily_limit)}/day
                </div>
                <button
                  type="button"
                  onClick={() => void act(() => api.put(`/admin/social-rewards/${r.action_type}`, { ...r, is_enabled: r.is_enabled ? 0 : 1 }), 'Rule updated.')}
                  className={`w-full py-2 rounded-xl text-xs font-medium ${r.is_enabled ? 'bg-[#23262F] text-white' : 'bg-[#FF334F] text-white'}`}
                >
                  {r.is_enabled ? 'Disable Rule' : 'Enable Rule'}
                </button>
              </div>
            ))}
          </div>
        ) : tab === 'finance' && payload ? (
          <div className="space-y-6">
            {(() => {
              const fin = payload as unknown as {
                deposits: Array<Record<string, unknown>>;
                withdrawals: Array<Record<string, unknown>>;
              };
              return (
                <>
                  <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-white">Deposit Requests</h3>
                    {fin.deposits.length === 0 ? (
                      <p className="text-xs text-[#A0A4AE]">No deposits yet.</p>
                    ) : (
                      fin.deposits.map((d) => (
                        <div key={String(d.id)} className="pt-3 border-t border-[#2A2E39] flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div>
                            <div className="text-white font-medium">@{String(d.username)} · {String(d.method_slug).toUpperCase()} {formatMoney(Number(d.amount), 2)}</div>
                            <div className="text-[#A0A4AE]">Ref: {String(d.tx_reference)} · {String(d.status)}</div>
                          </div>
                          {d.status === 'pending' && (
                            <div className="flex gap-2">
                              <button type="button" onClick={() => void act(() => api.post(`/admin/deposits/${d.id}/review`, { action: 'approve' }), 'Deposit credited.')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white">Approve</button>
                              <button type="button" onClick={() => void act(() => api.post(`/admin/deposits/${d.id}/review`, { action: 'reject' }), 'Deposit rejected.')} className="px-3 py-1.5 rounded-lg bg-[#23262F] text-white">Reject</button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-white">Withdrawal Requests</h3>
                    {fin.withdrawals.length === 0 ? (
                      <p className="text-xs text-[#A0A4AE]">No withdrawals yet.</p>
                    ) : (
                      fin.withdrawals.map((w) => (
                        <div key={String(w.id)} className="pt-3 border-t border-[#2A2E39] flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div>
                            <div className="text-white font-medium">@{String(w.username)} · {String(w.method_slug).toUpperCase()} net {formatMoney(Number(w.net_amount), 2)}</div>
                            <div className="text-[#A0A4AE]">To: {String(w.destination_account)} · {String(w.status)}</div>
                          </div>
                          {w.status === 'pending' && (
                            <div className="flex gap-2">
                              <button type="button" onClick={() => void act(() => api.post(`/admin/withdrawals/${w.id}/review`, { action: 'approve' }), 'Marked paid.')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white">Mark Paid</button>
                              <button type="button" onClick={() => void act(() => api.post(`/admin/withdrawals/${w.id}/review`, { action: 'reject' }), 'Rejected & refunded.')} className="px-3 py-1.5 rounded-lg bg-[#23262F] text-white">Reject & Refund</button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        ) : tab === 'settings' ? (
          <div className="space-y-6 max-w-3xl">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api.put('/admin/settings', { settings: settingsDraft }), 'Settings saved.');
              }}
              className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4"
            >
              <h3 className="text-sm font-semibold text-white">Platform, Referral, Google OAuth & PWA Settings</h3>
              <div className="grid sm:grid-cols-2 gap-4">
                {Object.entries(settingsDraft).map(([key, val]) => (
                  <div key={key}>
                    <label className="block text-[11px] text-[#A0A4AE] mb-1">{key}</label>
                    <input
                      value={val}
                      onChange={(e) => setSettingsDraft((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white"
                    />
                  </div>
                ))}
              </div>
              <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#FF334F] text-xs font-semibold text-white">Save All Settings</button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api.post('/admin/announcements', { title: annTitle, body: annBody, notify_all: true }), 'Announcement broadcast.').then(() => { setAnnTitle(''); setAnnBody(''); });
              }}
              className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-3"
            >
              <h3 className="text-sm font-semibold text-white">Broadcast Announcement</h3>
              <input value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Headline" required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <textarea value={annBody} onChange={(e) => setAnnBody(e.target.value)} placeholder="Message..." rows={3} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-xs text-white" />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#FF334F] text-xs font-semibold text-white">Publish & Notify Members</button>
            </form>
          </div>
        ) : tab === 'moderation' && payload ? (
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Recent Community Posts</h3>
            {((payload as unknown as { posts: Array<Record<string, unknown>> }).posts || []).map((p) => (
              <div key={String(p.id)} className="pt-3 border-t border-[#2A2E39] flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="text-white truncate">@{String(p.username)}: {String(p.content)}</div>
                  <div className="text-[#A0A4AE]">{String(p.status)} · {timeAgo(String(p.created_at))}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void act(() => api.put(`/admin/moderation/post/${p.id}`, { status: p.status === 'active' ? 'hidden' : 'active' }), 'Moderation updated.')}
                  className="px-3 py-1.5 rounded-lg bg-[#23262F] text-white shrink-0"
                >
                  {p.status === 'active' ? 'Hide' : 'Restore'}
                </button>
              </div>
            ))}
          </div>
        ) : tab === 'tickets' && Array.isArray(payload) ? (
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] divide-y divide-[#2A2E39]">
            {payload.length === 0 ? (
              <p className="p-6 text-xs text-[#A0A4AE]">No support tickets yet.</p>
            ) : (
              payload.map((t) => (
                <div key={String(t.id)} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="text-white font-medium">{String(t.subject)} (@{String(t.username)})</div>
                    <div className="text-[#A0A4AE] mt-0.5">{String(t.message)} · {String(t.status)}</div>
                  </div>
                  {t.status !== 'resolved' && (
                    <button
                      type="button"
                      onClick={() => void act(() => api.put(`/admin/tickets/${t.id}`, { status: 'resolved', admin_reply: 'Reviewed and resolved by support team.' }), 'Ticket resolved.')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        ) : tab === 'roles' && payload ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {((payload as unknown as { roles: Array<Record<string, unknown>> }).roles || []).map((r) => (
              <div key={String(r.id)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
                <div className="text-sm font-semibold text-white">{String(r.name)}</div>
                <div className="text-xs text-[#A0A4AE] mt-1">{String(r.description)}</div>
              </div>
            ))}
          </div>
        ) : tab === 'surveys' && payload ? (
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Survey Submissions</h3>
            {((payload as unknown as { submissions: Array<Record<string, unknown>> }).submissions || []).map((s) => (
              <div key={String(s.id)} className="pt-3 border-t border-[#2A2E39] flex items-center justify-between text-xs">
                <div>
                  <div className="text-white">{String(s.survey_title)} — @{String(s.username)}</div>
                  <div className="text-[#A0A4AE]">{String(s.status)}</div>
                </div>
                {s.status === 'pending' && (
                  <button type="button" onClick={() => void act(() => api.post(`/admin/surveys/submissions/${s.id}/review`, { action: 'approve' }), 'Approved.')} className="px-3 py-1 rounded-lg bg-emerald-600 text-white">Approve</button>
                )}
              </div>
            ))}
          </div>
        ) : (
          /* Security Audit Logs */
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] overflow-x-auto">
            <table className="w-full text-xs min-w-[600px]">
              <thead className="border-b border-[#2A2E39] text-[#A0A4AE] text-left">
                <tr>
                  <th className="p-3">Time</th>
                  <th className="p-3">Actor</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39]">
                {(Array.isArray(payload) ? payload : []).map((log) => (
                  <tr key={String(log.id)}>
                    <td className="p-3 font-mono text-[#A0A4AE]">{timeAgo(String(log.created_at))}</td>
                    <td className="p-3 text-white">{String(log.actor_username || 'system')}</td>
                    <td className="p-3 font-mono text-[#FF334F]">{String(log.action)}</td>
                    <td className="p-3 font-mono text-[#A0A4AE]">{String(log.ip_address || '-')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
};
