# MiniSocial

Complete social earning platform with a dark mobile-first PWA interface, Facebook-style social feed with real media uploads, 15 dynamic earning channels, anti-fraud social engagement rewards, atomic wallet ledger (bKash, Nagad, PayPal, USDT BEP20), referral system, first-run `/install` setup wizard, and Super Admin Panel.

## Architecture Note
Because this runtime executes **Node.js v22.24.0** (PHP/Composer/MySQL are not present in the sandbox), the live runnable application uses:
- **Backend**: Express + TypeScript REST API (`/api/*`) + native `node:sqlite` (WAL, foreign keys, `BEGIN IMMEDIATE` atomic ledger transactions) + Multer validated media uploads.
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 + React Router + Axios + Recharts + `vite-plugin-pwa`.
- **MySQL / Apache Blueprints**: See `deployment/mysql/schema.sql`, `deployment/apache/.htaccess`, and `deployment/shared-hosting/GUIDE.md`.

## Security Highlights
- Salted `scrypt` password hashing with timing-safe verification.
- Server-verified opaque Bearer session tokens hashed with SHA-256 and held strictly in React memory.
- One-time `/install` wizard that permanently locks after creating the initial Super Admin account (optional `ADMIN_SETUP_PASSCODE` override).
- Server-signed HMAC tokens for PTC view timers and Short Link verification callbacks.
- Anti-fraud social earning rules: self-engagement blocked, unique `(user_id, action_type, post_id)` constraint, account age & level checks, daily caps, budget caps, and velocity flagging.
- Strict MIME/size upload checks with path traversal confinement and `nosniff` headers.
- Idempotency keys and atomic balance locking on deposits and withdrawals.

## Key Routes
- `/install` — First-run environment check & Super Admin account claim (locks after completion).
- `/auth` — Sign in, Register (with referral code support), and Forgot Password.
- `/` — Home Dashboard with live balances, 7-day chart, quick check-in, and announcements.
- `/earn` — 15 dynamic earning channels, Micro Jobs, PTC Ads, Short Links, Surveys, Social Tasks, and Daily Check-In streak.
- `/social` — 24h Stories, Post composer with multi-image/video previews & progress, Comments/Replies, Likes/Shares with rewards, Members & Friend Requests.
- `/wallet` — Available/Pending/Total balances, bKash/Nagad/PayPal/USDT BEP20 deposits & withdrawals, and ledger history.
- `/more` — Profile & avatar upload, Referrals, Notifications, Support Tickets, PWA Install prompt.
- `/admin` — Protected Super Admin Panel (overview analytics, users, roles, 15 channels, jobs, PTC, short links, surveys, social tasks, social rewards, moderation, finance approvals, settings, support tickets, CSV reports, and audit logs).
