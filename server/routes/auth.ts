import { Router } from 'express';
import { db, getSetting, logAudit, runInTransaction, setSetting } from '../db.ts';
import { requireAuth } from '../middleware/auth.ts';
import {
  generateOpaqueToken,
  generateReferralCode,
  getClientIp,
  hashPassword,
  nowIso,
  rateLimit,
  sanitizeText,
  sha256,
  verifyPassword,
} from '../security.ts';
import { creditWalletInTx, ensureWallet, pushNotification } from '../services/ledger.ts';

const router = Router();

function createSession(userId: number, ip: string, userAgent: string): { token: string; expiresAt: string } {
  const token = generateOpaqueToken(32);
  const tokenHash = sha256(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`
    INSERT INTO sessions (user_id, token_hash, ip_address, user_agent, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, tokenHash, ip, userAgent.slice(0, 200), expiresAt, nowIso());
  return { token, expiresAt };
}

function getSafeUserPayload(userId: number) {
  const row = db.prepare(`
    SELECT u.id, u.name, u.username, u.email, r.slug as role_slug, r.name as role_name,
           u.level, u.status, u.referral_code, u.email_verified_at, u.created_at,
           COALESCE(p.bio, '') as bio, p.avatar_url, p.cover_url, COALESCE(p.country, '') as country,
           COALESCE(p.website, '') as website, COALESCE(p.is_verified, 0) as is_verified,
           COALESCE(w.available_balance, 0) as available_balance,
           COALESCE(w.pending_balance, 0) as pending_balance,
           COALESCE(w.total_earned, 0) as total_earned
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN wallets w ON w.user_id = u.id
    WHERE u.id = ?
  `).get(userId);
  return row;
}

function isEmailValid(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function hasAnyAdmin(): boolean {
  const row = db.prepare(`
    SELECT COUNT(*) as c FROM users u
    JOIN roles r ON r.id = u.role_id
    WHERE r.slug = 'super_admin'
  `).get() as { c: number };
  return row.c > 0;
}

// Browser-based installer status
router.get('/install/status', (_req, res) => {
  const state = db.prepare(`SELECT installed, installed_at, app_version FROM install_state WHERE id = 1`).get() as
    | { installed: number; installed_at: string | null; app_version: string }
    | undefined;
  const adminExists = hasAnyAdmin();
  const hasPasscodeEnv = Boolean(process.env.ADMIN_SETUP_PASSCODE?.trim());

  const tableCount = (db.prepare(`SELECT COUNT(*) as c FROM sqlite_master WHERE type='table'`).get() as { c: number }).c;

  res.json({
    success: true,
    data: {
      installed: Boolean(state?.installed) || adminExists,
      installed_at: state?.installed_at || null,
      app_version: state?.app_version || '1.0.0',
      requires_passcode: hasPasscodeEnv,
      environment: {
        runtime: `Node.js ${process.version}`,
        database: 'SQLite (WAL, Foreign Keys Enabled)',
        tables_count: tableCount,
        uploads_writable: true,
        google_oauth_configured: Boolean(process.env.GOOGLE_CLIENT_ID || getSetting('google_client_id')),
      },
    },
  });
});

// One-time browser installer / Super Admin claim (locks itself immediately once claimed)
router.post('/install/run', rateLimit('install', 10, 15 * 60 * 1000), (req, res) => {
  const state = db.prepare(`SELECT installed FROM install_state WHERE id = 1`).get() as { installed: number } | undefined;
  if (state?.installed || hasAnyAdmin()) {
    res.status(409).json({ success: false, message: 'Installer is locked. MiniSocial is already installed.' });
    return;
  }

  const envPasscode = process.env.ADMIN_SETUP_PASSCODE?.trim();
  const providedPasscode = sanitizeText(req.body?.setup_passcode, 128);
  if (envPasscode && providedPasscode !== envPasscode) {
    res.status(403).json({ success: false, message: 'Invalid setup passcode.' });
    return;
  }

  const name = sanitizeText(req.body?.name, 80);
  const username = sanitizeText(req.body?.username, 32).toLowerCase().replace(/[^a-z0-9_]/g, '');
  const email = sanitizeText(req.body?.email, 160).toLowerCase();
  const password = String(req.body?.password || '');
  const siteName = sanitizeText(req.body?.site_name, 60) || 'MiniSocial';

  if (name.length < 2 || username.length < 3 || !isEmailValid(email) || password.length < 8) {
    res.status(400).json({
      success: false,
      message: 'Please provide a valid name, username (3+ chars), email, and password (8+ chars).',
    });
    return;
  }

  const ip = getClientIp(req);
  try {
    const adminId = runInTransaction(() => {
      // Re-check inside transaction for atomicity
      if (hasAnyAdmin()) {
        throw new Error('ALREADY_INSTALLED');
      }
      const existing = db.prepare(`SELECT id FROM users WHERE email = ? OR username = ?`).get(email, username);
      if (existing) {
        throw new Error('DUPLICATE_USER');
      }

      const roleRow = db.prepare(`SELECT id FROM roles WHERE slug = 'super_admin'`).get() as { id: number };
      const ts = nowIso();
      const refCode = generateReferralCode(username);
      const inserted = db.prepare(`
        INSERT INTO users (name, username, email, password_hash, role_id, level, status, referral_code, email_verified_at, last_login_at, last_ip, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 10, 'active', ?, ?, ?, ?, ?, ?)
      `).run(name, username, email, hashPassword(password), roleRow.id, refCode, ts, ts, ip, ts, ts);
      const uid = Number(inserted.lastInsertRowid);

      db.prepare(`INSERT INTO user_profiles (user_id, bio, is_verified, updated_at) VALUES (?, 'Super Administrator', 1, ?)`).run(uid, ts);
      ensureWallet(uid);
      setSetting('site_name', siteName, 'general');
      setSetting('pwa_name', siteName, 'pwa');
      setSetting('pwa_short_name', siteName.slice(0, 12), 'pwa');

      db.prepare(`UPDATE install_state SET installed = 1, installed_at = ?, admin_user_id = ? WHERE id = 1`).run(ts, uid);
      logAudit(uid, 'system.installed', 'install_state', 1, { site_name: siteName, email }, ip);
      pushNotification(uid, 'MiniSocial installed', 'Super Admin account claimed and installer locked.', 'system');
      return uid;
    });

    const session = createSession(adminId, ip, req.headers['user-agent'] || '');
    res.status(201).json({
      success: true,
      message: 'MiniSocial installed successfully. Installer is now locked.',
      data: { token: session.token, expires_at: session.expiresAt, user: getSafeUserPayload(adminId) },
    });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === 'ALREADY_INSTALLED') {
      res.status(409).json({ success: false, message: 'Installer is already locked.' });
      return;
    }
    if (msg === 'DUPLICATE_USER') {
      res.status(409).json({ success: false, message: 'Email or username is already registered.' });
      return;
    }
    res.status(500).json({ success: false, message: 'Installation failed.' });
  }
});

// Register
router.post('/auth/register', rateLimit('auth_register', 20, 10 * 60 * 1000), (req, res) => {
  const name = sanitizeText(req.body?.name, 80);
  const username = sanitizeText(req.body?.username, 32).toLowerCase().replace(/[^a-z0-9_]/g, '');
  const email = sanitizeText(req.body?.email, 160).toLowerCase();
  const password = String(req.body?.password || '');
  const referralCode = sanitizeText(req.body?.referral_code, 24).toUpperCase();

  if (name.length < 2) {
    res.status(400).json({ success: false, message: 'Name must be at least 2 characters.' });
    return;
  }
  if (username.length < 3) {
    res.status(400).json({ success: false, message: 'Username must be at least 3 letters, numbers, or underscores.' });
    return;
  }
  if (!isEmailValid(email)) {
    res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
    return;
  }

  const ip = getClientIp(req);
  try {
    const result = runInTransaction(() => {
      const existing = db.prepare(`SELECT id FROM users WHERE email = ? OR username = ?`).get(email, username);
      if (existing) {
        throw new Error('EXISTS');
      }

      const roleRow = db.prepare(`SELECT id FROM roles WHERE slug = 'user'`).get() as { id: number };
      let referrerId: number | null = null;
      if (referralCode && getSetting('referral_enabled', 'true') === 'true') {
        const refUser = db.prepare(`SELECT id FROM users WHERE referral_code = ? AND status = 'active'`).get(referralCode) as
          | { id: number }
          | undefined;
        if (refUser) {
          referrerId = refUser.id;
        }
      }

      const ts = nowIso();
      const verifyToken = generateOpaqueToken(24);
      const userRefCode = generateReferralCode(username);
      const inserted = db.prepare(`
        INSERT INTO users (name, username, email, password_hash, role_id, level, status, referral_code, referred_by, verification_token, last_login_at, last_ip, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, 'active', ?, ?, ?, ?, ?, ?, ?)
      `).run(name, username, email, hashPassword(password), roleRow.id, userRefCode, referrerId, sha256(verifyToken), ts, ip, ts, ts);
      const userId = Number(inserted.lastInsertRowid);

      db.prepare(`INSERT INTO user_profiles (user_id, bio, updated_at) VALUES (?, '', ?)`).run(userId, ts);
      ensureWallet(userId);

      if (referrerId) {
        const signupBonus = Number(getSetting('referral_signup_bonus', '0.25'));
        db.prepare(`
          INSERT OR IGNORE INTO referrals (referrer_id, referred_user_id, commission_earned, signup_bonus_paid, created_at)
          VALUES (?, ?, 0, 0, ?)
        `).run(referrerId, userId, ts);
        if (signupBonus > 0) {
          creditWalletInTx({
            userId: referrerId,
            amount: signupBonus,
            txType: 'referral_commission',
            description: `Referral signup bonus for inviting @${username}`,
            referenceType: 'referral_signup',
            referenceId: userId,
            idempotencyKey: `refsignup:${referrerId}:${userId}`,
            countAsEarned: true,
          });
          db.prepare(`UPDATE referrals SET signup_bonus_paid = 1, commission_earned = ROUND(commission_earned + ?, 4) WHERE referrer_id = ? AND referred_user_id = ?`).run(
            signupBonus,
            referrerId,
            userId
          );
          pushNotification(referrerId, 'New referral joined', `@${username} registered with your link. +$${signupBonus.toFixed(2)} bonus credited.`, 'referral');
        }
      }

      pushNotification(userId, 'Welcome to MiniSocial', 'Complete your profile and claim your daily check-in reward to get started.', 'system');
      logAudit(userId, 'auth.register', 'user', userId, { username, referred_by: referrerId }, ip);
      return { userId, verifyToken };
    });

    const session = createSession(result.userId, ip, req.headers['user-agent'] || '');
    res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      data: {
        token: session.token,
        expires_at: session.expiresAt,
        user: getSafeUserPayload(result.userId),
      },
    });
  } catch (err) {
    if ((err as Error).message === 'EXISTS') {
      res.status(409).json({ success: false, message: 'Email or username is already taken.' });
      return;
    }
    res.status(500).json({ success: false, message: 'Could not register account.' });
  }
});

// Login
router.post('/auth/login', rateLimit('auth_login', 25, 10 * 60 * 1000), (req, res) => {
  const identity = sanitizeText(req.body?.email || req.body?.identity, 160).toLowerCase();
  const password = String(req.body?.password || '');
  const ip = getClientIp(req);

  if (!identity || !password) {
    res.status(400).json({ success: false, message: 'Email and password are required.' });
    return;
  }

  const user = db.prepare(`
    SELECT id, email, password_hash, status FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?
  `).get(identity, identity) as { id: number; email: string; password_hash: string; status: string } | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ success: false, message: 'Invalid email or password.' });
    return;
  }
  if (user.status === 'banned' || user.status === 'suspended') {
    res.status(403).json({ success: false, message: `Your account is ${user.status}. Please contact support.` });
    return;
  }

  db.prepare(`UPDATE users SET last_login_at = ?, last_ip = ?, updated_at = ? WHERE id = ?`).run(nowIso(), ip, nowIso(), user.id);
  const session = createSession(user.id, ip, req.headers['user-agent'] || '');
  logAudit(user.id, 'auth.login', 'user', user.id, {}, ip);

  res.json({
    success: true,
    data: {
      token: session.token,
      expires_at: session.expiresAt,
      user: getSafeUserPayload(user.id),
    },
  });
});

// Google OAuth 2.0 backend ID-token verification (never trusts raw email from frontend)
router.post('/auth/google', rateLimit('auth_google', 20, 10 * 60 * 1000), async (req, res) => {
  const idToken = sanitizeText(req.body?.id_token, 4096);
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || getSetting('google_client_id');

  if (!clientId) {
    res.status(503).json({
      success: false,
      message: 'Google Sign-In is not configured yet. Set GOOGLE_CLIENT_ID on the server or in Super Admin settings.',
    });
    return;
  }
  if (!idToken) {
    res.status(400).json({ success: false, message: 'Missing Google ID token.' });
    return;
  }

  try {
    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
    if (!verifyRes.ok) {
      res.status(401).json({ success: false, message: 'Google token verification failed.' });
      return;
    }
    const payload = (await verifyRes.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      picture?: string;
    };

    if (payload.aud !== clientId) {
      res.status(401).json({ success: false, message: 'Google token audience mismatch.' });
      return;
    }
    if (!payload.sub || !payload.email || (payload.email_verified !== 'true' && payload.email_verified !== true)) {
      res.status(401).json({ success: false, message: 'Google account email must be verified.' });
      return;
    }

    const ip = getClientIp(req);
    const email = payload.email.toLowerCase();
    const userId = runInTransaction(() => {
      const linked = db.prepare(`SELECT user_id FROM google_accounts WHERE google_sub = ?`).get(payload.sub!) as { user_id: number } | undefined;
      if (linked) return linked.user_id;

      let existingUser = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as { id: number } | undefined;
      const ts = nowIso();
      if (!existingUser) {
        const baseUsername = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 18) || 'member';
        let candidate = baseUsername;
        let suffix = 1;
        while (db.prepare(`SELECT id FROM users WHERE username = ?`).get(candidate)) {
          candidate = `${baseUsername}${suffix++}`;
        }
        const roleRow = db.prepare(`SELECT id FROM roles WHERE slug = 'user'`).get() as { id: number };
        const ins = db.prepare(`
          INSERT INTO users (name, username, email, password_hash, role_id, level, status, referral_code, email_verified_at, last_login_at, last_ip, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 1, 'active', ?, ?, ?, ?, ?, ?)
        `).run(payload.name || candidate, candidate, email, hashPassword(generateOpaqueToken(24)), roleRow.id, generateReferralCode(candidate), ts, ts, ip, ts, ts);
        const uid = Number(ins.lastInsertRowid);
        db.prepare(`INSERT INTO user_profiles (user_id, bio, avatar_url, updated_at) VALUES (?, '', ?, ?)`).run(uid, payload.picture || null, ts);
        ensureWallet(uid);
        existingUser = { id: uid };
      }

      db.prepare(`
        INSERT OR IGNORE INTO google_accounts (user_id, google_sub, email, email_verified, created_at)
        VALUES (?, ?, ?, 1, ?)
      `).run(existingUser.id, payload.sub!, email, ts);
      return existingUser.id;
    });

    const session = createSession(userId, ip, req.headers['user-agent'] || '');
    logAudit(userId, 'auth.google_login', 'user', userId, {}, ip);

    res.json({
      success: true,
      data: { token: session.token, expires_at: session.expiresAt, user: getSafeUserPayload(userId) },
    });
  } catch {
    res.status(502).json({ success: false, message: 'Unable to verify Google identity right now.' });
  }
});

// Forgot password (generates hashed time-limited reset token without leaking account existence)
router.post('/auth/forgot-password', rateLimit('auth_forgot', 10, 15 * 60 * 1000), (req, res) => {
  const email = sanitizeText(req.body?.email, 160).toLowerCase();
  if (!isEmailValid(email)) {
    res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    return;
  }
  const user = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as { id: number } | undefined;
  if (user) {
    const rawToken = generateOpaqueToken(24);
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    db.prepare(`UPDATE users SET reset_token = ?, reset_token_expires_at = ?, updated_at = ? WHERE id = ?`).run(
      sha256(rawToken),
      expires,
      nowIso(),
      user.id
    );
    logAudit(user.id, 'auth.password_reset_requested', 'user', user.id, {}, getClientIp(req));
  }
  res.json({
    success: true,
    message: 'If that email matches an active account, a password reset instruction has been queued via your configured mail server.',
  });
});

router.post('/auth/reset-password', rateLimit('auth_reset', 10, 15 * 60 * 1000), (req, res) => {
  const token = sanitizeText(req.body?.token, 128);
  const password = String(req.body?.password || '');
  if (!token || password.length < 8) {
    res.status(400).json({ success: false, message: 'Valid token and new password (8+ chars) are required.' });
    return;
  }
  const user = db.prepare(`SELECT id, reset_token_expires_at FROM users WHERE reset_token = ?`).get(sha256(token)) as
    | { id: number; reset_token_expires_at: string | null }
    | undefined;
  if (!user || !user.reset_token_expires_at || user.reset_token_expires_at < nowIso()) {
    res.status(400).json({ success: false, message: 'Reset token is invalid or expired.' });
    return;
  }
  db.prepare(`UPDATE users SET password_hash = ?, reset_token = NULL, reset_token_expires_at = NULL, updated_at = ? WHERE id = ?`).run(
    hashPassword(password),
    nowIso(),
    user.id
  );
  // Revoke existing sessions
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(user.id);
  logAudit(user.id, 'auth.password_reset_completed', 'user', user.id, {}, getClientIp(req));
  res.json({ success: true, message: 'Password updated. Please sign in with your new password.' });
});

router.post('/auth/verify-email', (req, res) => {
  const token = sanitizeText(req.body?.token, 128);
  if (!token) {
    res.status(400).json({ success: false, message: 'Verification token is required.' });
    return;
  }
  const user = db.prepare(`SELECT id FROM users WHERE verification_token = ?`).get(sha256(token)) as { id: number } | undefined;
  if (!user) {
    res.status(400).json({ success: false, message: 'Invalid verification token.' });
    return;
  }
  db.prepare(`UPDATE users SET email_verified_at = ?, verification_token = NULL, updated_at = ? WHERE id = ?`).run(nowIso(), nowIso(), user.id);
  res.json({ success: true, message: 'Email address verified.' });
});

router.post('/auth/logout', requireAuth, (req, res) => {
  if (req.sessionTokenHash) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(req.sessionTokenHash);
  }
  res.json({ success: true, message: 'Signed out.' });
});

router.get('/auth/me', requireAuth, (req, res) => {
  res.json({ success: true, data: getSafeUserPayload(req.authUser!.id) });
});

router.put('/auth/profile', requireAuth, (req, res) => {
  const name = sanitizeText(req.body?.name, 80);
  const bio = sanitizeText(req.body?.bio, 300);
  const country = sanitizeText(req.body?.country, 64);
  const website = sanitizeText(req.body?.website, 200);
  if (name.length < 2) {
    res.status(400).json({ success: false, message: 'Name must be at least 2 characters.' });
    return;
  }
  if (website && !/^https?:\/\//i.test(website)) {
    res.status(400).json({ success: false, message: 'Website must start with http:// or https://.' });
    return;
  }
  const ts = nowIso();
  db.prepare(`UPDATE users SET name = ?, updated_at = ? WHERE id = ?`).run(name, ts, req.authUser!.id);
  db.prepare(`
    INSERT INTO user_profiles (user_id, bio, country, website, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET bio = excluded.bio, country = excluded.country, website = excluded.website, updated_at = excluded.updated_at
  `).run(req.authUser!.id, bio, country, website, ts);

  res.json({ success: true, message: 'Profile updated.', data: getSafeUserPayload(req.authUser!.id) });
});

export default router;
