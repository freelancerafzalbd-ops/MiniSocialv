import type { NextFunction, Request, Response } from 'express';
import { db } from '../db.ts';
import { extractBearerToken, nowIso, sha256 } from '../security.ts';

export interface AuthUser {
  id: number;
  name: string;
  username: string;
  email: string;
  role_id: number;
  role_slug: string;
  role_name: string;
  level: number;
  status: string;
  referral_code: string;
  email_verified_at: string | null;
  created_at: string;
  avatar_url: string | null;
  bio: string;
  is_verified: number;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      sessionTokenHash?: string;
    }
  }
}

export function loadUserBySessionToken(rawToken: string): { user: AuthUser; tokenHash: string } | null {
  const tokenHash = sha256(rawToken);
  const row = db.prepare(`
    SELECT u.id, u.name, u.username, u.email, u.role_id, r.slug as role_slug, r.name as role_name,
           u.level, u.status, u.referral_code, u.email_verified_at, u.created_at,
           p.avatar_url, COALESCE(p.bio, '') as bio, COALESCE(p.is_verified, 0) as is_verified,
           s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    WHERE s.token_hash = ?
  `).get(tokenHash) as (AuthUser & { expires_at: string }) | undefined;

  if (!row) return null;
  if (row.expires_at < nowIso()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }
  if (row.status === 'banned' || row.status === 'suspended') {
    return null;
  }

  return {
    tokenHash,
    user: {
      id: row.id,
      name: row.name,
      username: row.username,
      email: row.email,
      role_id: row.role_id,
      role_slug: row.role_slug,
      role_name: row.role_name,
      level: row.level,
      status: row.status,
      referral_code: row.referral_code,
      email_verified_at: row.email_verified_at,
      created_at: row.created_at,
      avatar_url: row.avatar_url,
      bio: row.bio,
      is_verified: row.is_verified,
    },
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const resolved = loadUserBySessionToken(token);
  if (!resolved) {
    res.status(401).json({ success: false, message: 'Invalid or expired session.' });
    return;
  }
  req.authUser = resolved.user;
  req.sessionTokenHash = resolved.tokenHash;
  next();
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token) {
    const resolved = loadUserBySessionToken(token);
    if (resolved) {
      req.authUser = resolved.user;
      req.sessionTokenHash = resolved.tokenHash;
    }
  }
  next();
}

export function isAdminRole(roleSlug: string): boolean {
  return roleSlug === 'super_admin' || roleSlug === 'admin' || roleSlug === 'moderator';
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  if (!isAdminRole(req.authUser.role_slug)) {
    res.status(403).json({ success: false, message: 'Administrator access required.' });
    return;
  }
  next();
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  if (req.authUser.role_slug !== 'super_admin' && req.authUser.role_slug !== 'admin') {
    res.status(403).json({ success: false, message: 'Super Admin access required.' });
    return;
  }
  next();
}
