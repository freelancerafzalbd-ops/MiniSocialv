import { Router } from 'express';
import { db, getSetting, runInTransaction } from '../db.ts';
import { requireAuth } from '../middleware/auth.ts';
import { createUploader, generateOpaqueToken, nowIso, rateLimit, sanitizeText, todayIsoDate } from '../security.ts';
import { ensureWallet, pushNotification } from '../services/ledger.ts';

const router = Router();
const proofUpload = createUploader('proofs', 10, false);

// Public settings & announcements (read-only safe subset)
router.get('/public/settings', (_req, res) => {
  const announcements = db.prepare(`SELECT id, title, body, created_at FROM announcements WHERE is_active = 1 ORDER BY created_at DESC LIMIT 5`).all();
  res.json({
    success: true,
    data: {
      site_name: getSetting('site_name', 'MiniSocial'),
      site_tagline: getSetting('site_tagline', 'Connect, create, and earn transparently.'),
      currency_symbol: getSetting('currency_symbol', '$'),
      referral_enabled: getSetting('referral_enabled', 'true') === 'true',
      referral_commission_percent: Number(getSetting('referral_commission_percent', '10')),
      referral_signup_bonus: Number(getSetting('referral_signup_bonus', '0.25')),
      google_oauth_enabled: getSetting('google_oauth_enabled', 'false') === 'true' && Boolean(process.env.GOOGLE_CLIENT_ID || getSetting('google_client_id')),
      google_client_id: getSetting('google_oauth_enabled', 'false') === 'true' ? process.env.GOOGLE_CLIENT_ID || getSetting('google_client_id') : '',
      pwa_name: getSetting('pwa_name', 'MiniSocial'),
      pwa_short_name: getSetting('pwa_short_name', 'MiniSocial'),
      pwa_theme_color: getSetting('pwa_theme_color', '#101114'),
      announcements,
    },
  });
});

// Home Dashboard summary (loaded directly from DB)
router.get('/dashboard', requireAuth, (req, res) => {
  const userId = req.authUser!.id;
  const wallet = ensureWallet(userId);
  const todayPrefix = `${todayIsoDate()}%`;

  const todayEarnings = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as s FROM earning_transactions
    WHERE user_id = ? AND status = 'approved' AND created_at LIKE ?
  `).get(userId, todayPrefix) as { s: number }).s;

  const referralStats = db.prepare(`
    SELECT COUNT(*) as total_referrals, COALESCE(SUM(commission_earned), 0) as total_commission
    FROM referrals WHERE referrer_id = ?
  `).get(userId) as { total_referrals: number; total_commission: number };

  const recentTransactions = db.prepare(`
    SELECT id, tx_type, direction, amount, status, description, created_at
    FROM wallet_transactions
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 6
  `).all(userId);

  const announcements = db.prepare(`SELECT id, title, body, created_at FROM announcements WHERE is_active = 1 ORDER BY created_at DESC LIMIT 3`).all();
  const quickChannels = db.prepare(`SELECT slug, title, route_key, reward_amount, category FROM earning_channels WHERE is_enabled = 1 ORDER BY sort_order ASC LIMIT 6`).all();

  const checkinToday = Boolean(
    db.prepare(`SELECT id FROM daily_checkins WHERE user_id = ? AND checkin_date = ?`).get(userId, todayIsoDate())
  );

  // 7-day earning series for mini chart
  const series: Array<{ date: string; amount: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const s = (db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as s FROM earning_transactions
      WHERE user_id = ? AND status = 'approved' AND created_at LIKE ?
    `).get(userId, `${d}%`) as { s: number }).s;
    series.push({ date: d.slice(5), amount: Number(s.toFixed(4)) });
  }

  const unreadNotifications = (db.prepare(`SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0`).get(userId) as { c: number }).c;

  res.json({
    success: true,
    data: {
      wallet: {
        ...wallet,
        today_earnings: todayEarnings,
      },
      referrals: referralStats,
      checkin_today: checkinToday,
      recent_transactions: recentTransactions,
      announcements,
      quick_channels: quickChannels,
      earning_chart: series,
      unread_notifications: unreadNotifications,
    },
  });
});

// Wallet details, payment methods & ledger
router.get('/wallet', requireAuth, (req, res) => {
  const userId = req.authUser!.id;
  const wallet = ensureWallet(userId);
  const transactions = db.prepare(`
    SELECT id, tx_type, direction, amount, balance_after, pending_after, status, description, created_at
    FROM wallet_transactions
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(userId);

  const deposits = db.prepare(`SELECT * FROM deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`).all(userId);
  const withdrawals = db.prepare(`SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`).all(userId);
  const methods = db.prepare(`SELECT * FROM payment_methods WHERE is_enabled = 1 ORDER BY id ASC`).all();

  res.json({
    success: true,
    data: {
      wallet,
      methods,
      transactions,
      deposits,
      withdrawals,
    },
  });
});

// Deposit request (manual verification — never auto-credits USDT or any gateway without verification)
router.post('/wallet/deposits', requireAuth, rateLimit('wallet_deposit', 15, 10 * 60 * 1000), proofUpload.single('proof'), (req, res) => {
  const methodSlug = sanitizeText(req.body?.method_slug, 32);
  const amount = Math.round((Number(req.body?.amount) || 0) * 100) / 100;
  const senderAccount = sanitizeText(req.body?.sender_account, 160);
  const txReference = sanitizeText(req.body?.tx_reference, 160);
  const idempotencyKey = sanitizeText(req.body?.idempotency_key, 128) || `dep:${req.authUser!.id}:${generateOpaqueToken(12)}`;

  const method = db.prepare(`SELECT * FROM payment_methods WHERE slug = ? AND is_enabled = 1 AND supports_deposit = 1`).get(methodSlug) as
    | { slug: string; name: string; min_deposit: number; max_deposit: number }
    | undefined;
  if (!method) {
    res.status(400).json({ success: false, message: 'Selected payment method is not available for deposits.' });
    return;
  }
  if (amount < method.min_deposit || amount > method.max_deposit) {
    res.status(400).json({ success: false, message: `Deposit amount must be between $${method.min_deposit} and $${method.max_deposit}.` });
    return;
  }
  if (senderAccount.length < 4 || txReference.length < 4) {
    res.status(400).json({ success: false, message: 'Sender account/address and transaction reference are required.' });
    return;
  }

  const existing = db.prepare(`SELECT id, status FROM deposits WHERE idempotency_key = ?`).get(idempotencyKey);
  if (existing) {
    res.json({ success: true, message: 'Duplicate request ignored.', data: existing });
    return;
  }

  const proofUrl = req.file ? `/uploads/proofs/${req.file.filename}` : null;
  const ins = db.prepare(`
    INSERT INTO deposits (user_id, method_slug, amount, sender_account, tx_reference, proof_url, idempotency_key, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(req.authUser!.id, methodSlug, amount, senderAccount, txReference, proofUrl, idempotencyKey, nowIso());

  pushNotification(req.authUser!.id, 'Deposit submitted', `Your $${amount.toFixed(2)} ${method.name} deposit is pending verification.`, 'wallet');

  res.status(201).json({
    success: true,
    message: 'Deposit request submitted. Funds are credited only after authorized verification.',
    data: { id: Number(ins.lastInsertRowid), status: 'pending' },
  });
});

// Withdrawal request (atomic balance debit/hold inside BEGIN IMMEDIATE transaction + idempotency key)
router.post('/wallet/withdrawals', requireAuth, rateLimit('wallet_withdraw', 10, 10 * 60 * 1000), (req, res) => {
  const methodSlug = sanitizeText(req.body?.method_slug, 32);
  const grossAmount = Math.round((Number(req.body?.amount) || 0) * 100) / 100;
  const destinationAccount = sanitizeText(req.body?.destination_account, 180);
  const idempotencyKey = sanitizeText(req.body?.idempotency_key, 128) || `wdr:${req.authUser!.id}:${generateOpaqueToken(12)}`;

  const method = db.prepare(`SELECT * FROM payment_methods WHERE slug = ? AND is_enabled = 1 AND supports_withdraw = 1`).get(methodSlug) as
    | { slug: string; name: string; min_withdraw: number; max_withdraw: number; withdraw_fee_percent: number; withdraw_fee_fixed: number }
    | undefined;
  if (!method) {
    res.status(400).json({ success: false, message: 'Selected withdrawal method is unavailable.' });
    return;
  }
  if (grossAmount < method.min_withdraw || grossAmount > method.max_withdraw) {
    res.status(400).json({ success: false, message: `Withdrawal amount must be between $${method.min_withdraw} and $${method.max_withdraw}.` });
    return;
  }
  if (destinationAccount.length < 5) {
    res.status(400).json({ success: false, message: 'Please enter a valid destination account or wallet address.' });
    return;
  }

  const fee = Math.round(((grossAmount * method.withdraw_fee_percent) / 100 + method.withdraw_fee_fixed) * 10000) / 10000;
  const netAmount = Math.round((grossAmount - fee) * 10000) / 10000;
  if (netAmount <= 0) {
    res.status(400).json({ success: false, message: 'Withdrawal amount must exceed processing fees.' });
    return;
  }

  try {
    const result = runInTransaction(() => {
      const existing = db.prepare(`SELECT id, status FROM withdrawals WHERE idempotency_key = ?`).get(idempotencyKey);
      if (existing) return { duplicate: true, existing };

      const wallet = ensureWallet(req.authUser!.id);
      if (wallet.available_balance < grossAmount) {
        throw new Error('INSUFFICIENT');
      }

      const newAvail = Math.round((wallet.available_balance - grossAmount) * 10000) / 10000;
      const ts = nowIso();
      db.prepare(`UPDATE wallets SET available_balance = ?, updated_at = ? WHERE user_id = ?`).run(newAvail, ts, req.authUser!.id);

      const ins = db.prepare(`
        INSERT INTO withdrawals (user_id, method_slug, gross_amount, fee_amount, net_amount, destination_account, idempotency_key, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(req.authUser!.id, methodSlug, grossAmount, fee, netAmount, destinationAccount, idempotencyKey, ts);
      const wid = Number(ins.lastInsertRowid);

      db.prepare(`
        INSERT INTO wallet_transactions
        (user_id, tx_type, direction, amount, balance_after, pending_after, status, reference_type, reference_id, idempotency_key, description, created_at)
        VALUES (?, 'withdrawal', 'debit', ?, ?, ?, 'pending', 'withdrawal', ?, ?, ?, ?)
      `).run(
        req.authUser!.id,
        grossAmount,
        newAvail,
        wallet.pending_balance,
        wid,
        `wtx:${idempotencyKey}`,
        `Withdrawal request via ${method.name} (net $${netAmount.toFixed(2)})`,
        ts
      );

      pushNotification(req.authUser!.id, 'Withdrawal requested', `$${grossAmount.toFixed(2)} held for ${method.name} payout review.`, 'wallet');
      return { duplicate: false, id: wid, fee_amount: fee, net_amount: netAmount };
    });

    res.status(result.duplicate ? 200 : 201).json({
      success: true,
      message: result.duplicate ? 'Duplicate withdrawal request ignored.' : 'Withdrawal request submitted and funds locked for payout review.',
      data: result,
    });
  } catch (err) {
    if ((err as Error).message === 'INSUFFICIENT') {
      res.status(400).json({ success: false, message: 'Insufficient available balance.' });
      return;
    }
    res.status(500).json({ success: false, message: 'Could not process withdrawal request.' });
  }
});

// Referrals
router.get('/referrals', requireAuth, (req, res) => {
  const userId = req.authUser!.id;
  const stats = db.prepare(`
    SELECT COUNT(*) as total_referred, COALESCE(SUM(commission_earned), 0) as total_commission
    FROM referrals WHERE referrer_id = ?
  `).get(userId);
  const list = db.prepare(`
    SELECT r.id, r.commission_earned, r.signup_bonus_paid, r.created_at,
           u.name, u.username, u.level, u.status, p.avatar_url
    FROM referrals r
    JOIN users u ON u.id = r.referred_user_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    WHERE r.referrer_id = ?
    ORDER BY r.created_at DESC
  `).all(userId);
  res.json({
    success: true,
    data: {
      referral_code: req.authUser!.referral_code,
      commission_percent: Number(getSetting('referral_commission_percent', '10')),
      signup_bonus: Number(getSetting('referral_signup_bonus', '0.25')),
      stats,
      referred_users: list,
    },
  });
});

// Notifications
router.get('/notifications', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`).all(req.authUser!.id);
  res.json({ success: true, data: rows });
});

router.post('/notifications/read-all', requireAuth, (req, res) => {
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.authUser!.id);
  res.json({ success: true });
});

// Support Tickets
router.get('/support/tickets', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC`).all(req.authUser!.id);
  res.json({ success: true, data: rows });
});

router.post('/support/tickets', requireAuth, (req, res) => {
  const subject = sanitizeText(req.body?.subject, 120);
  const category = sanitizeText(req.body?.category, 40) || 'general';
  const message = sanitizeText(req.body?.message, 2500);
  if (subject.length < 3 || message.length < 10) {
    res.status(400).json({ success: false, message: 'Subject and a detailed message (10+ chars) are required.' });
    return;
  }
  const ts = nowIso();
  const ins = db.prepare(`
    INSERT INTO support_tickets (user_id, subject, category, message, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'open', ?, ?)
  `).run(req.authUser!.id, subject, category, message, ts, ts);
  res.status(201).json({ success: true, message: 'Support ticket submitted.', data: { id: Number(ins.lastInsertRowid) } });
});

export default router;
