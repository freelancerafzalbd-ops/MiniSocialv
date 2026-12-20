import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { generateReferralCode, hashPassword, nowIso } from './security.ts';

const DB_PATH = path.resolve(process.cwd(), process.env.MINISOCIAL_DB_PATH || './storage/minisocial.sqlite');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error if transaction already closed
    }
    throw err;
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS install_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      installed INTEGER NOT NULL DEFAULT 0,
      installed_at TEXT,
      app_version TEXT NOT NULL DEFAULT '1.0.0',
      admin_user_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      module TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id INTEGER NOT NULL,
      permission_id INTEGER NOT NULL,
      PRIMARY KEY (role_id, permission_id),
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL,
      level INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','banned','pending')),
      referral_code TEXT NOT NULL UNIQUE,
      referred_by INTEGER,
      email_verified_at TEXT,
      verification_token TEXT,
      reset_token TEXT,
      reset_token_expires_at TEXT,
      last_login_at TEXT,
      last_ip TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (role_id) REFERENCES roles(id),
      FOREIGN KEY (referred_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_id);

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id INTEGER PRIMARY KEY,
      bio TEXT DEFAULT '',
      avatar_url TEXT,
      cover_url TEXT,
      country TEXT DEFAULT '',
      website TEXT DEFAULT '',
      is_verified INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS google_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      google_sub TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS wallets (
      user_id INTEGER PRIMARY KEY,
      available_balance REAL NOT NULL DEFAULT 0 CHECK (available_balance >= 0),
      pending_balance REAL NOT NULL DEFAULT 0 CHECK (pending_balance >= 0),
      total_earned REAL NOT NULL DEFAULT 0 CHECK (total_earned >= 0),
      total_deposited REAL NOT NULL DEFAULT 0 CHECK (total_deposited >= 0),
      total_withdrawn REAL NOT NULL DEFAULT 0 CHECK (total_withdrawn >= 0),
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      tx_type TEXT NOT NULL CHECK (tx_type IN ('earning','deposit','withdrawal','withdrawal_refund','referral_commission','admin_credit','admin_debit','campaign_spend')),
      direction TEXT NOT NULL CHECK (direction IN ('credit','debit')),
      amount REAL NOT NULL CHECK (amount >= 0),
      balance_after REAL NOT NULL,
      pending_after REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending','completed','rejected','reversed')),
      reference_type TEXT,
      reference_id INTEGER,
      idempotency_key TEXT UNIQUE,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_wtx_user_created ON wallet_transactions(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS earning_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      route_key TEXT NOT NULL,
      reward_amount REAL NOT NULL DEFAULT 0,
      daily_limit INTEGER NOT NULL DEFAULT 10,
      min_level INTEGER NOT NULL DEFAULT 1,
      approval_mode TEXT NOT NULL DEFAULT 'auto' CHECK (approval_mode IN ('auto','manual')),
      is_enabled INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT,
      ends_at TEXT,
      sort_order INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS earning_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      channel_slug TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      amount REAL NOT NULL CHECK (amount >= 0),
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
      note TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_etx_user_day ON earning_transactions(user_id, channel_slug, created_at);

    CREATE TABLE IF NOT EXISTS social_reward_rules (
      action_type TEXT PRIMARY KEY CHECK (action_type IN ('like','comment','share')),
      is_enabled INTEGER NOT NULL DEFAULT 1,
      reward_amount REAL NOT NULL DEFAULT 0.01,
      daily_limit INTEGER NOT NULL DEFAULT 25,
      min_account_age_days INTEGER NOT NULL DEFAULT 0,
      min_level INTEGER NOT NULL DEFAULT 1,
      eligible_post_types TEXT NOT NULL DEFAULT 'all',
      approval_mode TEXT NOT NULL DEFAULT 'auto' CHECK (approval_mode IN ('auto','manual')),
      campaign_budget REAL NOT NULL DEFAULT 500,
      budget_spent REAL NOT NULL DEFAULT 0,
      expires_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS social_reward_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      action_type TEXT NOT NULL CHECK (action_type IN ('like','comment','share')),
      post_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','flagged')),
      flag_reason TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (user_id, action_type, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS micro_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creator_id INTEGER,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      instructions TEXT NOT NULL,
      proof_hint TEXT NOT NULL,
      reward_amount REAL NOT NULL CHECK (reward_amount > 0),
      daily_limit_per_user INTEGER NOT NULL DEFAULT 1,
      total_slots INTEGER NOT NULL DEFAULT 100,
      used_slots INTEGER NOT NULL DEFAULT 0,
      min_level INTEGER NOT NULL DEFAULT 1,
      target_url TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','deleted')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS job_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      proof_text TEXT NOT NULL,
      screenshot_url TEXT,
      reward_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      admin_note TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by INTEGER,
      FOREIGN KEY (job_id) REFERENCES micro_jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ptc_ads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      advertiser_id INTEGER,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      target_url TEXT NOT NULL,
      reward_amount REAL NOT NULL CHECK (reward_amount > 0),
      duration_seconds INTEGER NOT NULL DEFAULT 10,
      daily_limit_per_user INTEGER NOT NULL DEFAULT 1,
      total_views_bought INTEGER NOT NULL DEFAULT 500,
      impressions_count INTEGER NOT NULL DEFAULT 0,
      clicks_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','paused','completed','rejected')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (advertiser_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS ptc_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ad_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      session_token_hash TEXT NOT NULL UNIQUE,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      duration_required INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started','completed','expired','rejected')),
      reward_amount REAL NOT NULL DEFAULT 0,
      ip_address TEXT,
      FOREIGN KEY (ad_id) REFERENCES ptc_ads(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS short_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      target_url TEXT NOT NULL,
      reward_amount REAL NOT NULL CHECK (reward_amount > 0),
      daily_limit_per_user INTEGER NOT NULL DEFAULT 2,
      min_wait_seconds INTEGER NOT NULL DEFAULT 8,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
      total_completions INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS short_link_completions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      link_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      verification_nonce TEXT NOT NULL UNIQUE,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      reward_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started','completed','rejected')),
      ip_address TEXT,
      FOREIGN KEY (link_id) REFERENCES short_links(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS surveys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      questions_json TEXT NOT NULL,
      reward_amount REAL NOT NULL CHECK (reward_amount > 0),
      min_level INTEGER NOT NULL DEFAULT 1,
      estimated_minutes INTEGER NOT NULL DEFAULT 3,
      daily_limit_per_user INTEGER NOT NULL DEFAULT 1,
      approval_mode TEXT NOT NULL DEFAULT 'manual' CHECK (approval_mode IN ('auto','manual')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS survey_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      survey_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      reward_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      admin_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by INTEGER,
      FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS daily_checkin_config (
      day_number INTEGER PRIMARY KEY CHECK (day_number BETWEEN 1 AND 7),
      reward_amount REAL NOT NULL CHECK (reward_amount >= 0),
      label TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_checkins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      checkin_date TEXT NOT NULL,
      streak_day INTEGER NOT NULL,
      reward_amount REAL NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (user_id, checkin_date),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS social_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      platform TEXT NOT NULL CHECK (platform IN ('facebook','youtube','instagram','tiktok','x','telegram','other')),
      title TEXT NOT NULL,
      instructions TEXT NOT NULL,
      target_url TEXT NOT NULL,
      reward_amount REAL NOT NULL CHECK (reward_amount > 0),
      daily_limit_per_user INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS social_task_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      account_handle TEXT NOT NULL,
      proof_url TEXT,
      screenshot_url TEXT,
      reward_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      admin_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by INTEGER,
      FOREIGN KEY (task_id) REFERENCES social_tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      post_type TEXT NOT NULL DEFAULT 'text' CHECK (post_type IN ('text','image','video','mixed')),
      visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','followers')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden','deleted')),
      likes_count INTEGER NOT NULL DEFAULT 0,
      comments_count INTEGER NOT NULL DEFAULT 0,
      shares_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS post_media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      media_type TEXT NOT NULL CHECK (media_type IN ('image','video')),
      url TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      media_type TEXT NOT NULL CHECK (media_type IN ('image','video')),
      media_url TEXT NOT NULL,
      caption TEXT DEFAULT '',
      views_count INTEGER NOT NULL DEFAULT 0,
      reactions_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden','deleted')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS story_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      story_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      reaction TEXT,
      viewed_at TEXT NOT NULL,
      UNIQUE (story_id, user_id),
      FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS likes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      parent_id INTEGER,
      body TEXT NOT NULL,
      likes_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden','deleted')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_likes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      comment_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (comment_id, user_id),
      FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS follows (
      follower_id INTEGER NOT NULL,
      following_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (follower_id, following_id),
      FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS friend_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL,
      receiver_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (sender_id, receiver_id),
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_methods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      account_label TEXT NOT NULL,
      account_details TEXT NOT NULL,
      instructions TEXT NOT NULL,
      min_deposit REAL NOT NULL DEFAULT 5,
      max_deposit REAL NOT NULL DEFAULT 5000,
      min_withdraw REAL NOT NULL DEFAULT 2,
      max_withdraw REAL NOT NULL DEFAULT 2000,
      withdraw_fee_percent REAL NOT NULL DEFAULT 2,
      withdraw_fee_fixed REAL NOT NULL DEFAULT 0,
      supports_deposit INTEGER NOT NULL DEFAULT 1,
      supports_withdraw INTEGER NOT NULL DEFAULT 1,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deposits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      method_slug TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      sender_account TEXT NOT NULL,
      tx_reference TEXT NOT NULL,
      proof_url TEXT,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      admin_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS withdrawals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      method_slug TEXT NOT NULL,
      gross_amount REAL NOT NULL CHECK (gross_amount > 0),
      fee_amount REAL NOT NULL CHECK (fee_amount >= 0),
      net_amount REAL NOT NULL CHECK (net_amount > 0),
      destination_account TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      tx_hash TEXT,
      admin_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referrer_id INTEGER NOT NULL,
      referred_user_id INTEGER NOT NULL UNIQUE,
      commission_earned REAL NOT NULL DEFAULT 0,
      signup_bonus_paid INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (referrer_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (referred_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'system',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      subject TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      message TEXT NOT NULL,
      admin_reply TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','closed')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS admin_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      group_name TEXT NOT NULL DEFAULT 'general',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  seedInitialData();
}

function seedInitialData(): void {
  const ts = nowIso();

  // Install state row (not installed until user claims Super Admin or ADMIN_SETUP_PASSCODE is configured)
  db.prepare(`INSERT OR IGNORE INTO install_state (id, installed, app_version) VALUES (1, 0, '1.0.0')`).run();

  // Roles
  const roles = [
    ['super_admin', 'Super Admin', 'Full platform control across all modules and financial approvals.'],
    ['admin', 'Administrator', 'Manages users, content moderation, and earning channels.'],
    ['moderator', 'Moderator', 'Reviews posts, stories, comments, and job/task submissions.'],
    ['advertiser', 'Advertiser', 'Creates and tracks PTC and micro job campaigns.'],
    ['user', 'Member', 'Standard member earning and social feed access.'],
  ];
  const insertRole = db.prepare(`INSERT OR IGNORE INTO roles (slug, name, description, created_at) VALUES (?, ?, ?, ?)`);
  for (const [slug, name, desc] of roles) {
    insertRole.run(slug, name, desc, ts);
  }

  // Permissions
  const permissions = [
    ['users.manage', 'Manage Users', 'users'],
    ['roles.manage', 'Manage Roles & Permissions', 'roles'],
    ['channels.manage', 'Configure Earning Channels', 'earning'],
    ['jobs.review', 'Approve/Reject Micro Jobs', 'earning'],
    ['ptc.manage', 'Manage PTC Campaigns', 'earning'],
    ['links.manage', 'Manage Short Links', 'earning'],
    ['surveys.manage', 'Manage Surveys', 'earning'],
    ['social_tasks.manage', 'Manage Social Tasks', 'earning'],
    ['social_rewards.manage', 'Configure Social Reward Rules', 'earning'],
    ['moderation.manage', 'Moderate Posts, Stories & Comments', 'social'],
    ['finance.manage', 'Approve Deposits & Withdrawals', 'wallet'],
    ['settings.manage', 'Configure Site, OAuth & PWA Settings', 'system'],
    ['audit.view', 'View Security Audit Logs', 'security'],
  ];
  const insertPerm = db.prepare(`INSERT OR IGNORE INTO permissions (slug, name, module) VALUES (?, ?, ?)`);
  for (const [slug, name, mod] of permissions) {
    insertPerm.run(slug, name, mod);
  }

  const superAdminRole = db.prepare(`SELECT id FROM roles WHERE slug = 'super_admin'`).get() as { id: number };
  const allPerms = db.prepare(`SELECT id FROM permissions`).all() as Array<{ id: number }>;
  const linkPerm = db.prepare(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`);
  for (const p of allPerms) {
    linkPerm.run(superAdminRole.id, p.id);
  }

  // 15 Configurable Earning Channels
  const channels = [
    ['micro_jobs', 'Micro Jobs', 'Complete verified digital tasks and submit screenshot proof.', 'Tasks', 'jobs', 0.25, 10, 1, 'manual', 1],
    ['ptc_ads', 'PTC Advertisements', 'View sponsor sites with server-verified active countdowns.', 'Sponsored', 'ptc', 0.02, 20, 1, 'auto', 2],
    ['short_links', 'Short Links', 'Navigate sponsor short links with signed completion verification.', 'Sponsored', 'links', 0.03, 15, 1, 'auto', 3],
    ['surveys', 'Paid Surveys', 'Share structured product and market feedback for rewards.', 'Research', 'surveys', 0.40, 5, 1, 'manual', 4],
    ['daily_checkin', 'Daily Check-In', 'Claim consecutive daily login rewards and 7-day streak bonuses.', 'Bonus', 'checkin', 0.05, 1, 1, 'auto', 5],
    ['social_likes', 'Post Likes Reward', 'Earn once per eligible community post you genuinely like.', 'Social', 'social', 0.005, 25, 1, 'auto', 6],
    ['social_comments', 'Post Comments Reward', 'Earn for thoughtful comments on eligible public posts.', 'Social', 'social', 0.015, 15, 1, 'auto', 7],
    ['social_shares', 'Post Shares Reward', 'Share community posts to earn per unique eligible share.', 'Social', 'social', 0.02, 10, 1, 'auto', 8],
    ['facebook_tasks', 'Facebook Tasks', 'Complete community page engagement with manual proof review.', 'Social Tasks', 'social-tasks', 0.12, 8, 1, 'manual', 9],
    ['youtube_tasks', 'YouTube Tasks', 'Watch, subscribe, or engage on campaigns with proof verification.', 'Social Tasks', 'social-tasks', 0.15, 8, 1, 'manual', 10],
    ['instagram_tasks', 'Instagram Tasks', 'Support creator accounts and upload verification evidence.', 'Social Tasks', 'social-tasks', 0.10, 8, 1, 'manual', 11],
    ['tiktok_tasks', 'TikTok Tasks', 'Complete short-video promotional tasks with screenshot proof.', 'Social Tasks', 'social-tasks', 0.12, 8, 1, 'manual', 12],
    ['referrals', 'Referral Commissions', 'Invite real members and earn lifetime commission percentages.', 'Growth', 'referrals', 0.50, 50, 1, 'auto', 13],
    ['creator_content', 'Creator Bonus Pool', 'Weekly bonuses for original high-engagement community posts.', 'Social', 'social', 1.00, 3, 2, 'manual', 14],
    ['quiz_challenges', 'Community Polls & Quizzes', 'Participate in verified weekly knowledge polls and challenges.', 'Research', 'surveys', 0.20, 5, 1, 'manual', 15],
  ];
  const insertChannel = db.prepare(`
    INSERT OR IGNORE INTO earning_channels
    (slug, title, description, category, route_key, reward_amount, daily_limit, min_level, approval_mode, is_enabled, sort_order, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  for (const ch of channels) {
    insertChannel.run(...ch, ts);
  }

  // Social engagement earning rules
  const socialRules = [
    ['like', 1, 0.005, 25, 0, 1, 'all', 'auto', 500],
    ['comment', 1, 0.015, 15, 0, 1, 'all', 'auto', 750],
    ['share', 1, 0.02, 10, 0, 1, 'all', 'auto', 500],
  ];
  const insertRule = db.prepare(`
    INSERT OR IGNORE INTO social_reward_rules
    (action_type, is_enabled, reward_amount, daily_limit, min_account_age_days, min_level, eligible_post_types, approval_mode, campaign_budget, budget_spent, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);
  for (const r of socialRules) {
    insertRule.run(...r, ts);
  }

  // Daily check-in 7-day config
  const checkinDays = [
    [1, 0.02, 'Day 1'],
    [2, 0.03, 'Day 2'],
    [3, 0.05, 'Day 3'],
    [4, 0.07, 'Day 4'],
    [5, 0.10, 'Day 5'],
    [6, 0.15, 'Day 6'],
    [7, 0.35, 'Day 7 Streak Bonus'],
  ];
  const insertCheckin = db.prepare(`INSERT OR IGNORE INTO daily_checkin_config (day_number, reward_amount, label) VALUES (?, ?, ?)`);
  for (const d of checkinDays) {
    insertCheckin.run(...d);
  }

  // Payment methods (bKash, Nagad, PayPal, USDT BEP20)
  const methods = [
    ['bkash', 'bKash', 'USD', 'bKash Personal / Merchant Number', 'Configure via Admin Panel -> Payment Methods', 'Send payment using Send Money and enter the exact Transaction ID (TrxID) with screenshot proof.', 5, 1000, 2, 500, 2, 0],
    ['nagad', 'Nagad', 'USD', 'Nagad Wallet Number', 'Configure via Admin Panel -> Payment Methods', 'Complete transfer in Nagad and attach receipt screenshot plus Transaction ID for admin review.', 5, 1000, 2, 500, 1.5, 0],
    ['paypal', 'PayPal', 'USD', 'PayPal Receiving Email', 'Configure via Admin Panel -> Payment Methods', 'Send via PayPal and provide sender email and transaction reference. Verified manually before credit.', 10, 2500, 5, 1500, 3, 0.30],
    ['usdt_bep20', 'USDT (BEP20)', 'USDT', 'BSC BEP20 Deposit Address', 'Configure via Admin Panel -> Payment Methods', 'Transfer USDT strictly on BNB Smart Chain (BEP20). Deposits require verified tx hash and authorized admin approval.', 10, 10000, 10, 5000, 1, 0.50],
  ];
  const insertMethod = db.prepare(`
    INSERT OR IGNORE INTO payment_methods
    (slug, name, currency, account_label, account_details, instructions, min_deposit, max_deposit, min_withdraw, max_withdraw, withdraw_fee_percent, withdraw_fee_fixed, supports_deposit, supports_withdraw, is_enabled, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?)
  `);
  for (const m of methods) {
    insertMethod.run(...m, ts);
  }

  // Admin Settings
  const settings = [
    ['site_name', 'MiniSocial', 'general'],
    ['site_tagline', 'Connect, create, and earn transparently.', 'general'],
    ['currency_symbol', '$', 'general'],
    ['maintenance_mode', 'false', 'general'],
    ['referral_commission_percent', '10', 'referral'],
    ['referral_signup_bonus', '0.25', 'referral'],
    ['referral_enabled', 'true', 'referral'],
    ['google_oauth_enabled', 'false', 'oauth'],
    ['google_client_id', process.env.GOOGLE_CLIENT_ID || '', 'oauth'],
    ['pwa_name', 'MiniSocial', 'pwa'],
    ['pwa_short_name', 'MiniSocial', 'pwa'],
    ['pwa_theme_color', '#101114', 'pwa'],
    ['pwa_background_color', '#101114', 'pwa'],
    ['min_comment_length_for_reward', '8', 'social_rewards'],
    ['fraud_max_actions_per_minute', '15', 'security'],
  ];
  const insertSetting = db.prepare(`INSERT OR IGNORE INTO admin_settings (key, value, group_name, updated_at) VALUES (?, ?, ?, ?)`);
  for (const [k, v, g] of settings) {
    insertSetting.run(k, v, g, ts);
  }

  // Announcements
  const annCount = (db.prepare(`SELECT COUNT(*) as c FROM announcements`).get() as { c: number }).c;
  if (annCount === 0) {
    db.prepare(`INSERT INTO announcements (title, body, is_active, created_at) VALUES (?, ?, 1, ?)`).run(
      'Welcome to MiniSocial',
      'Explore 15 dynamic earning channels, genuine social feed rewards, and transparent wallet payouts verified by our team.',
      ts
    );
  }

  // Starter earning inventory (only if empty)
  const jobCount = (db.prepare(`SELECT COUNT(*) as c FROM micro_jobs`).get() as { c: number }).c;
  if (jobCount === 0) {
    const insertJob = db.prepare(`
      INSERT INTO micro_jobs (title, category, description, instructions, proof_hint, reward_amount, daily_limit_per_user, total_slots, min_level, target_url, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
    `);
    insertJob.run(
      'Test a mobile checkout flow & report UX friction',
      'QA Testing',
      'Walk through a product catalog landing page on mobile viewport and note one clarity improvement.',
      '1. Visit the campaign page.\n2. Scroll through product details and cart.\n3. Submit a concise 2-sentence UX observation plus screenshot proof.',
      'Screenshot showing mobile cart screen + 2-sentence note',
      0.45,
      1,
      120,
      1,
      'https://example.org',
      ts
    );
    insertJob.run(
      'Categorize 10 photography tags accurately',
      'Data Labeling',
      'Review a curated photo batch and submit descriptive category labels for search relevance.',
      '1. Open the image brief link.\n2. Note the dominant subject, lighting, and orientation.\n3. Paste your structured tags as proof.',
      'Comma-separated tag list and optional screenshot',
      0.30,
      2,
      200,
      1,
      'https://example.org',
      ts
    );
    insertJob.run(
      'Verify local business opening hours',
      'Research',
      'Confirm the listed weekend hours on the target business page and flag any discrepancy.',
      '1. Open the directory listing.\n2. Check Saturday & Sunday hours.\n3. Upload a screenshot showing the hours block.',
      'Screenshot of hours section',
      0.22,
      1,
      150,
      1,
      'https://example.org',
      ts
    );
  }

  const ptcCount = (db.prepare(`SELECT COUNT(*) as c FROM ptc_ads`).get() as { c: number }).c;
  if (ptcCount === 0) {
    const insertPtc = db.prepare(`
      INSERT INTO ptc_ads (title, description, target_url, reward_amount, duration_seconds, daily_limit_per_user, total_views_bought, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
    `);
    insertPtc.run('Creator Studio Lighting Guide', 'Explore compact desk lighting setups for mobile video creators.', 'https://example.org/lighting', 0.02, 10, 1, 1000, ts);
    insertPtc.run('Minimalist Dark UI Icon Kit', 'Browse 400+ open-source UI icons crafted for high-contrast dark interfaces.', 'https://example.org/icons', 0.015, 8, 1, 1500, ts);
    insertPtc.run('Independent Espresso Roasters', 'Weekly dispatch spotlighting small-batch coffee roasters.', 'https://example.org/coffee', 0.025, 12, 1, 800, ts);
  }

  const linkCount = (db.prepare(`SELECT COUNT(*) as c FROM short_links`).get() as { c: number }).c;
  if (linkCount === 0) {
    const insertLink = db.prepare(`
      INSERT INTO short_links (title, provider_name, target_url, reward_amount, daily_limit_per_user, min_wait_seconds, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
    `);
    insertLink.run('Design Systems Weekly Brief', 'MiniSocial Direct', 'https://example.org/brief', 0.03, 2, 6, ts);
    insertLink.run('Mobile PWA Checklist PDF', 'MiniSocial Direct', 'https://example.org/pwa-guide', 0.04, 1, 8, ts);
  }

  const surveyCount = (db.prepare(`SELECT COUNT(*) as c FROM surveys`).get() as { c: number }).c;
  if (surveyCount === 0) {
    const insertSurvey = db.prepare(`
      INSERT INTO surveys (title, description, questions_json, reward_amount, min_level, estimated_minutes, daily_limit_per_user, approval_mode, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 'active', ?)
    `);
    insertSurvey.run(
      'Creator Tools & Mobile Workflow Survey',
      'Help shape upcoming editing, upload, and payout tools on MiniSocial.',
      JSON.stringify([
        { id: 'q1', prompt: 'Which device do you use most for daily tasks?', type: 'choice', options: ['Android Phone', 'iPhone', 'Desktop Browser', 'Tablet'] },
        { id: 'q2', prompt: 'Which payout method do you prefer?', type: 'choice', options: ['bKash', 'Nagad', 'PayPal', 'USDT BEP20'] },
        { id: 'q3', prompt: 'What single feature would save you the most time?', type: 'text' },
      ]),
      0.50,
      1,
      3,
      1,
      ts
    );
    insertSurvey.run(
      'Weekly Content Discovery Poll',
      'Quick 2-question check-in about what you enjoy seeing in the social feed.',
      JSON.stringify([
        { id: 'q1', prompt: 'Which post format do you engage with most?', type: 'choice', options: ['Photography', 'Short Video', 'Tips & Guides', 'Community Discussions'] },
        { id: 'q2', prompt: 'How often do you post updates?', type: 'choice', options: ['Daily', 'A few times a week', 'Monthly', 'Mostly browsing'] },
      ]),
      0.20,
      1,
      2,
      1,
      ts
    );
  }

  const stCount = (db.prepare(`SELECT COUNT(*) as c FROM social_tasks`).get() as { c: number }).c;
  if (stCount === 0) {
    const insertSt = db.prepare(`
      INSERT INTO social_tasks (platform, title, instructions, target_url, reward_amount, daily_limit_per_user, status, created_at)
      VALUES (?, ?, ?, ?, ?, 1, 'active', ?)
    `);
    insertSt.run('facebook', 'Follow our Facebook community page', 'Open the page, follow it, and submit your Facebook profile handle plus screenshot for manual review.', 'https://facebook.com', 0.12, ts);
    insertSt.run('youtube', 'Watch & subscribe on YouTube', 'Watch at least 2 minutes of the pinned intro video, subscribe, and submit your handle for verification.', 'https://youtube.com', 0.15, ts);
    insertSt.run('instagram', 'Follow @minisocial.community', 'Follow the official creator page on Instagram and upload a proof screenshot.', 'https://instagram.com', 0.10, ts);
    insertSt.run('tiktok', 'Engage with our latest TikTok clip', 'Like and comment thoughtfully on the featured video, then submit your username for review.', 'https://tiktok.com', 0.12, ts);
  }

  // Two non-privileged community showcase creators with unreachable random passwords so the social feed looks alive on boot
  const memberCount = (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c;
  if (memberCount === 0) {
    const memberRole = db.prepare(`SELECT id FROM roles WHERE slug = 'user'`).get() as { id: number };
    const insertUser = db.prepare(`
      INSERT INTO users (name, username, email, password_hash, role_id, level, status, referral_code, email_verified_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
    `);
    const insertProfile = db.prepare(`INSERT INTO user_profiles (user_id, bio, avatar_url, is_verified, updated_at) VALUES (?, ?, ?, 1, ?)`);
    const insertWallet = db.prepare(`INSERT INTO wallets (user_id, available_balance, pending_balance, total_earned, updated_at) VALUES (?, 0, 0, 0, ?)`);

    const c1 = insertUser.run(
      'Rafiul Hasan',
      'rafiul',
      'rafiul@community.minisocial.local',
      hashPassword(crypto.randomBytes(32).toString('hex')),
      memberRole.id,
      3,
      generateReferralCode('rafiul'),
      ts,
      ts,
      ts
    );
    const u1 = Number(c1.lastInsertRowid);
    insertProfile.run(u1, 'Street photographer and UI reviewer sharing daily visual notes.', '/src/assets/images/story_creator_studio_1797737425596.jpg', ts);
    insertWallet.run(u1, ts);

    const c2 = insertUser.run(
      'Nadia Rahman',
      'nadia',
      'nadia@community.minisocial.local',
      hashPassword(crypto.randomBytes(32).toString('hex')),
      memberRole.id,
      2,
      generateReferralCode('nadia'),
      ts,
      ts,
      ts
    );
    const u2 = Number(c2.lastInsertRowid);
    insertProfile.run(u2, 'Remote product designer documenting minimal desk setups and coffee spots.', '/src/assets/images/story_street_coffee_1797737425291.jpg', ts);
    insertWallet.run(u2, ts);

    // Community stories expiring 24h from now
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const insertStory = db.prepare(`INSERT INTO stories (user_id, media_type, media_url, caption, expires_at, created_at) VALUES (?, 'image', ?, ?, ?, ?)`);
    insertStory.run(u1, '/src/assets/images/story_creator_studio_1797737425596.jpg', 'Golden hour desk setup before editing tonight.', expires, ts);
    insertStory.run(u2, '/src/assets/images/story_street_coffee_1797737425291.jpg', 'Afternoon espresso pour before reviewing micro jobs.', expires, ts);

    // Community posts with our generated editorial images
    const insertPost = db.prepare(`INSERT INTO posts (user_id, content, post_type, visibility, status, likes_count, comments_count, shares_count, created_at, updated_at) VALUES (?, ?, 'image', 'public', 'active', 0, 0, 0, ?, ?)`);
    const insertMedia = db.prepare(`INSERT INTO post_media (post_id, media_type, url, mime_type, size_bytes, sort_order) VALUES (?, 'image', ?, 'image/jpeg', 0, 0)`);

    const p1 = Number(insertPost.run(
      u1,
      'Caught the city boulevard right after the rain cleared. Loving how wet asphalt catches deep crimson reflections on a 35mm lens. What shot are you sharing today?',
      ts,
      ts
    ).lastInsertRowid);
    insertMedia.run(p1, '/src/assets/images/post_city_night_1797737425529.jpg');

    const p2 = Number(insertPost.run(
      u2,
      'Keeping my workspace pared back to essentials this week: notebook, laptop, ceramic mug, and zero clutter. Makes completing daily QA reviews feel effortless.',
      ts,
      ts
    ).lastInsertRowid);
    insertMedia.run(p2, '/src/assets/images/post_workspace_minimal_1797737426071.jpg');
  }
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare(`SELECT value FROM admin_settings WHERE key = ?`).get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string, groupName = 'general'): void {
  db.prepare(`
    INSERT INTO admin_settings (key, value, group_name, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value, groupName, nowIso());
}

export function logAudit(actorUserId: number | null, action: string, targetType: string | null, targetId: string | number | null, details: Record<string, unknown>, ip: string): void {
  db.prepare(`
    INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, details_json, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(actorUserId, action, targetType, targetId !== null ? String(targetId) : null, JSON.stringify(details), ip, nowIso());
}
