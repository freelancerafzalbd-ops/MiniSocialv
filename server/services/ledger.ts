import { db, getSetting, runInTransaction } from '../db.ts';
import { nowIso, todayIsoDate } from '../security.ts';

function roundMoney(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function ensureWallet(userId: number): {
  available_balance: number;
  pending_balance: number;
  total_earned: number;
  total_deposited: number;
  total_withdrawn: number;
} {
  const existing = db.prepare(`SELECT available_balance, pending_balance, total_earned, total_deposited, total_withdrawn FROM wallets WHERE user_id = ?`).get(userId) as
    | { available_balance: number; pending_balance: number; total_earned: number; total_deposited: number; total_withdrawn: number }
    | undefined;
  if (existing) return existing;
  db.prepare(`INSERT OR IGNORE INTO wallets (user_id, available_balance, pending_balance, total_earned, total_deposited, total_withdrawn, updated_at) VALUES (?, 0, 0, 0, 0, 0, ?)`).run(
    userId,
    nowIso()
  );
  return { available_balance: 0, pending_balance: 0, total_earned: 0, total_deposited: 0, total_withdrawn: 0 };
}

export function pushNotification(userId: number, title: string, body: string, category = 'system'): void {
  db.prepare(`INSERT INTO notifications (user_id, title, body, category, is_read, created_at) VALUES (?, ?, ?, ?, 0, ?)`).run(
    userId,
    title,
    body,
    category,
    nowIso()
  );
}

/**
 * Credits available balance inside an existing transaction and records an immutable wallet_transactions row.
 */
export function creditWalletInTx(params: {
  userId: number;
  amount: number;
  txType: 'earning' | 'deposit' | 'withdrawal_refund' | 'referral_commission' | 'admin_credit';
  description: string;
  referenceType?: string;
  referenceId?: number;
  idempotencyKey?: string;
  countAsEarned?: boolean;
  countAsDeposit?: boolean;
}): { duplicate: boolean; balanceAfter: number; pendingAfter: number } {
  const amount = roundMoney(params.amount);
  if (amount <= 0) {
    throw new Error('Credit amount must be positive.');
  }

  if (params.idempotencyKey) {
    const existing = db.prepare(`SELECT balance_after, pending_after FROM wallet_transactions WHERE idempotency_key = ?`).get(params.idempotencyKey) as
      | { balance_after: number; pending_after: number }
      | undefined;
    if (existing) {
      return { duplicate: true, balanceAfter: existing.balance_after, pendingAfter: existing.pending_after };
    }
  }

  const wallet = ensureWallet(params.userId);
  const newAvail = roundMoney(wallet.available_balance + amount);
  const newEarned = params.countAsEarned ? roundMoney(wallet.total_earned + amount) : wallet.total_earned;
  const newDeposited = params.countAsDeposit ? roundMoney(wallet.total_deposited + amount) : wallet.total_deposited;
  const ts = nowIso();

  db.prepare(`
    UPDATE wallets
    SET available_balance = ?, total_earned = ?, total_deposited = ?, updated_at = ?
    WHERE user_id = ?
  `).run(newAvail, newEarned, newDeposited, ts, params.userId);

  db.prepare(`
    INSERT INTO wallet_transactions
    (user_id, tx_type, direction, amount, balance_after, pending_after, status, reference_type, reference_id, idempotency_key, description, created_at)
    VALUES (?, ?, 'credit', ?, ?, ?, 'completed', ?, ?, ?, ?, ?)
  `).run(
    params.userId,
    params.txType,
    amount,
    newAvail,
    wallet.pending_balance,
    params.referenceType || null,
    params.referenceId ?? null,
    params.idempotencyKey || null,
    params.description,
    ts
  );

  // Pay referral commission automatically on eligible earning credits
  if (params.txType === 'earning' && getSetting('referral_enabled', 'true') === 'true') {
    const userRow = db.prepare(`SELECT referred_by FROM users WHERE id = ?`).get(params.userId) as { referred_by: number | null } | undefined;
    const pct = Number(getSetting('referral_commission_percent', '10'));
    if (userRow?.referred_by && userRow.referred_by !== params.userId && pct > 0 && pct <= 50) {
      const commission = roundMoney((amount * pct) / 100);
      if (commission >= 0.0001) {
        const refKey = `refcomm:${params.referenceType || 'earn'}:${params.referenceId ?? Date.now()}:${params.userId}`;
        const dup = db.prepare(`SELECT id FROM wallet_transactions WHERE idempotency_key = ?`).get(refKey);
        if (!dup) {
          const rWallet = ensureWallet(userRow.referred_by);
          const rNewAvail = roundMoney(rWallet.available_balance + commission);
          const rNewEarned = roundMoney(rWallet.total_earned + commission);
          db.prepare(`UPDATE wallets SET available_balance = ?, total_earned = ?, updated_at = ? WHERE user_id = ?`).run(
            rNewAvail,
            rNewEarned,
            ts,
            userRow.referred_by
          );
          db.prepare(`
            INSERT INTO wallet_transactions
            (user_id, tx_type, direction, amount, balance_after, pending_after, status, reference_type, reference_id, idempotency_key, description, created_at)
            VALUES (?, 'referral_commission', 'credit', ?, ?, ?, 'completed', 'referral', ?, ?, ?, ?)
          `).run(
            userRow.referred_by,
            commission,
            rNewAvail,
            rWallet.pending_balance,
            params.userId,
            refKey,
            `Referral commission (${pct}%) from member activity`,
            ts
          );
          db.prepare(`
            UPDATE referrals SET commission_earned = ROUND(commission_earned + ?, 4)
            WHERE referrer_id = ? AND referred_user_id = ?
          `).run(commission, userRow.referred_by, params.userId);
        }
      }
    }
  }

  return { duplicate: false, balanceAfter: newAvail, pendingAfter: wallet.pending_balance };
}

export function addPendingEarningInTx(params: {
  userId: number;
  channelSlug: string;
  sourceType: string;
  sourceId: number;
  amount: number;
  note: string;
  ip: string;
}): number {
  const amount = roundMoney(params.amount);
  const wallet = ensureWallet(params.userId);
  const newPending = roundMoney(wallet.pending_balance + amount);
  const ts = nowIso();

  db.prepare(`UPDATE wallets SET pending_balance = ?, updated_at = ? WHERE user_id = ?`).run(newPending, ts, params.userId);
  const info = db.prepare(`
    INSERT INTO earning_transactions (user_id, channel_slug, source_type, source_id, amount, status, note, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
  `).run(params.userId, params.channelSlug, params.sourceType, params.sourceId, amount, params.note, params.ip, ts);

  db.prepare(`
    INSERT INTO wallet_transactions
    (user_id, tx_type, direction, amount, balance_after, pending_after, status, reference_type, reference_id, description, created_at)
    VALUES (?, 'earning', 'credit', ?, ?, ?, 'pending', ?, ?, ?, ?)
  `).run(params.userId, amount, wallet.available_balance, newPending, params.sourceType, params.sourceId, `${params.note} (pending review)`, ts);

  return Number(info.lastInsertRowid);
}

export function settlePendingEarningInTx(params: {
  userId: number;
  sourceType: string;
  sourceId: number;
  amount: number;
  approve: boolean;
  reviewerId: number;
  description: string;
}): void {
  const amount = roundMoney(params.amount);
  const wallet = ensureWallet(params.userId);
  const newPending = Math.max(0, roundMoney(wallet.pending_balance - amount));
  const ts = nowIso();

  db.prepare(`UPDATE wallets SET pending_balance = ?, updated_at = ? WHERE user_id = ?`).run(newPending, ts, params.userId);

  db.prepare(`
    UPDATE earning_transactions
    SET status = ?, reviewed_at = ?, reviewed_by = ?
    WHERE user_id = ? AND source_type = ? AND source_id = ? AND status = 'pending'
  `).run(params.approve ? 'approved' : 'rejected', ts, params.reviewerId, params.userId, params.sourceType, params.sourceId);

  if (params.approve) {
    creditWalletInTx({
      userId: params.userId,
      amount,
      txType: 'earning',
      description: params.description,
      referenceType: params.sourceType,
      referenceId: params.sourceId,
      idempotencyKey: `approve:${params.sourceType}:${params.sourceId}`,
      countAsEarned: true,
    });
    pushNotification(params.userId, 'Reward approved', `+$${amount.toFixed(4)} credited for: ${params.description}`, 'earning');
  } else {
    db.prepare(`
      INSERT INTO wallet_transactions
      (user_id, tx_type, direction, amount, balance_after, pending_after, status, reference_type, reference_id, description, created_at)
      VALUES (?, 'earning', 'debit', ?, ?, ?, 'rejected', ?, ?, ?, ?)
    `).run(params.userId, amount, wallet.available_balance, newPending, params.sourceType, params.sourceId, `Rejected: ${params.description}`, ts);
    pushNotification(params.userId, 'Submission rejected', `Your submission was rejected: ${params.description}`, 'earning');
  }
}

export function recordApprovedEarningInTx(params: {
  userId: number;
  channelSlug: string;
  sourceType: string;
  sourceId: number;
  amount: number;
  note: string;
  ip: string;
  idempotencyKey: string;
}): { duplicate: boolean; amount: number } {
  const amount = roundMoney(params.amount);
  const credit = creditWalletInTx({
    userId: params.userId,
    amount,
    txType: 'earning',
    description: params.note,
    referenceType: params.sourceType,
    referenceId: params.sourceId,
    idempotencyKey: params.idempotencyKey,
    countAsEarned: true,
  });
  if (credit.duplicate) return { duplicate: true, amount: 0 };
  const ts = nowIso();
  db.prepare(`
    INSERT INTO earning_transactions (user_id, channel_slug, source_type, source_id, amount, status, note, ip_address, created_at, reviewed_at)
    VALUES (?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?)
  `).run(params.userId, params.channelSlug, params.sourceType, params.sourceId, amount, params.note, params.ip, ts, ts);
  return { duplicate: false, amount };
}

/**
 * Evaluates and records eligible social engagement reward inside a safe transaction.
 * Enforces: rule enabled, budget remaining, post exists & not own post, unique (user_id, action_type, post_id),
 * account age, minimum level, daily limit, expiration, and rapid-action fraud flagging.
 */
export function evaluateSocialEngagementReward(params: {
  userId: number;
  actionType: 'like' | 'comment' | 'share';
  postId: number;
  ip: string;
  commentLength?: number;
}): { rewarded: boolean; pending?: boolean; amount: number; reason?: string } {
  return runInTransaction(() => {
    const rule = db.prepare(`SELECT * FROM social_reward_rules WHERE action_type = ?`).get(params.actionType) as
      | {
          action_type: string;
          is_enabled: number;
          reward_amount: number;
          daily_limit: number;
          min_account_age_days: number;
          min_level: number;
          eligible_post_types: string;
          approval_mode: 'auto' | 'manual';
          campaign_budget: number;
          budget_spent: number;
          expires_at: string | null;
        }
      | undefined;

    if (!rule || !rule.is_enabled || rule.reward_amount <= 0) {
      return { rewarded: false, amount: 0, reason: 'Reward rule disabled' };
    }
    if (rule.expires_at && rule.expires_at < nowIso()) {
      return { rewarded: false, amount: 0, reason: 'Reward campaign expired' };
    }
    if (rule.budget_spent + rule.reward_amount > rule.campaign_budget) {
      return { rewarded: false, amount: 0, reason: 'Campaign budget exhausted' };
    }

    const post = db.prepare(`SELECT id, user_id, post_type, status FROM posts WHERE id = ?`).get(params.postId) as
      | { id: number; user_id: number; post_type: string; status: string }
      | undefined;
    if (!post || post.status !== 'active') {
      return { rewarded: false, amount: 0, reason: 'Post unavailable' };
    }
    // Self-action prevention
    if (post.user_id === params.userId) {
      return { rewarded: false, amount: 0, reason: 'Self-engagement is not rewarded' };
    }
    if (rule.eligible_post_types !== 'all' && rule.eligible_post_types !== post.post_type) {
      return { rewarded: false, amount: 0, reason: 'Post type not eligible' };
    }

    const user = db.prepare(`SELECT level, created_at, status FROM users WHERE id = ?`).get(params.userId) as
      | { level: number; created_at: string; status: string }
      | undefined;
    if (!user || user.status !== 'active') {
      return { rewarded: false, amount: 0, reason: 'Account not eligible' };
    }
    if (user.level < rule.min_level) {
      return { rewarded: false, amount: 0, reason: `Requires level ${rule.min_level}` };
    }
    const ageDays = (Date.now() - Date.parse(user.created_at)) / (1000 * 60 * 60 * 24);
    if (ageDays < rule.min_account_age_days) {
      return { rewarded: false, amount: 0, reason: 'Account age requirement not met' };
    }

    if (params.actionType === 'comment') {
      const minLen = Number(getSetting('min_comment_length_for_reward', '8'));
      if ((params.commentLength || 0) < minLen) {
        return { rewarded: false, amount: 0, reason: `Comment must be at least ${minLen} characters` };
      }
    }

    // One reward per eligible user/action/post
    const existingClaim = db.prepare(`
      SELECT id FROM social_reward_claims WHERE user_id = ? AND action_type = ? AND post_id = ?
    `).get(params.userId, params.actionType, params.postId);
    if (existingClaim) {
      return { rewarded: false, amount: 0, reason: 'Already rewarded for this post' };
    }

    // Daily limit check
    const todayPrefix = `${todayIsoDate()}%`;
    const todayCount = (db.prepare(`
      SELECT COUNT(*) as c FROM social_reward_claims
      WHERE user_id = ? AND action_type = ? AND created_at LIKE ? AND status IN ('approved','pending')
    `).get(params.userId, params.actionType, todayPrefix) as { c: number }).c;
    if (todayCount >= rule.daily_limit) {
      return { rewarded: false, amount: 0, reason: 'Daily limit reached' };
    }

    // Anti-bot burst detection
    const maxPerMin = Number(getSetting('fraud_max_actions_per_minute', '15'));
    const oneMinAgo = new Date(Date.now() - 60 * 1000).toISOString();
    const recentActions = (db.prepare(`
      SELECT COUNT(*) as c FROM social_reward_claims WHERE user_id = ? AND created_at >= ?
    `).get(params.userId, oneMinAgo) as { c: number }).c;

    const isFlagged = recentActions >= maxPerMin;
    const status = isFlagged ? 'flagged' : rule.approval_mode === 'manual' ? 'pending' : 'approved';
    const ts = nowIso();
    const amount = roundMoney(rule.reward_amount);

    const claimInfo = db.prepare(`
      INSERT INTO social_reward_claims (user_id, action_type, post_id, amount, status, flag_reason, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(params.userId, params.actionType, params.postId, amount, status, isFlagged ? 'High engagement velocity' : null, params.ip, ts);
    const claimId = Number(claimInfo.lastInsertRowid);

    if (status === 'approved') {
      db.prepare(`UPDATE social_reward_rules SET budget_spent = ROUND(budget_spent + ?, 4), updated_at = ? WHERE action_type = ?`).run(
        amount,
        ts,
        params.actionType
      );
      recordApprovedEarningInTx({
        userId: params.userId,
        channelSlug: `social_${params.actionType}s`,
        sourceType: 'social_reward',
        sourceId: claimId,
        amount,
        note: `Social ${params.actionType} reward on post #${params.postId}`,
        ip: params.ip,
        idempotencyKey: `social:${params.userId}:${params.actionType}:${params.postId}`,
      });
      return { rewarded: true, amount };
    }

    if (status === 'pending') {
      addPendingEarningInTx({
        userId: params.userId,
        channelSlug: `social_${params.actionType}s`,
        sourceType: 'social_reward',
        sourceId: claimId,
        amount,
        note: `Social ${params.actionType} reward on post #${params.postId}`,
        ip: params.ip,
      });
      return { rewarded: false, pending: true, amount, reason: 'Queued for review' };
    }

    return { rewarded: false, amount: 0, reason: 'Flagged for manual review' };
  });
}
