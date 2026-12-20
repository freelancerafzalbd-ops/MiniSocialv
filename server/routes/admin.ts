import { Router } from 'express';
import { db, logAudit, runInTransaction, setSetting } from '../db.ts';
import { requireAdmin, requireAuth, requireSuperAdmin } from '../middleware/auth.ts';
import { getClientIp, nowIso, safeUrl, sanitizeText } from '../security.ts';
import { creditWalletInTx, ensureWallet, pushNotification, settlePendingEarningInTx } from '../services/ledger.ts';

const router = Router();
router.use(requireAuth, requireAdmin);

// 1. Admin Dashboard & Revenue Analytics
router.get('/overview', (_req, res) => {
  const totalUsers = (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c;
  const activeUsers = (db.prepare(`SELECT COUNT(*) as c FROM users WHERE status = 'active'`).get() as { c: number }).c;
  const totalDeposits = (db.prepare(`SELECT COALESCE(SUM(amount), 0) as s FROM deposits WHERE status = 'approved'`).get() as { s: number }).s;
  const totalWithdrawals = (db.prepare(`SELECT COALESCE(SUM(gross_amount), 0) as s FROM withdrawals WHERE status = 'approved'`).get() as { s: number }).s;
  const totalEarnings = (db.prepare(`SELECT COALESCE(SUM(amount), 0) as s FROM earning_transactions WHERE status = 'approved'`).get() as { s: number }).s;
  const pendingJobs = (db.prepare(`SELECT COUNT(*) as c FROM job_submissions WHERE status = 'pending'`).get() as { c: number }).c;
  const pendingSurveys = (db.prepare(`SELECT COUNT(*) as c FROM survey_submissions WHERE status = 'pending'`).get() as { c: number }).c;
  const pendingSocialTasks = (db.prepare(`SELECT COUNT(*) as c FROM social_task_submissions WHERE status = 'pending'`).get() as { c: number }).c;
  const pendingDeposits = (db.prepare(`SELECT COUNT(*) as c FROM deposits WHERE status = 'pending'`).get() as { c: number }).c;
  const pendingWithdrawals = (db.prepare(`SELECT COUNT(*) as c FROM withdrawals WHERE status = 'pending'`).get() as { c: number }).c;
  const flaggedSocial = (db.prepare(`SELECT COUNT(*) as c FROM social_reward_claims WHERE status = 'flagged'`).get() as { c: number }).c;
  const openTickets = (db.prepare(`SELECT COUNT(*) as c FROM support_tickets WHERE status IN ('open','in_progress')`).get() as { c: number }).c;

  // 7-day analytics
  const analytics: Array<{ date: string; deposits: number; withdrawals: number; earnings: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const like = `${d}%`;
    const dep = (db.prepare(`SELECT COALESCE(SUM(amount), 0) as s FROM deposits WHERE status = 'approved' AND created_at LIKE ?`).get(like) as { s: number }).s;
    const wdr = (db.prepare(`SELECT COALESCE(SUM(gross_amount), 0) as s FROM withdrawals WHERE status = 'approved' AND created_at LIKE ?`).get(like) as { s: number }).s;
    const ern = (db.prepare(`SELECT COALESCE(SUM(amount), 0) as s FROM earning_transactions WHERE status = 'approved' AND created_at LIKE ?`).get(like) as { s: number }).s;
    analytics.push({ date: d.slice(5), deposits: Number(dep.toFixed(2)), withdrawals: Number(wdr.toFixed(2)), earnings: Number(ern.toFixed(2)) });
  }

  res.json({
    success: true,
    data: {
      metrics: {
        total_users: totalUsers,
        active_users: activeUsers,
        total_deposits: totalDeposits,
        total_withdrawals: totalWithdrawals,
        total_earnings: totalEarnings,
        pending_submissions: pendingJobs + pendingSurveys + pendingSocialTasks,
        pending_payments: pendingDeposits + pendingWithdrawals,
        flagged_social_claims: flaggedSocial,
        open_tickets: openTickets,
      },
      analytics,
    },
  });
});

// 2. User Management
router.get('/users', (req, res) => {
  const q = sanitizeText(req.query.q, 64).toLowerCase();
  let where = '1=1';
  const args: string[] = [];
  if (q) {
    where = `(LOWER(u.name) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ?)`;
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const rows = db.prepare(`
    SELECT u.id, u.name, u.username, u.email, u.level, u.status, u.referral_code, u.created_at, u.last_login_at,
           r.slug as role_slug, r.name as role_name,
           COALESCE(w.available_balance, 0) as available_balance,
           COALESCE(w.pending_balance, 0) as pending_balance,
           COALESCE(w.total_earned, 0) as total_earned
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN wallets w ON w.user_id = u.id
    WHERE ${where}
    ORDER BY u.created_at DESC
    LIMIT 100
  `).all(...args);
  res.json({ success: true, data: rows });
});

router.put('/users/:id', requireSuperAdmin, (req, res) => {
  const targetId = Number(req.params.id);
  const status = sanitizeText(req.body?.status, 20);
  const level = req.body?.level !== undefined ? Math.min(50, Math.max(1, Number(req.body.level) || 1)) : undefined;
  const roleSlug = sanitizeText(req.body?.role_slug, 32);
  const allowedStatus = ['active', 'suspended', 'banned', 'pending'];

  const target = db.prepare(`SELECT id, status, level, role_id FROM users WHERE id = ?`).get(targetId) as
    | { id: number; status: string; level: number; role_id: number }
    | undefined;
  if (!target) {
    res.status(404).json({ success: false, message: 'User not found.' });
    return;
  }

  let nextRoleId = target.role_id;
  if (roleSlug) {
    const r = db.prepare(`SELECT id FROM roles WHERE slug = ?`).get(roleSlug) as { id: number } | undefined;
    if (r) nextRoleId = r.id;
  }
  const nextStatus = allowedStatus.includes(status) ? status : target.status;
  const nextLevel = level !== undefined ? level : target.level;

  db.prepare(`UPDATE users SET status = ?, level = ?, role_id = ?, updated_at = ? WHERE id = ?`).run(nextStatus, nextLevel, nextRoleId, nowIso(), targetId);
  logAudit(req.authUser!.id, 'admin.user_updated', 'user', targetId, { status: nextStatus, level: nextLevel, role_slug: roleSlug }, getClientIp(req));
  res.json({ success: true, message: 'User updated.' });
});

// 3. Roles & Permissions
router.get('/roles', (_req, res) => {
  const roles = db.prepare(`SELECT * FROM roles ORDER BY id ASC`).all() as Array<Record<string, unknown> & { id: number }>;
  const perms = db.prepare(`SELECT * FROM permissions ORDER BY module, slug`).all();
  const links = db.prepare(`SELECT role_id, permission_id FROM role_permissions`).all() as Array<{ role_id: number; permission_id: number }>;
  res.json({
    success: true,
    data: {
      roles: roles.map((r) => ({ ...r, permission_ids: links.filter((l) => l.role_id === r.id).map((l) => l.permission_id) })),
      permissions: perms,
    },
  });
});

// 4. Earning Channels (15 dynamic channels)
router.get('/channels', (_req, res) => {
  const rows = db.prepare(`SELECT * FROM earning_channels ORDER BY sort_order ASC`).all();
  res.json({ success: true, data: rows });
});

router.put('/channels/:id', requireSuperAdmin, (req, res) => {
  const id = Number(req.params.id);
  const title = sanitizeText(req.body?.title, 100);
  const description = sanitizeText(req.body?.description, 300);
  const rewardAmount = Math.max(0, Number(req.body?.reward_amount) || 0);
  const dailyLimit = Math.max(1, Math.floor(Number(req.body?.daily_limit) || 1));
  const minLevel = Math.max(1, Math.floor(Number(req.body?.min_level) || 1));
  const approvalMode = req.body?.approval_mode === 'manual' ? 'manual' : 'auto';
  const isEnabled = req.body?.is_enabled ? 1 : 0;
  const startsAt = sanitizeText(req.body?.starts_at, 40) || null;
  const endsAt = sanitizeText(req.body?.ends_at, 40) || null;

  db.prepare(`
    UPDATE earning_channels
    SET title = ?, description = ?, reward_amount = ?, daily_limit = ?, min_level = ?,
        approval_mode = ?, is_enabled = ?, starts_at = ?, ends_at = ?, updated_at = ?
    WHERE id = ?
  `).run(title, description, rewardAmount, dailyLimit, minLevel, approvalMode, isEnabled, startsAt, endsAt, nowIso(), id);

  logAudit(req.authUser!.id, 'admin.channel_updated', 'earning_channel', id, { rewardAmount, dailyLimit, isEnabled }, getClientIp(req));
  res.json({ success: true, message: 'Earning channel saved.' });
});

// Daily check-in schedule
router.get('/daily-checkin-config', (_req, res) => {
  res.json({ success: true, data: db.prepare(`SELECT * FROM daily_checkin_config ORDER BY day_number ASC`).all() });
});

router.put('/daily-checkin-config', requireSuperAdmin, (req, res) => {
  const days = Array.isArray(req.body?.days) ? req.body.days : [];
  const stmt = db.prepare(`UPDATE daily_checkin_config SET reward_amount = ?, label = ? WHERE day_number = ?`);
  for (const d of days) {
    const dayNum = Number(d.day_number);
    if (dayNum >= 1 && dayNum <= 7) {
      stmt.run(Math.max(0, Number(d.reward_amount) || 0), sanitizeText(d.label, 40) || `Day ${dayNum}`, dayNum);
    }
  }
  logAudit(req.authUser!.id, 'admin.checkin_updated', 'daily_checkin_config', null, {}, getClientIp(req));
  res.json({ success: true, message: 'Daily check-in schedule updated.' });
});

// 5. Micro Jobs CRUD & Submissions Review
router.get('/micro-jobs', (_req, res) => {
  const jobs = db.prepare(`SELECT * FROM micro_jobs WHERE status != 'deleted' ORDER BY created_at DESC`).all();
  const submissions = db.prepare(`
    SELECT s.*, j.title as job_title, u.username, u.name as user_name
    FROM job_submissions s
    JOIN micro_jobs j ON j.id = s.job_id
    JOIN users u ON u.id = s.user_id
    ORDER BY CASE WHEN s.status = 'pending' THEN 0 ELSE 1 END, s.created_at DESC
    LIMIT 100
  `).all();
  res.json({ success: true, data: { jobs, submissions } });
});

router.post('/micro-jobs', requireSuperAdmin, (req, res) => {
  const title = sanitizeText(req.body?.title, 140);
  const category = sanitizeText(req.body?.category, 60) || 'General';
  const description = sanitizeText(req.body?.description, 1000);
  const instructions = sanitizeText(req.body?.instructions, 2000);
  const proofHint = sanitizeText(req.body?.proof_hint, 300) || 'Screenshot or short note';
  const rewardAmount = Math.max(0.01, Number(req.body?.reward_amount) || 0.1);
  const dailyLimit = Math.max(1, Math.floor(Number(req.body?.daily_limit_per_user) || 1));
  const totalSlots = Math.max(1, Math.floor(Number(req.body?.total_slots) || 100));
  const minLevel = Math.max(1, Math.floor(Number(req.body?.min_level) || 1));
  const targetUrl = safeUrl(req.body?.target_url || '');

  if (title.length < 3 || instructions.length < 5) {
    res.status(400).json({ success: false, message: 'Title and instructions are required.' });
    return;
  }

  const ins = db.prepare(`
    INSERT INTO micro_jobs (creator_id, title, category, description, instructions, proof_hint, reward_amount, daily_limit_per_user, total_slots, min_level, target_url, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
  `).run(req.authUser!.id, title, category, description, instructions, proofHint, rewardAmount, dailyLimit, totalSlots, minLevel, targetUrl, nowIso());
  logAudit(req.authUser!.id, 'admin.micro_job_created', 'micro_job', Number(ins.lastInsertRowid), { title, rewardAmount }, getClientIp(req));
  res.status(201).json({ success: true, message: 'Micro job created.', data: { id: Number(ins.lastInsertRowid) } });
});

router.put('/micro-jobs/:id', requireSuperAdmin, (req, res) => {
  const id = Number(req.params.id);
  const status = ['active', 'paused', 'completed', 'deleted'].includes(req.body?.status) ? req.body.status : 'active';
  db.prepare(`UPDATE micro_jobs SET status = ? WHERE id = ?`).run(status, id);
  res.json({ success: true, message: `Micro job marked ${status}.` });
});

router.post('/micro-jobs/submissions/:id/review', (req, res) => {
  const id = Number(req.params.id);
  const approve = req.body?.action === 'approve';
  const note = sanitizeText(req.body?.admin_note, 300);

  runInTransaction(() => {
    const sub = db.prepare(`SELECT s.*, j.title as job_title FROM job_submissions s JOIN micro_jobs j ON j.id = s.job_id WHERE s.id = ?`).get(id) as
      | { id: number; user_id: number; reward_amount: number; status: string; job_title: string }
      | undefined;
    if (!sub || sub.status !== 'pending') {
      throw new Error('NOT_PENDING');
    }
    db.prepare(`UPDATE job_submissions SET status = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`).run(
      approve ? 'approved' : 'rejected',
      note || null,
      nowIso(),
      req.authUser!.id,
      id
    );
    settlePendingEarningInTx({
      userId: sub.user_id,
      sourceType: 'micro_job',
      sourceId: id,
      amount: sub.reward_amount,
      approve,
      reviewerId: req.authUser!.id,
      description: `Micro job: ${sub.job_title}`,
    });
  });

  logAudit(req.authUser!.id, approve ? 'admin.job_approved' : 'admin.job_rejected', 'job_submission', id, { note }, getClientIp(req));
  res.json({ success: true, message: approve ? 'Submission approved and wallet credited.' : 'Submission rejected.' });
});

// 6. PTC Advertisements
router.get('/ptc-ads', (_req, res) => {
  res.json({ success: true, data: db.prepare(`SELECT * FROM ptc_ads ORDER BY created_at DESC`).all() });
});

router.post('/ptc-ads', requireSuperAdmin, (req, res) => {
  const title = sanitizeText(req.body?.title, 100);
  const description = sanitizeText(req.body?.description, 300);
  const targetUrl = safeUrl(req.body?.target_url);
  const rewardAmount = Math.max(0.001, Number(req.body?.reward_amount) || 0.02);
  const duration = Math.max(5, Math.min(120, Math.floor(Number(req.body?.duration_seconds) || 10)));
  const totalViews = Math.max(10, Math.floor(Number(req.body?.total_views_bought) || 500));
  if (!title || !targetUrl) {
    res.status(400).json({ success: false, message: 'Title and valid URL are required.' });
    return;
  }
  db.prepare(`
    INSERT INTO ptc_ads (advertiser_id, title, description, target_url, reward_amount, duration_seconds, daily_limit_per_user, total_views_bought, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'active', ?)
  `).run(req.authUser!.id, title, description, targetUrl, rewardAmount, duration, totalViews, nowIso());
  res.status(201).json({ success: true, message: 'PTC ad created.' });
});

router.put('/ptc-ads/:id', requireSuperAdmin, (req, res) => {
  const id = Number(req.params.id);
  const status = ['pending', 'active', 'paused', 'completed', 'rejected'].includes(req.body?.status) ? req.body.status : 'active';
  db.prepare(`UPDATE ptc_ads SET status = ? WHERE id = ?`).run(status, id);
  res.json({ success: true, message: 'PTC campaign status updated.' });
});

// 7. Short Links
router.get('/short-links', (_req, res) => {
  res.json({ success: true, data: db.prepare(`SELECT * FROM short_links ORDER BY created_at DESC`).all() });
});

router.post('/short-links', requireSuperAdmin, (req, res) => {
  const title = sanitizeText(req.body?.title, 100);
  const provider = sanitizeText(req.body?.provider_name, 80) || 'MiniSocial Direct';
  const targetUrl = safeUrl(req.body?.target_url);
  const rewardAmount = Math.max(0.001, Number(req.body?.reward_amount) || 0.03);
  const dailyLimit = Math.max(1, Math.floor(Number(req.body?.daily_limit_per_user) || 2));
  const wait = Math.max(5, Math.floor(Number(req.body?.min_wait_seconds) || 6));
  if (!title || !targetUrl) {
    res.status(400).json({ success: false, message: 'Title and valid URL are required.' });
    return;
  }
  db.prepare(`
    INSERT INTO short_links (title, provider_name, target_url, reward_amount, daily_limit_per_user, min_wait_seconds, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
  `).run(title, provider, targetUrl, rewardAmount, dailyLimit, wait, nowIso());
  res.status(201).json({ success: true, message: 'Short link added.' });
});

router.put('/short-links/:id', requireSuperAdmin, (req, res) => {
  const id = Number(req.params.id);
  const status = req.body?.status === 'paused' ? 'paused' : 'active';
  db.prepare(`UPDATE short_links SET status = ? WHERE id = ?`).run(status, id);
  res.json({ success: true, message: 'Short link updated.' });
});

// 8. Surveys & Submissions
router.get('/surveys', (_req, res) => {
  const surveys = db.prepare(`SELECT * FROM surveys ORDER BY created_at DESC`).all();
  const submissions = db.prepare(`
    SELECT ss.*, s.title as survey_title, u.username
    FROM survey_submissions ss
    JOIN surveys s ON s.id = ss.survey_id
    JOIN users u ON u.id = ss.user_id
    ORDER BY CASE WHEN ss.status = 'pending' THEN 0 ELSE 1 END, ss.created_at DESC
    LIMIT 100
  `).all();
  res.json({ success: true, data: { surveys, submissions } });
});

router.post('/surveys/submissions/:id/review', (req, res) => {
  const id = Number(req.params.id);
  const approve = req.body?.action === 'approve';
  const note = sanitizeText(req.body?.admin_note, 300);
  runInTransaction(() => {
    const sub = db.prepare(`SELECT ss.*, s.title as survey_title FROM survey_submissions ss JOIN surveys s ON s.id = ss.survey_id WHERE ss.id = ?`).get(id) as
      | { id: number; user_id: number; reward_amount: number; status: string; survey_title: string }
      | undefined;
    if (!sub || sub.status !== 'pending') throw new Error('NOT_PENDING');
    db.prepare(`UPDATE survey_submissions SET status = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`).run(
      approve ? 'approved' : 'rejected',
      note || null,
      nowIso(),
      req.authUser!.id,
      id
    );
    settlePendingEarningInTx({
      userId: sub.user_id,
      sourceType: 'survey',
      sourceId: id,
      amount: sub.reward_amount,
      approve,
      reviewerId: req.authUser!.id,
      description: `Survey: ${sub.survey_title}`,
    });
  });
  res.json({ success: true, message: approve ? 'Survey approved.' : 'Survey rejected.' });
});

// 9. Social Tasks & Review
router.get('/social-tasks', (_req, res) => {
  const tasks = db.prepare(`SELECT * FROM social_tasks ORDER BY created_at DESC`).all();
  const submissions = db.prepare(`
    SELECT s.*, t.title as task_title, t.platform, u.username
    FROM social_task_submissions s
    JOIN social_tasks t ON t.id = s.task_id
    JOIN users u ON u.id = s.user_id
    ORDER BY CASE WHEN s.status = 'pending' THEN 0 ELSE 1 END, s.created_at DESC
    LIMIT 100
  `).all();
  res.json({ success: true, data: { tasks, submissions } });
});

router.post('/social-tasks', requireSuperAdmin, (req, res) => {
  const platform = ['facebook', 'youtube', 'instagram', 'tiktok', 'x', 'telegram', 'other'].includes(req.body?.platform) ? req.body.platform : 'facebook';
  const title = sanitizeText(req.body?.title, 120);
  const instructions = sanitizeText(req.body?.instructions, 1000);
  const targetUrl = safeUrl(req.body?.target_url);
  const rewardAmount = Math.max(0.01, Number(req.body?.reward_amount) || 0.1);
  if (!title || !targetUrl) {
    res.status(400).json({ success: false, message: 'Title and valid URL are required.' });
    return;
  }
  db.prepare(`
    INSERT INTO social_tasks (platform, title, instructions, target_url, reward_amount, daily_limit_per_user, status, created_at)
    VALUES (?, ?, ?, ?, ?, 1, 'active', ?)
  `).run(platform, title, instructions, targetUrl, rewardAmount, nowIso());
  res.status(201).json({ success: true, message: 'Social task created.' });
});

router.post('/social-tasks/submissions/:id/review', (req, res) => {
  const id = Number(req.params.id);
  const approve = req.body?.action === 'approve';
  const note = sanitizeText(req.body?.admin_note, 300);
  runInTransaction(() => {
    const sub = db.prepare(`SELECT s.*, t.title as task_title, t.platform FROM social_task_submissions s JOIN social_tasks t ON t.id = s.task_id WHERE s.id = ?`).get(id) as
      | { id: number; user_id: number; reward_amount: number; status: string; task_title: string; platform: string }
      | undefined;
    if (!sub || sub.status !== 'pending') throw new Error('NOT_PENDING');
    db.prepare(`UPDATE social_task_submissions SET status = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`).run(
      approve ? 'approved' : 'rejected',
      note || null,
      nowIso(),
      req.authUser!.id,
      id
    );
    settlePendingEarningInTx({
      userId: sub.user_id,
      sourceType: 'social_task',
      sourceId: id,
      amount: sub.reward_amount,
      approve,
      reviewerId: req.authUser!.id,
      description: `${sub.platform} task: ${sub.task_title}`,
    });
  });
  res.json({ success: true, message: approve ? 'Social task approved.' : 'Social task rejected.' });
});

// 10. Social Reward Rules & Fraud Review
router.get('/social-rewards', (_req, res) => {
  const rules = db.prepare(`SELECT * FROM social_reward_rules`).all();
  const claims = db.prepare(`
    SELECT c.*, u.username
    FROM social_reward_claims c
    JOIN users u ON u.id = c.user_id
    ORDER BY CASE WHEN c.status IN ('flagged','pending') THEN 0 ELSE 1 END, c.created_at DESC
    LIMIT 100
  `).all();
  res.json({ success: true, data: { rules, claims } });
});

router.put('/social-rewards/:actionType', requireSuperAdmin, (req, res) => {
  const actionType = sanitizeText(req.params.actionType, 16);
  if (!['like', 'comment', 'share'].includes(actionType)) {
    res.status(400).json({ success: false, message: 'Invalid action type.' });
    return;
  }
  db.prepare(`
    UPDATE social_reward_rules
    SET is_enabled = ?, reward_amount = ?, daily_limit = ?, min_account_age_days = ?,
        min_level = ?, eligible_post_types = ?, approval_mode = ?, campaign_budget = ?,
        expires_at = ?, updated_at = ?
    WHERE action_type = ?
  `).run(
    req.body?.is_enabled ? 1 : 0,
    Math.max(0, Number(req.body?.reward_amount) || 0),
    Math.max(1, Math.floor(Number(req.body?.daily_limit) || 1)),
    Math.max(0, Math.floor(Number(req.body?.min_account_age_days) || 0)),
    Math.max(1, Math.floor(Number(req.body?.min_level) || 1)),
    ['all', 'text', 'image', 'video'].includes(req.body?.eligible_post_types) ? req.body.eligible_post_types : 'all',
    req.body?.approval_mode === 'manual' ? 'manual' : 'auto',
    Math.max(0, Number(req.body?.campaign_budget) || 0),
    sanitizeText(req.body?.expires_at, 40) || null,
    nowIso(),
    actionType
  );
  logAudit(req.authUser!.id, 'admin.social_reward_updated', 'social_reward_rule', actionType, req.body || {}, getClientIp(req));
  res.json({ success: true, message: `Social ${actionType} reward rule saved.` });
});

// 11. Moderation (Posts, Stories, Comments)
router.get('/moderation', (_req, res) => {
  const posts = db.prepare(`
    SELECT p.id, p.content, p.post_type, p.status, p.likes_count, p.comments_count, p.created_at, u.username
    FROM posts p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 60
  `).all();
  const stories = db.prepare(`
    SELECT s.id, s.caption, s.media_type, s.media_url, s.status, s.expires_at, s.created_at, u.username
    FROM stories s JOIN users u ON u.id = s.user_id ORDER BY s.created_at DESC LIMIT 40
  `).all();
  const comments = db.prepare(`
    SELECT c.id, c.post_id, c.body, c.status, c.created_at, u.username
    FROM comments c JOIN users u ON u.id = c.user_id ORDER BY c.created_at DESC LIMIT 60
  `).all();
  res.json({ success: true, data: { posts, stories, comments } });
});

router.put('/moderation/:type/:id', (req, res) => {
  const type = sanitizeText(req.params.type, 16);
  const id = Number(req.params.id);
  const status = ['active', 'hidden', 'deleted'].includes(req.body?.status) ? req.body.status : 'hidden';
  const tableMap: Record<string, string> = { post: 'posts', story: 'stories', comment: 'comments' };
  const table = tableMap[type];
  if (!table) {
    res.status(400).json({ success: false, message: 'Invalid content type.' });
    return;
  }
  db.prepare(`UPDATE ${table} SET status = ? WHERE id = ?`).run(status, id);
  logAudit(req.authUser!.id, `admin.${type}_${status}`, type, id, {}, getClientIp(req));
  res.json({ success: true, message: `${type} marked as ${status}.` });
});

// 12. Wallet Manual Adjustment (Super Admin only, audited)
router.post('/wallets/:userId/adjust', requireSuperAdmin, (req, res) => {
  const userId = Number(req.params.userId);
  const amount = Math.round((Number(req.body?.amount) || 0) * 10000) / 10000;
  const direction = req.body?.direction === 'debit' ? 'debit' : 'credit';
  const reason = sanitizeText(req.body?.reason, 200);
  if (amount <= 0 || reason.length < 3) {
    res.status(400).json({ success: false, message: 'Positive amount and reason are required.' });
    return;
  }

  try {
    runInTransaction(() => {
      if (direction === 'credit') {
        creditWalletInTx({
          userId,
          amount,
          txType: 'admin_credit',
          description: `Admin adjustment: ${reason}`,
          referenceType: 'admin',
          referenceId: req.authUser!.id,
        });
      } else {
        const w = ensureWallet(userId);
        if (w.available_balance < amount) throw new Error('INSUFFICIENT');
        const nextAvail = Math.round((w.available_balance - amount) * 10000) / 10000;
        const ts = nowIso();
        db.prepare(`UPDATE wallets SET available_balance = ?, updated_at = ? WHERE user_id = ?`).run(nextAvail, ts, userId);
        db.prepare(`
          INSERT INTO wallet_transactions (user_id, tx_type, direction, amount, balance_after, pending_after, status, reference_type, reference_id, description, created_at)
          VALUES (?, 'admin_debit', 'debit', ?, ?, ?, 'completed', 'admin', ?, ?, ?)
        `).run(userId, amount, nextAvail, w.pending_balance, req.authUser!.id, `Admin adjustment: ${reason}`, ts);
      }
    });
    logAudit(req.authUser!.id, 'admin.wallet_adjusted', 'user', userId, { amount, direction, reason }, getClientIp(req));
    res.json({ success: true, message: 'Wallet adjusted and recorded in ledger.' });
  } catch (err) {
    if ((err as Error).message === 'INSUFFICIENT') {
      res.status(400).json({ success: false, message: 'User balance is lower than debit amount.' });
      return;
    }
    res.status(500).json({ success: false, message: 'Adjustment failed.' });
  }
});

// 13. Deposits & Withdrawals Approval
router.get('/finance', (_req, res) => {
  const deposits = db.prepare(`
    SELECT d.*, u.username, u.name as user_name, m.name as method_name
    FROM deposits d
    JOIN users u ON u.id = d.user_id
    LEFT JOIN payment_methods m ON m.slug = d.method_slug
    ORDER BY CASE WHEN d.status = 'pending' THEN 0 ELSE 1 END, d.created_at DESC
    LIMIT 100
  `).all();
  const withdrawals = db.prepare(`
    SELECT w.*, u.username, u.name as user_name, m.name as method_name
    FROM withdrawals w
    JOIN users u ON u.id = w.user_id
    LEFT JOIN payment_methods m ON m.slug = w.method_slug
    ORDER BY CASE WHEN w.status = 'pending' THEN 0 ELSE 1 END, w.created_at DESC
    LIMIT 100
  `).all();
  const methods = db.prepare(`SELECT * FROM payment_methods ORDER BY id ASC`).all();
  res.json({ success: true, data: { deposits, withdrawals, methods } });
});

router.post('/deposits/:id/review', requireSuperAdmin, (req, res) => {
  const id = Number(req.params.id);
  const approve = req.body?.action === 'approve';
  const note = sanitizeText(req.body?.admin_note, 300);

  try {
    runInTransaction(() => {
      const dep = db.prepare(`SELECT * FROM deposits WHERE id = ?`).get(id) as
        | { id: number; user_id: number; amount: number; method_slug: string; status: string }
        | undefined;
      if (!dep || dep.status !== 'pending') throw new Error('NOT_PENDING');
      const ts = nowIso();
      db.prepare(`UPDATE deposits SET status = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`).run(
        approve ? 'approved' : 'rejected',
        note || null,
        ts,
        req.authUser!.id,
        id
      );
      if (approve) {
        creditWalletInTx({
          userId: dep.user_id,
          amount: dep.amount,
          txType: 'deposit',
          description: `Approved ${dep.method_slug} deposit #${dep.id}`,
          referenceType: 'deposit',
          referenceId: dep.id,
          idempotencyKey: `dep_approve:${dep.id}`,
          countAsDeposit: true,
        });
        pushNotification(dep.user_id, 'Deposit approved', `+$${dep.amount.toFixed(2)} has been credited to your wallet.`, 'wallet');
      } else {
        pushNotification(dep.user_id, 'Deposit rejected', note || `Deposit #${dep.id} could not be verified.`, 'wallet');
      }
    });
    logAudit(req.authUser!.id, approve ? 'admin.deposit_approved' : 'admin.deposit_rejected', 'deposit', id, { note }, getClientIp(req));
    res.json({ success: true, message: approve ? 'Deposit verified and credited.' : 'Deposit rejected.' });
  } catch {
    res.status(409).json({ success: false, message: 'Deposit is no longer pending.' });
  }
});

router.post('/withdrawals/:id/review', requireSuperAdmin, (req, res) => {
  const id = Number(req.params.id);
  const approve = req.body?.action === 'approve';
  const note = sanitizeText(req.body?.admin_note, 300);
  const txHash = sanitizeText(req.body?.tx_hash, 180);

  try {
    runInTransaction(() => {
      const wdr = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(id) as
        | { id: number; user_id: number; gross_amount: number; net_amount: number; method_slug: string; status: string }
        | undefined;
      if (!wdr || wdr.status !== 'pending') throw new Error('NOT_PENDING');
      const ts = nowIso();
      db.prepare(`UPDATE withdrawals SET status = ?, tx_hash = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`).run(
        approve ? 'approved' : 'rejected',
        txHash || null,
        note || null,
        ts,
        req.authUser!.id,
        id
      );

      if (approve) {
        const w = ensureWallet(wdr.user_id);
        const newWithdrawn = Math.round((w.total_withdrawn + wdr.gross_amount) * 10000) / 10000;
        db.prepare(`UPDATE wallets SET total_withdrawn = ?, updated_at = ? WHERE user_id = ?`).run(newWithdrawn, ts, wdr.user_id);
        db.prepare(`UPDATE wallet_transactions SET status = 'completed' WHERE reference_type = 'withdrawal' AND reference_id = ?`).run(wdr.id);
        pushNotification(wdr.user_id, 'Withdrawal sent', `Your $${wdr.net_amount.toFixed(2)} ${wdr.method_slug} payout has been completed.`, 'wallet');
      } else {
        // Atomic refund of locked balance
        creditWalletInTx({
          userId: wdr.user_id,
          amount: wdr.gross_amount,
          txType: 'withdrawal_refund',
          description: `Refund for rejected withdrawal #${wdr.id}`,
          referenceType: 'withdrawal_refund',
          referenceId: wdr.id,
          idempotencyKey: `wdr_refund:${wdr.id}`,
        });
        db.prepare(`UPDATE wallet_transactions SET status = 'rejected' WHERE reference_type = 'withdrawal' AND reference_id = ?`).run(wdr.id);
        pushNotification(wdr.user_id, 'Withdrawal refunded', `$${wdr.gross_amount.toFixed(2)} returned to your available balance.`, 'wallet');
      }
    });
    logAudit(req.authUser!.id, approve ? 'admin.withdrawal_approved' : 'admin.withdrawal_rejected', 'withdrawal', id, { note, txHash }, getClientIp(req));
    res.json({ success: true, message: approve ? 'Withdrawal marked paid.' : 'Withdrawal rejected and refunded.' });
  } catch {
    res.status(409).json({ success: false, message: 'Withdrawal is no longer pending.' });
  }
});

// Payment Methods Configuration
router.put('/payment-methods/:id', requireSuperAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare(`
    UPDATE payment_methods
    SET account_details = ?, instructions = ?, min_deposit = ?, max_deposit = ?,
        min_withdraw = ?, max_withdraw = ?, withdraw_fee_percent = ?, withdraw_fee_fixed = ?,
        is_enabled = ?, updated_at = ?
    WHERE id = ?
  `).run(
    sanitizeText(req.body?.account_details, 300),
    sanitizeText(req.body?.instructions, 500),
    Math.max(0.5, Number(req.body?.min_deposit) || 5),
    Math.max(1, Number(req.body?.max_deposit) || 1000),
    Math.max(0.5, Number(req.body?.min_withdraw) || 2),
    Math.max(1, Number(req.body?.max_withdraw) || 1000),
    Math.max(0, Math.min(25, Number(req.body?.withdraw_fee_percent) || 0)),
    Math.max(0, Number(req.body?.withdraw_fee_fixed) || 0),
    req.body?.is_enabled ? 1 : 0,
    nowIso(),
    id
  );
  logAudit(req.authUser!.id, 'admin.payment_method_updated', 'payment_method', id, {}, getClientIp(req));
  res.json({ success: true, message: 'Payment method updated.' });
});

// 14. Settings (Website, Referral, Google OAuth, PWA)
router.get('/settings', requireSuperAdmin, (_req, res) => {
  const rows = db.prepare(`SELECT key, value, group_name, updated_at FROM admin_settings ORDER BY group_name, key`).all();
  res.json({ success: true, data: rows });
});

router.put('/settings', requireSuperAdmin, (req, res) => {
  const entries = req.body?.settings;
  if (!entries || typeof entries !== 'object') {
    res.status(400).json({ success: false, message: 'Settings object is required.' });
    return;
  }
  const allowedKeys = new Set([
    'site_name', 'site_tagline', 'currency_symbol', 'maintenance_mode',
    'referral_commission_percent', 'referral_signup_bonus', 'referral_enabled',
    'google_oauth_enabled', 'google_client_id',
    'pwa_name', 'pwa_short_name', 'pwa_theme_color', 'pwa_background_color',
    'min_comment_length_for_reward', 'fraud_max_actions_per_minute',
  ]);
  for (const [key, val] of Object.entries(entries)) {
    if (allowedKeys.has(key)) {
      setSetting(key, sanitizeText(String(val ?? ''), 400), key.startsWith('pwa_') ? 'pwa' : key.startsWith('google_') ? 'oauth' : key.startsWith('referral_') ? 'referral' : 'general');
    }
  }
  logAudit(req.authUser!.id, 'admin.settings_updated', 'admin_settings', null, { keys: Object.keys(entries) }, getClientIp(req));
  res.json({ success: true, message: 'Platform settings saved.' });
});

// 15. Broadcast Notifications & Announcements
router.post('/announcements', requireSuperAdmin, (req, res) => {
  const title = sanitizeText(req.body?.title, 120);
  const body = sanitizeText(req.body?.body, 600);
  if (title.length < 3 || body.length < 5) {
    res.status(400).json({ success: false, message: 'Title and message are required.' });
    return;
  }
  db.prepare(`INSERT INTO announcements (title, body, is_active, created_at) VALUES (?, ?, 1, ?)`).run(title, body, nowIso());
  if (req.body?.notify_all) {
    const users = db.prepare(`SELECT id FROM users WHERE status = 'active'`).all() as Array<{ id: number }>;
    for (const u of users) {
      pushNotification(u.id, title, body, 'announcement');
    }
  }
  res.status(201).json({ success: true, message: 'Announcement published.' });
});

// 16. Support Tickets
router.get('/tickets', (_req, res) => {
  const rows = db.prepare(`
    SELECT t.*, u.username, u.email
    FROM support_tickets t
    JOIN users u ON u.id = t.user_id
    ORDER BY CASE WHEN t.status IN ('open','in_progress') THEN 0 ELSE 1 END, t.created_at DESC
  `).all();
  res.json({ success: true, data: rows });
});

router.put('/tickets/:id', (req, res) => {
  const id = Number(req.params.id);
  const status = ['open', 'in_progress', 'resolved', 'closed'].includes(req.body?.status) ? req.body.status : 'resolved';
  const reply = sanitizeText(req.body?.admin_reply, 2000);
  db.prepare(`UPDATE support_tickets SET status = ?, admin_reply = ?, updated_at = ? WHERE id = ?`).run(status, reply || null, nowIso(), id);
  const ticket = db.prepare(`SELECT user_id, subject FROM support_tickets WHERE id = ?`).get(id) as { user_id: number; subject: string } | undefined;
  if (ticket) {
    pushNotification(ticket.user_id, `Ticket update: ${ticket.subject}`, reply || `Your ticket status is now ${status}.`, 'support');
  }
  res.json({ success: true, message: 'Support ticket updated.' });
});

// 17. Reports CSV Export
router.get('/reports/csv/:type', requireSuperAdmin, (req, res) => {
  const type = req.params.type;
  let rows: Array<Record<string, unknown>> = [];
  if (type === 'earnings') {
    rows = db.prepare(`SELECT id, user_id, channel_slug, source_type, amount, status, created_at FROM earning_transactions ORDER BY created_at DESC LIMIT 1000`).all();
  } else if (type === 'deposits') {
    rows = db.prepare(`SELECT id, user_id, method_slug, amount, tx_reference, status, created_at FROM deposits ORDER BY created_at DESC LIMIT 1000`).all();
  } else if (type === 'withdrawals') {
    rows = db.prepare(`SELECT id, user_id, method_slug, gross_amount, fee_amount, net_amount, destination_account, status, created_at FROM withdrawals ORDER BY created_at DESC LIMIT 1000`).all();
  } else {
    res.status(400).json({ success: false, message: 'Unsupported report type.' });
    return;
  }

  const headers = rows.length ? Object.keys(rows[0]) : ['empty'];
  const csvEscape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.join(','), ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(','))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="minisocial_${type}_report.csv"`);
  res.send(lines.join('\n'));
});

// 18. Security & Audit Logs
router.get('/audit-logs', (_req, res) => {
  const rows = db.prepare(`
    SELECT a.*, u.username as actor_username
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_user_id
    ORDER BY a.created_at DESC
    LIMIT 150
  `).all();
  res.json({ success: true, data: rows });
});

export default router;
