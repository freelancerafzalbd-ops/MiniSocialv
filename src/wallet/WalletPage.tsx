import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Upload } from 'lucide-react';
import { api, extractErrorMessage, formatMoney, timeAgo } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { CardSkeleton } from '../components/Skeleton';
import type { PaymentMethod, WalletTransaction } from '../types';

export const WalletPage: React.FC = () => {
  const { refreshUser } = useAuth();
  const { showToast } = useToast();
  const isOnline = useOnlineStatus();

  const [tab, setTab] = useState<'ledger' | 'deposit' | 'withdraw'>('ledger');
  const [wallet, setWallet] = useState<{
    available_balance: number;
    pending_balance: number;
    total_earned: number;
    total_deposited: number;
    total_withdrawn: number;
  } | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [deposits, setDeposits] = useState<Array<Record<string, unknown>>>([]);
  const [withdrawals, setWithdrawals] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  // Deposit form
  const [depMethod, setDepMethod] = useState('bkash');
  const [depAmount, setDepAmount] = useState('');
  const [depSender, setDepSender] = useState('');
  const [depRef, setDepRef] = useState('');
  const [depProof, setDepProof] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Withdraw form
  const [wdrMethod, setWdrMethod] = useState('bkash');
  const [wdrAmount, setWdrAmount] = useState('');
  const [wdrDest, setWdrDest] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/wallet');
      const d = res.data.data;
      setWallet(d.wallet);
      setMethods(d.methods || []);
      setTransactions(d.transactions || []);
      setDeposits(d.deposits || []);
      setWithdrawals(d.withdrawals || []);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedDepMethod = methods.find((m) => m.slug === depMethod);
  const selectedWdrMethod = methods.find((m) => m.slug === wdrMethod);
  const gross = Number(wdrAmount) || 0;
  const estFee = selectedWdrMethod
    ? (gross * selectedWdrMethod.withdraw_fee_percent) / 100 + selectedWdrMethod.withdraw_fee_fixed
    : 0;
  const estNet = Math.max(0, gross - estFee);

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      showToast('Deposits cannot be submitted while offline.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('method_slug', depMethod);
      fd.append('amount', depAmount);
      fd.append('sender_account', depSender);
      fd.append('tx_reference', depRef);
      fd.append('idempotency_key', `dep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      if (depProof) fd.append('proof', depProof);

      const res = await api.post('/wallet/deposits', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      showToast(res.data.message, 'success');
      setDepAmount('');
      setDepSender('');
      setDepRef('');
      setDepProof(null);
      setTab('ledger');
      await load();
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      showToast('Withdrawals cannot be submitted while offline.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post('/wallet/withdrawals', {
        method_slug: wdrMethod,
        amount: Number(wdrAmount),
        destination_account: wdrDest,
        idempotency_key: `wdr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      showToast(res.data.message, 'success');
      setWdrAmount('');
      setWdrDest('');
      setTab('ledger');
      await Promise.all([load(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="grid sm:grid-cols-3 gap-4">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Wallet</h1>
          <p className="text-sm text-[#A0A4AE] mt-1">All balances are calculated server-side with atomic ledger locking.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('deposit')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1B1D23] border border-[#2A2E39] text-xs font-semibold text-white hover:border-[#FF334F] min-h-[42px]"
          >
            <ArrowDownLeft className="h-4 w-4 text-emerald-400" />
            <span>Deposit</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('withdraw')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#FF334F] text-xs font-semibold text-white hover:bg-[#E62944] min-h-[42px]"
          >
            <ArrowUpRight className="h-4 w-4" />
            <span>Withdraw</span>
          </button>
        </div>
      </div>

      {/* Balance Overview */}
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="text-xs text-[#A0A4AE]">Available Balance</div>
          <div className="mt-2 font-mono tabular-nums text-3xl font-bold text-white">{formatMoney(wallet?.available_balance, 2)}</div>
        </div>
        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="text-xs text-[#A0A4AE]">Pending Review</div>
          <div className="mt-2 font-mono tabular-nums text-3xl font-bold text-white">{formatMoney(wallet?.pending_balance, 4)}</div>
        </div>
        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
          <div className="text-xs text-[#A0A4AE]">Total Earned</div>
          <div className="mt-2 font-mono tabular-nums text-3xl font-bold text-white">{formatMoney(wallet?.total_earned, 2)}</div>
        </div>
      </div>

      {/* Mode Switch */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#1B1D23] border border-[#2A2E39] w-fit">
        {(['ledger', 'deposit', 'withdraw'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`px-4 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
              tab === t ? 'bg-[#FF334F] text-white' : 'text-[#A0A4AE] hover:text-white'
            }`}
          >
            {t === 'ledger' ? 'Transactions' : t}
          </button>
        ))}
      </div>

      {tab === 'deposit' ? (
        <form onSubmit={(e) => void handleDeposit(e)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4 max-w-2xl">
          <h2 className="text-base font-semibold text-white">Submit Deposit Request</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {methods.map((m) => (
              <button
                key={m.slug}
                type="button"
                onClick={() => setDepMethod(m.slug)}
                className={`px-3 py-2.5 rounded-xl text-xs font-medium border transition-colors ${
                  depMethod === m.slug ? 'border-[#FF334F] bg-[#FF334F]/15 text-white' : 'border-[#2A2E39] bg-[#101114] text-[#A0A4AE]'
                }`}
              >
                {m.name}
              </button>
            ))}
          </div>

          {selectedDepMethod && (
            <div className="rounded-xl bg-[#101114] border border-[#2A2E39] p-4 space-y-1 text-xs text-[#A0A4AE]">
              <div className="text-white font-medium">{selectedDepMethod.account_label}: <span className="font-mono text-[#FF334F]">{selectedDepMethod.account_details}</span></div>
              <div>{selectedDepMethod.instructions}</div>
              <div>Limits: ${selectedDepMethod.min_deposit} – ${selectedDepMethod.max_deposit}</div>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Amount (USD)</label>
              <input type="number" step="0.01" value={depAmount} onChange={(e) => setDepAmount(e.target.value)} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm font-mono text-white" />
            </div>
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Sender Number / Wallet Address</label>
              <input value={depSender} onChange={(e) => setDepSender(e.target.value)} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#A0A4AE] mb-1.5">Transaction ID / Blockchain Tx Hash</label>
            <input value={depRef} onChange={(e) => setDepRef(e.target.value)} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm font-mono text-white" />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#A0A4AE] cursor-pointer hover:text-white">
            <Upload className="h-4 w-4" />
            <span>{depProof ? depProof.name : 'Upload payment proof screenshot (optional)'}</span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => setDepProof(e.target.files?.[0] || null)} />
          </label>

          <p className="text-[11px] text-[#717684]">Deposits including USDT BEP20 are credited strictly after authorized admin verification.</p>

          <button type="submit" disabled={submitting} className="px-5 py-2.5 rounded-xl bg-[#FF334F] text-sm font-semibold text-white hover:bg-[#E62944] disabled:opacity-60 min-h-[44px]">
            {submitting ? 'Submitting...' : 'Submit Deposit for Verification'}
          </button>
        </form>
      ) : tab === 'withdraw' ? (
        <form onSubmit={(e) => void handleWithdraw(e)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4 max-w-2xl">
          <h2 className="text-base font-semibold text-white">Request Withdrawal</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {methods.map((m) => (
              <button
                key={m.slug}
                type="button"
                onClick={() => setWdrMethod(m.slug)}
                className={`px-3 py-2.5 rounded-xl text-xs font-medium border transition-colors ${
                  wdrMethod === m.slug ? 'border-[#FF334F] bg-[#FF334F]/15 text-white' : 'border-[#2A2E39] bg-[#101114] text-[#A0A4AE]'
                }`}
              >
                {m.name}
              </button>
            ))}
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Amount (USD)</label>
              <input type="number" step="0.01" value={wdrAmount} onChange={(e) => setWdrAmount(e.target.value)} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm font-mono text-white" />
            </div>
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Destination Account / BEP20 Address</label>
              <input value={wdrDest} onChange={(e) => setWdrDest(e.target.value)} required className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white" />
            </div>
          </div>

          {selectedWdrMethod && (
            <div className="rounded-xl bg-[#101114] border border-[#2A2E39] p-4 flex flex-wrap justify-between gap-3 text-xs text-[#A0A4AE]">
              <span>Fee: {selectedWdrMethod.withdraw_fee_percent}% + ${selectedWdrMethod.withdraw_fee_fixed.toFixed(2)}</span>
              <span className="font-mono text-white">Estimated Net: {formatMoney(estNet, 2)}</span>
            </div>
          )}

          <button type="submit" disabled={submitting} className="px-5 py-2.5 rounded-xl bg-[#FF334F] text-sm font-semibold text-white hover:bg-[#E62944] disabled:opacity-60 min-h-[44px]">
            {submitting ? 'Locking Balance...' : 'Submit Withdrawal Request'}
          </button>
        </form>
      ) : (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] overflow-x-auto">
            <table className="w-full text-sm min-w-[600px]">
              <thead className="border-b border-[#2A2E39] text-xs text-[#A0A4AE] text-left">
                <tr>
                  <th className="py-3 px-4 font-medium">Description</th>
                  <th className="py-3 px-4 font-medium">Type</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Amount</th>
                  <th className="py-3 px-4 font-medium text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39]">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[#A0A4AE]">No wallet ledger entries yet.</td>
                  </tr>
                ) : (
                  transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#23262F]/50">
                      <td className="py-3 px-4 text-white">
                        <div>{tx.description}</div>
                        <div className="text-xs text-[#717684]">{timeAgo(tx.created_at)}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#A0A4AE]">{tx.tx_type.replace(/_/g, ' ')}</td>
                      <td className="py-3 px-4 text-xs text-[#A0A4AE] capitalize">{tx.status}</td>
                      <td className={`py-3 px-4 text-right font-mono tabular-nums ${tx.direction === 'credit' ? 'text-emerald-400' : 'text-[#A0A4AE]'}`}>
                        {tx.direction === 'credit' ? '+' : '-'}{formatMoney(tx.amount, 4)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-white">{formatMoney(tx.balance_after, 2)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {(deposits.length > 0 || withdrawals.length > 0) && (
            <div className="grid md:grid-cols-2 gap-4">
              <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
                <h3 className="text-sm font-semibold text-white mb-3">Recent Deposits</h3>
                {deposits.length === 0 ? (
                  <p className="text-xs text-[#A0A4AE]">No deposits requested.</p>
                ) : (
                  <div className="divide-y divide-[#2A2E39] text-xs">
                    {deposits.map((d) => (
                      <div key={String(d.id)} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-white uppercase">{String(d.method_slug)} · {String(d.tx_reference)}</div>
                          <div className="text-[#A0A4AE] capitalize">{String(d.status)}</div>
                        </div>
                        <span className="font-mono text-white">{formatMoney(Number(d.amount), 2)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
                <h3 className="text-sm font-semibold text-white mb-3">Recent Withdrawals</h3>
                {withdrawals.length === 0 ? (
                  <p className="text-xs text-[#A0A4AE]">No withdrawals requested.</p>
                ) : (
                  <div className="divide-y divide-[#2A2E39] text-xs">
                    {withdrawals.map((w) => (
                      <div key={String(w.id)} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-white uppercase">{String(w.method_slug)} · {String(w.destination_account)}</div>
                          <div className="text-[#A0A4AE] capitalize">{String(w.status)}</div>
                        </div>
                        <span className="font-mono text-white">{formatMoney(Number(w.net_amount), 2)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
