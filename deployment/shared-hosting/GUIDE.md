# MiniSocial — Shared Hosting & Deployment Guide

## 1. Live Application (Node.js 22 / Express / SQLite)
- Build frontend assets: `npm run build`
- Start production server: `NODE_ENV=production npm start` (listens on `0.0.0.0:3000` or `$PORT`)
- Persistent directories:
  - `./storage/minisocial.sqlite` (auto-created with WAL mode and foreign keys)
  - `./storage/uploads/` (`posts/`, `stories/`, `proofs/`, `avatars/`)

## 2. First-Run Super Admin Setup
Visit `/install` after booting the app for the first time:
1. Verify runtime checks & table count.
2. Create the initial Super Admin account (if `ADMIN_SETUP_PASSCODE` is set in environment variables, enter it to claim admin access).
3. The installer permanently locks itself after the Super Admin account is created.

## 3. MySQL / cPanel / Apache Deployment
- Import `deployment/mysql/schema.sql` into your MySQL 8 database via phpMyAdmin.
- Point Apache document root to `dist/` (or Laravel `public/` when running a PHP 8.3 backend).
- Place `deployment/apache/.htaccess` in the document root for HTTPS and SPA routing.
- Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` only in server environment variables (never expose client secrets in frontend code).
- Cron fallback: schedule `php artisan schedule:run` every minute on cPanel if running Laravel queue/scheduler.
