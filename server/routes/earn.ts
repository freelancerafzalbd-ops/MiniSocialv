import { Router } from 'express';
import { db, runInTransaction } from '../db.ts';
import { optionalAuth, requireAuth } from '../middleware/auth.ts';
import {
  createUploader,
  generateOpaqueToken,
  getClientIp,
  nowIso,
  rateLimit,
  safeUrl,
  sanitizeText,
  sha256,
  signPayload,
  todayIsoDate,
  verifySignedPayload,
} from '../security.ts';
import { addPendingEarningInTx, recordApprovedEarningInTx } from '../services/ledger.ts';

const router = Router();
const proofUpload = createUploader('proofs', 10, false);

// 15 Dynamic Earning Channels (never hardcoded in React)
router.get('/earn/channels', optionalAuth, (req, res) => {
  const userId = req.authUser?.id || 0;
  const userLevel = req.authUser?.level || 1;
  const todayPrefix = `${todayIsoDate()}%`;
  const now = nowIso();

  const rows = db.prepare(`SELECT * FROM earning_channels ORDER BY sort_order ASC`).all() as Array<{
    id: number;
    slug: string;
    title: string;
    description: string;
    category: string;
    route_key: string;
    reward_amount: number;
    daily_limit: number;
    min_level: number;
    approval_mode: string;
    is_enabled: number;
    starts_at: string | null;
    ends_at: string | null;
  }>;

  const enriched = rows.map((ch) => {
    const doneToday =
      userId > 0
        ? (db.prepare(`
            SELECT COUNT(*) as c FROM earning_transactions
            WHERE user_id = ? AND channel_slug = ? AND created_at LIKE ? AND status IN ('approved','pending')
          `).get(userId, ch.slug, todayPrefix) as { c: number }).c
        : 0;
    const totalCompleted =
      userId > 0
        ? (db.prepare(`SELECT COUNT(*) as c FROM earning_transactions WHERE user_id = ? AND channel_slug = ? AND status = 'approved'`).get(userId, ch.slug) as { c: number }).c
        : 0;
    const totalEarned =
      userId > 0
        ? (db.prepare(`SELECT COALESCE(SUM(amount), 0) as s FROM earning_transactions WHERE user_id = ? AND channel_slug = ? AND status = 'approved'`).get(userId, ch.slug) as { s: number }).s
        : 0;

    const dateOk = (!ch.starts_at || ch.starts_at <= now) && (!ch.ends_at || ch.ends_at >= now);
    const eligible = Boolean(ch.is_enabled) && dateOk && userLevel >= ch.min_level && doneToday < ch.daily_limit;

    return {
      ...ch,
      done_today: doneToday,
      total_completed: totalCompleted,
      total_earned: totalEarned,
      eligible,
    };
  });

  res.json({ success: true, data: enriched });
});

// User earning history ledger
router.get('/earn/history', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT id, channel_slug, source_type, source_id, amount, status, note, created_at, reviewed_at
    FROM earning_transactions
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.authUser!.id);
  res.json({ success: true, data: rows });
});

// Daily Check-In status & calendar
router.get('/earn/daily-checkin', requireAuth, (req, res) => {
  const config = db.prepare(`SELECT day_number, reward_amount, label FROM daily_checkin_config ORDER BY day_number ASC`).all();
  const history = db.prepare(`SELECT checkin_date, streak_day, reward_amount, created_at FROM daily_checkins WHERE user_id = ? ORDER BY checkin_date DESC LIMIT 30`).all(
    req.authUser!.id
  ) as Array<{ checkin_date: string; streak_day: number; reward_amount: number }>;

  const today = todayIsoDate();
  const claimedToday = history.some((h) => h.checkin_date === today);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const latest = history[0];
  let currentStreak = 0;
  if (claimedToday && latest) {
    currentStreak = latest.streak_day;
  } else if (latest && latest.checkin_date === yesterday) {
    currentStreak = latest.streak_day;
  }
  const nextDay = currentStreak >= 7 ? 1 : currentStreak + 1;

  res.json({
    success: true,
    data: {
      config,
      history,
      claimed_today: claimedToday,
      current_streak: currentStreak,
      next_day: nextDay,
    },
  });
});

router.post('/earn/daily-checkin/claim', requireAuth, rateLimit('checkin', 10, 60 * 1000), (req, res) => {
  const channel = db.prepare(`SELECT is_enabled FROM earning_channels WHERE slug = 'daily_checkin'`).get() as { is_enabled: number } | undefined;
  if (!channel?.is_enabled) {
    res.status(403).json({ success: false, message: 'Daily check-in is currently paused by the administrator.' });
    return;
  }

  const today = todayIsoDate();
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const ip = getClientIp(req);

  try {
    const result = runInTransaction(() => {
      const existing = db.prepare(`SELECT id FROM daily_checkins WHERE user_id = ? AND checkin_date = ?`).get(req.authUser!.id, today);
      if (existing) {
        throw new Error('ALREADY_CLAIMED');
      }
      const last = db.prepare(`SELECT checkin_date, streak_day FROM daily_checkins WHERE user_id = ? ORDER BY checkin_date DESC LIMIT 1`).get(req.authUser!.id) as
        | { checkin_date: string; streak_day: number }
        | undefined;
      const streakDay = last && last.checkin_date === yesterday ? (last.streak_day >= 7 ? 1 : last.streak_day + 1) : 1;
      const cfg = db.prepare(`SELECT reward_amount FROM daily_checkin_config WHERE day_number = ?`).get(streakDay) as { reward_amount: number };
      const reward = Number(cfg?.reward_amount || 0.02);

      const ins = db.prepare(`
        INSERT INTO daily_checkins (user_id, checkin_date, streak_day, reward_amount, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(req.authUser!.id, today, streakDay, reward, nowIso());

      recordApprovedEarningInTx({
        userId: req.authUser!.id,
        channelSlug: 'daily_checkin',
        sourceType: 'daily_checkin',
        sourceId: Number(ins.lastInsertRowid),
        amount: reward,
        note: `Daily check-in Day ${streakDay} reward`,
        ip,
        idempotencyKey: `checkin:${req.authUser!.id}:${today}`,
      });

      return { streak_day: streakDay, reward_amount: reward };
    });

    res.json({ success: true, message: `Day ${result.streak_day} reward claimed (+$${result.reward_amount.toFixed(2)})!`, data: result });
  } catch (err) {
    if ((err as Error).message === 'ALREADY_CLAIMED') {
      res.status(409).json({ success: false, message: 'You have already claimed today’s check-in reward.' });
      return;
    }
    res.status(500).json({ success: false, message: 'Could not claim check-in reward.' });
  }
});

// Micro Jobs
router.get('/earn/jobs', requireAuth, (req, res) => {
  const todayPrefix = `${todayIsoDate()}%`;
  const jobs = db.prepare(`
    SELECT j.*,
           (SELECT COUNT(*) FROM job_submissions js WHERE js.job_id = j.id AND js.user_id = ? AND js.created_at LIKE ?) as my_today_submissions
    FROM micro_jobs j
    WHERE j.status = 'active' AND j.used_slots < j.total_slots
    ORDER BY j.reward_amount DESC, j.created_at DESC
  `).all(req.authUser!.id, todayPrefix);

  const submissions = db.prepare(`
    SELECT s.id, s.job_id, s.proof_text, s.screenshot_url, s.reward_amount, s.status, s.admin_note, s.created_at, s.reviewed_at,
           j.title as job_title
    FROM job_submissions s
    JOIN micro_jobs j ON j.id = s.job_id
    WHERE s.user_id = ?
    ORDER BY s.created_at DESC
    LIMIT 50
  `).all(req.authUser!.id);

  res.json({ success: true, data: { jobs, submissions } });
});

router.post('/earn/jobs/:id/submit', requireAuth, rateLimit('job_submit', 15, 5 * 60 * 1000), proofUpload.single('screenshot'), (req, res) => {
  const jobId = Number(req.params.id);
  const proofText = sanitizeText(req.body?.proof_text, 2000);
  if (proofText.length < 5) {
    res.status(400).json({ success: false, message: 'Please provide clear proof details (at least 5 characters).' });
    return;
  }

  const ip = getClientIp(req);
  const screenshotUrl = req.file ? `/uploads/proofs/${req.file.filename}` : null;
  const todayPrefix = `${todayIsoDate()}%`;

  try {
    const subId = runInTransaction(() => {
      const job = db.prepare(`SELECT * FROM micro_jobs WHERE id = ? AND status = 'active'`).get(jobId) as
        | { id: number; title: string; reward_amount: number; daily_limit_per_user: number; total_slots: number; used_slots: number; min_level: number }
        | undefined;
      if (!job) throw new Error('NOT_FOUND');
      if (job.used_slots >= job.total_slots) throw new Error('FULL');
      if (req.authUser!.level < job.min_level) throw new Error('LEVEL');

      const countToday = (db.prepare(`
        SELECT COUNT(*) as c FROM job_submissions WHERE job_id = ? AND user_id = ? AND created_at LIKE ?
      `).get(jobId, req.authUser!.id, todayPrefix) as { c: number }).c;
      if (countToday >= job.daily_limit_per_user) throw new Error('LIMIT');

      const ins = db.prepare(`
        INSERT INTO job_submissions (job_id, user_id, proof_text, screenshot_url, reward_amount, status, ip_address, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
      `).run(jobId, req.authUser!.id, proofText, screenshotUrl, job.reward_amount, ip, nowIso());
      const sid = Number(ins.lastInsertRowid);

      db.prepare(`UPDATE micro_jobs SET used_slots = used_slots + 1 WHERE id = ?`).run(jobId);
      addPendingEarningInTx({
        userId: req.authUser!.id,
        channelSlug: 'micro_jobs',
        sourceType: 'micro_job',
        sourceId: sid,
        amount: job.reward_amount,
        note: `Micro job submission: ${job.title}`,
        ip,
      });
      return sid;
    });

    res.status(201).json({
      success: true,
      message: 'Submission uploaded and added to pending review queue.',
      data: { id: subId, screenshot_url: screenshotUrl },
    });
  } catch (err) {
    const code = (err as Error).message;
    const map: Record<string, [number, string]> = {
      NOT_FOUND: [404, 'Micro job not found or paused.'],
      FULL: [409, 'All slots for this micro job have been claimed.'],
      LEVEL: [403, 'Your account level does not meet the requirement for this job.'],
      LIMIT: [429, 'Daily submission limit reached for this job.'],
    };
    const [status, message] = map[code] || [500, 'Could not submit micro job proof.'];
    res.status(status).json({ success: false, message });
  }
});

// PTC Advertisements (server-side signed session + elapsed time verification)
router.get('/earn/ptc', requireAuth, (req, res) => {
  const todayPrefix = `${todayIsoDate()}%`;
  const ads = db.prepare(`
    SELECT a.id, a.title, a.description, a.target_url, a.reward_amount, a.duration_seconds,
           a.daily_limit_per_user, a.total_views_bought, a.impressions_count, a.clicks_count, a.status,
           (SELECT COUNT(*) FROM ptc_views v WHERE v.ad_id = a.id AND v.user_id = ? AND v.status = 'completed' AND v.completed_at LIKE ?) as my_today_views
    FROM ptc_ads a
    WHERE a.status = 'active' AND a.clicks_count < a.total_views_bought
    ORDER BY a.reward_amount DESC
  `).all(req.authUser!.id, todayPrefix);

  const myCampaigns = db.prepare(`SELECT * FROM ptc_ads WHERE advertiser_id = ? ORDER BY created_at DESC`).all(req.authUser!.id);
  res.json({ success: true, data: { ads, my_campaigns: myCampaigns } });
});

router.post('/earn/ptc/:id/start', requireAuth, rateLimit('ptc_start', 30, 5 * 60 * 1000), (req, res) => {
  const adId = Number(req.params.id);
  const todayPrefix = `${todayIsoDate()}%`;
  const ad = db.prepare(`SELECT * FROM ptc_ads WHERE id = ? AND status = 'active'`).get(adId) as
    | { id: number; target_url: string; reward_amount: number; duration_seconds: number; daily_limit_per_user: number; total_views_bought: number; clicks_count: number }
    | undefined;
  if (!ad) {
    res.status(404).json({ success: false, message: 'Ad not found or paused.' });
    return;
  }
  const doneToday = (db.prepare(`
    SELECT COUNT(*) as c FROM ptc_views WHERE ad_id = ? AND user_id = ? AND status = 'completed' AND completed_at LIKE ?
  `).get(adId, req.authUser!.id, todayPrefix) as { c: number }).c;
  if (doneToday >= ad.daily_limit_per_user) {
    res.status(429).json({ success: false, message: 'Daily limit reached for this advertisement.' });
    return;
  }

  const nonce = generateOpaqueToken(16);
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const token = signPayload({ uid: req.authUser!.id, adId, nonce, startedAtMs, dur: ad.duration_seconds });

  db.prepare(`UPDATE ptc_ads SET impressions_count = impressions_count + 1 WHERE id = ?`).run(adId);
  db.prepare(`
    INSERT INTO ptc_views (ad_id, user_id, session_token_hash, started_at, duration_required, status, reward_amount, ip_address)
    VALUES (?, ?, ?, ?, ?, 'started', ?, ?)
  `).run(adId, req.authUser!.id, sha256(token), startedAt, ad.duration_seconds, ad.reward_amount, getClientIp(req));

  res.json({
    success: true,
    data: {
      session_token: token,
      duration_seconds: ad.duration_seconds,
      target_url: ad.target_url,
      started_at: startedAt,
    },
  });
});

router.post('/earn/ptc/:id/complete', requireAuth, rateLimit('ptc_complete', 30, 5 * 60 * 1000), (req, res) => {
  const adId = Number(req.params.id);
  const token = sanitizeText(req.body?.session_token, 1024);
  const payload = verifySignedPayload<{ uid: number; adId: number; nonce: string; startedAtMs: number; dur: number }>(token);
  if (!payload || payload.uid !== req.authUser!.id || payload.adId !== adId) {
    res.status(400).json({ success: false, message: 'Invalid PTC session token.' });
    return;
  }

  const elapsedSeconds = (Date.now() - payload.startedAtMs) / 1000;
  if (elapsedSeconds < payload.dur) {
    res.status(400).json({
      success: false,
      message: `Server timer check failed. Please wait ${Math.ceil(payload.dur - elapsedSeconds)} more second(s).`,
    });
    return;
  }

  const tokenHash = sha256(token);
  const ip = getClientIp(req);
  try {
    const earned = runInTransaction(() => {
      const view = db.prepare(`SELECT id, status, reward_amount FROM ptc_views WHERE session_token_hash = ? AND user_id = ?`).get(tokenHash, req.authUser!.id) as
        | { id: number; status: string; reward_amount: number }
        | undefined;
      if (!view) throw new Error('MISSING_VIEW');
      if (view.status !== 'started') throw new Error('ALREADY_USED');

      const ts = nowIso();
      db.prepare(`UPDATE ptc_views SET status = 'completed', completed_at = ? WHERE id = ?`).run(ts, view.id);
      db.prepare(`UPDATE ptc_ads SET clicks_count = clicks_count + 1 WHERE id = ?`).run(adId);
      recordApprovedEarningInTx({
        userId: req.authUser!.id,
        channelSlug: 'ptc_ads',
        sourceType: 'ptc_view',
        sourceId: view.id,
        amount: view.reward_amount,
        note: `Verified PTC ad view #${adId}`,
        ip,
        idempotencyKey: `ptc:${view.id}`,
      });
      return view.reward_amount;
    });

    res.json({ success: true, message: `Verified! +$${earned.toFixed(4)} credited.`, data: { amount: earned } });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === 'ALREADY_USED') {
      res.status(409).json({ success: false, message: 'This PTC view was already claimed.' });
      return;
    }
    res.status(400).json({ success: false, message: 'Could not verify PTC completion.' });
  }
});

// Advertiser campaign submission (goes to admin approval queue)
router.post('/earn/ptc/campaigns', requireAuth, (req, res) => {
  const title = sanitizeText(req.body?.title, 100);
  const description = sanitizeText(req.body?.description, 300);
  const targetUrl = safeUrl(req.body?.target_url);
  const totalViews = Math.min(50000, Math.max(50, Math.floor(Number(req.body?.total_views) || 100)));
  const durationSeconds = Math.min(60, Math.max(5, Math.floor(Number(req.body?.duration_seconds) || 10)));
  const rewardAmount = Math.max(0.005, Math.min(1, Number(req.body?.reward_amount) || 0.015));

  if (title.length < 3 || !targetUrl) {
    res.status(400).json({ success: false, message: 'Valid campaign title and http(s) URL are required.' });
    return;
  }

  const ins = db.prepare(`
    INSERT INTO ptc_ads (advertiser_id, title, description, target_url, reward_amount, duration_seconds, daily_limit_per_user, total_views_bought, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'pending', ?)
  `).run(req.authUser!.id, title, description, targetUrl, rewardAmount, durationSeconds, totalViews, nowIso());

  res.status(201).json({ success: true, message: 'Campaign submitted for admin approval.', data: { id: Number(ins.lastInsertRowid) } });
});

// Short Links (signed server verification token)
router.get('/earn/short-links', requireAuth, (req, res) => {
  const todayPrefix = `${todayIsoDate()}%`;
  const links = db.prepare(`
    SELECT l.*,
           (SELECT COUNT(*) FROM short_link_completions c WHERE c.link_id = l.id AND c.user_id = ? AND c.status = 'completed' AND c.completed_at LIKE ?) as my_today_done
    FROM short_links l
    WHERE l.status = 'active'
    ORDER BY l.reward_amount DESC
  `).all(req.authUser!.id, todayPrefix);
  res.json({ success: true, data: links });
});

router.post('/earn/short-links/:id/start', requireAuth, rateLimit('link_start', 20, 5 * 60 * 1000), (req, res) => {
  const linkId = Number(req.params.id);
  const todayPrefix = `${todayIsoDate()}%`;
  const link = db.prepare(`SELECT * FROM short_links WHERE id = ? AND status = 'active'`).get(linkId) as
    | { id: number; target_url: string; reward_amount: number; daily_limit_per_user: number; min_wait_seconds: number }
    | undefined;
  if (!link) {
    res.status(404).json({ success: false, message: 'Short link not found.' });
    return;
  }
  const doneToday = (db.prepare(`
    SELECT COUNT(*) as c FROM short_link_completions WHERE link_id = ? AND user_id = ? AND status = 'completed' AND completed_at LIKE ?
  `).get(linkId, req.authUser!.id, todayPrefix) as { c: number }).c;
  if (doneToday >= link.daily_limit_per_user) {
    res.status(429).json({ success: false, message: 'Daily limit reached for this short link.' });
    return;
  }

  const nonce = generateOpaqueToken(18);
  const startedAtMs = Date.now();
  const token = signPayload({ uid: req.authUser!.id, linkId, nonce, startedAtMs, wait: link.min_wait_seconds });

  db.prepare(`
    INSERT INTO short_link_completions (link_id, user_id, verification_nonce, started_at, reward_amount, status, ip_address)
    VALUES (?, ?, ?, ?, ?, 'started', ?)
  `).run(linkId, req.authUser!.id, sha256(nonce), new Date(startedAtMs).toISOString(), link.reward_amount, getClientIp(req));

  res.json({
    success: true,
    data: {
      verification_token: token,
      target_url: link.target_url,
      min_wait_seconds: link.min_wait_seconds,
    },
  });
});

router.post('/earn/short-links/:id/verify', requireAuth, rateLimit('link_verify', 20, 5 * 60 * 1000), (req, res) => {
  const linkId = Number(req.params.id);
  const token = sanitizeText(req.body?.verification_token, 1024);
  const payload = verifySignedPayload<{ uid: number; linkId: number; nonce: string; startedAtMs: number; wait: number }>(token);
  if (!payload || payload.uid !== req.authUser!.id || payload.linkId !== linkId) {
    res.status(400).json({ success: false, message: 'Invalid verification signature.' });
    return;
  }
  const elapsed = (Date.now() - payload.startedAtMs) / 1000;
  if (elapsed < payload.wait) {
    res.status(400).json({ success: false, message: `Please wait ${Math.ceil(payload.wait - elapsed)}s before verifying.` });
    return;
  }

  const nonceHash = sha256(payload.nonce);
  try {
    const amount = runInTransaction(() => {
      const row = db.prepare(`SELECT id, status, reward_amount FROM short_link_completions WHERE verification_nonce = ? AND user_id = ?`).get(nonceHash, req.authUser!.id) as
        | { id: number; status: string; reward_amount: number }
        | undefined;
      if (!row || row.status !== 'started') throw new Error('USED');
      db.prepare(`UPDATE short_link_completions SET status = 'completed', completed_at = ? WHERE id = ?`).run(nowIso(), row.id);
      db.prepare(`UPDATE short_links SET total_completions = total_completions + 1 WHERE id = ?`).run(linkId);
      recordApprovedEarningInTx({
        userId: req.authUser!.id,
        channelSlug: 'short_links',
        sourceType: 'short_link',
        sourceId: row.id,
        amount: row.reward_amount,
        note: `Verified short link #${linkId}`,
        ip: getClientIp(req),
        idempotencyKey: `shortlink:${row.id}`,
      });
      return row.reward_amount;
    });
    res.json({ success: true, message: `Short link verified! +$${amount.toFixed(4)} credited.`, data: { amount } });
  } catch {
    res.status(409).json({ success: false, message: 'This short link token has already been used.' });
  }
});

// Surveys
router.get('/earn/surveys', requireAuth, (req, res) => {
  const todayPrefix = `${todayIsoDate()}%`;
  const rows = db.prepare(`
    SELECT s.*,
           (SELECT COUNT(*) FROM survey_submissions ss WHERE ss.survey_id = s.id AND ss.user_id = ? AND ss.created_at LIKE ?) as my_today_done
    FROM surveys s
    WHERE s.status = 'active'
    ORDER BY s.reward_amount DESC
  `).all(req.authUser!.id, todayPrefix) as Array<Record<string, unknown> & { questions_json: string }>;

  const surveys = rows.map((r) => ({
    ...r,
    questions: (() => {
      try {
        return JSON.parse(r.questions_json);
      } catch {
        return [];
      }
    })(),
  }));

  const submissions = db.prepare(`
    SELECT ss.id, ss.survey_id, ss.reward_amount, ss.status, ss.admin_note, ss.created_at, s.title as survey_title
    FROM survey_submissions ss
    JOIN surveys s ON s.id = ss.survey_id
    WHERE ss.user_id = ?
    ORDER BY ss.created_at DESC
    LIMIT 30
  `).all(req.authUser!.id);

  res.json({ success: true, data: { surveys, submissions } });
});

router.post('/earn/surveys/:id/submit', requireAuth, (req, res) => {
  const surveyId = Number(req.params.id);
  const answers = req.body?.answers;
  if (!answers || typeof answers !== 'object') {
    res.status(400).json({ success: false, message: 'Please complete all survey answers.' });
    return;
  }
  const todayPrefix = `${todayIsoDate()}%`;
  const ip = getClientIp(req);

  try {
    const result = runInTransaction(() => {
      const survey = db.prepare(`SELECT * FROM surveys WHERE id = ? AND status = 'active'`).get(surveyId) as
        | { id: number; title: string; reward_amount: number; min_level: number; daily_limit_per_user: number; approval_mode: 'auto' | 'manual' }
        | undefined;
      if (!survey) throw new Error('NOT_FOUND');
      if (req.authUser!.level < survey.min_level) throw new Error('LEVEL');

      const countToday = (db.prepare(`SELECT COUNT(*) as c FROM survey_submissions WHERE survey_id = ? AND user_id = ? AND created_at LIKE ?`).get(surveyId, req.authUser!.id, todayPrefix) as { c: number }).c;
      if (countToday >= survey.daily_limit_per_user) throw new Error('LIMIT');

      const status = survey.approval_mode === 'auto' ? 'approved' : 'pending';
      const ins = db.prepare(`
        INSERT INTO survey_submissions (survey_id, user_id, answers_json, reward_amount, status, created_at, reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(surveyId, req.authUser!.id, JSON.stringify(answers), survey.reward_amount, status, nowIso(), status === 'approved' ? nowIso() : null);
      const sid = Number(ins.lastInsertRowid);

      if (status === 'approved') {
        recordApprovedEarningInTx({
          userId: req.authUser!.id,
          channelSlug: 'surveys',
          sourceType: 'survey',
          sourceId: sid,
          amount: survey.reward_amount,
          note: `Survey completed: ${survey.title}`,
          ip,
          idempotencyKey: `survey:${sid}`,
        });
      } else {
        addPendingEarningInTx({
          userId: req.authUser!.id,
          channelSlug: 'surveys',
          sourceType: 'survey',
          sourceId: sid,
          amount: survey.reward_amount,
          note: `Survey review: ${survey.title}`,
          ip,
        });
      }
      return { id: sid, status, reward_amount: survey.reward_amount };
    });

    res.status(201).json({
      success: true,
      message: result.status === 'approved' ? `Survey rewarded (+$${result.reward_amount.toFixed(2)})!` : 'Survey submitted for review.',
      data: result,
    });
  } catch (err) {
    const code = (err as Error).message;
    if (code === 'LIMIT') {
      res.status(429).json({ success: false, message: 'You have already submitted this survey today.' });
      return;
    }
    res.status(400).json({ success: false, message: 'Could not submit survey.' });
  }
});

// Social Tasks (Facebook, YouTube, Instagram, TikTok — manual proof review)
router.get('/earn/social-tasks', requireAuth, (req, res) => {
  const todayPrefix = `${todayIsoDate()}%`;
  const tasks = db.prepare(`
    SELECT t.*,
           (SELECT COUNT(*) FROM social_task_submissions s WHERE s.task_id = t.id AND s.user_id = ? AND s.created_at LIKE ?) as my_today_done
    FROM social_tasks t
    WHERE t.status = 'active'
    ORDER BY t.platform ASC, t.reward_amount DESC
  `).all(req.authUser!.id, todayPrefix);

  const submissions = db.prepare(`
    SELECT s.*, t.title as task_title, t.platform
    FROM social_task_submissions s
    JOIN social_tasks t ON t.id = s.task_id
    WHERE s.user_id = ?
    ORDER BY s.created_at DESC
    LIMIT 40
  `).all(req.authUser!.id);

  res.json({ success: true, data: { tasks, submissions } });
});

router.post('/earn/social-tasks/:id/submit', requireAuth, proofUpload.single('screenshot'), (req, res) => {
  const taskId = Number(req.params.id);
  const accountHandle = sanitizeText(req.body?.account_handle, 100);
  const proofUrl = safeUrl(req.body?.proof_url || '');
  if (accountHandle.length < 2) {
    res.status(400).json({ success: false, message: 'Please enter the social account handle used.' });
    return;
  }
  const screenshotUrl = req.file ? `/uploads/proofs/${req.file.filename}` : null;
  const todayPrefix = `${todayIsoDate()}%`;
  const ip = getClientIp(req);

  try {
    const sid = runInTransaction(() => {
      const task = db.prepare(`SELECT * FROM social_tasks WHERE id = ? AND status = 'active'`).get(taskId) as
        | { id: number; platform: string; title: string; reward_amount: number; daily_limit_per_user: number }
        | undefined;
      if (!task) throw new Error('NOT_FOUND');

      const countToday = (db.prepare(`SELECT COUNT(*) as c FROM social_task_submissions WHERE task_id = ? AND user_id = ? AND created_at LIKE ?`).get(taskId, req.authUser!.id, todayPrefix) as { c: number }).c;
      if (countToday >= task.daily_limit_per_user) throw new Error('LIMIT');

      const ins = db.prepare(`
        INSERT INTO social_task_submissions (task_id, user_id, account_handle, proof_url, screenshot_url, reward_amount, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(taskId, req.authUser!.id, accountHandle, proofUrl, screenshotUrl, task.reward_amount, nowIso());
      const id = Number(ins.lastInsertRowid);

      addPendingEarningInTx({
        userId: req.authUser!.id,
        channelSlug: `${task.platform}_tasks`,
        sourceType: 'social_task',
        sourceId: id,
        amount: task.reward_amount,
        note: `${task.platform} task: ${task.title}`,
        ip,
      });
      return id;
    });

    res.status(201).json({ success: true, message: 'Evidence submitted for manual verification.', data: { id: sid } });
  } catch (err) {
    const code = (err as Error).message;
    if (code === 'LIMIT') {
      res.status(429).json({ success: false, message: 'Daily limit reached for this task.' });
      return;
    }
    res.status(400).json({ success: false, message: 'Could not submit social task evidence.' });
  }
});

export default router;
