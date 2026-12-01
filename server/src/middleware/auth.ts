import type { Request, Response, NextFunction } from 'express';
import { q, q1 } from '../db';
import { config } from '../config';
import { sha256, randomToken } from '../lib/security';
import { forbidden, unauthorized } from '../lib/http';

export const COOKIE = 'eduia_sid';

export interface AuthUser {
  id: string;
  role: 'admin' | 'teacher' | 'student';
  fullName: string;
  email: string;
  levelId: string | null;
  levelCode: string | null;
  birthDate: string | null;
}
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: string;
    }
  }
}

export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  const sid = req.cookies?.[COOKIE];
  if (!sid || typeof sid !== 'string') return next();
  const r = await q1(
    `select s.id as session_id, s.last_seen_at, u.id, u.full_name, u.email, u.role, u.account_status,
            u.educational_level_id, u.birth_date, l.code as level_code
       from auth_sessions s
       join users u on u.id = s.user_id
       left join educational_levels l on l.id = u.educational_level_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now() and u.deleted_at is null`,
    [sha256(sid)],
  );
  if (r && r.account_status === 'active') {
    req.user = {
      id: r.id, role: r.role, fullName: r.full_name, email: r.email,
      levelId: r.educational_level_id, levelCode: r.level_code, birthDate: r.birth_date,
    };
    req.sessionId = r.session_id;
    if (Date.now() - new Date(r.last_seen_at).getTime() > 60_000) {
      q('update auth_sessions set last_seen_at = now() where id = $1', [r.session_id]).catch(() => {});
    }
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw unauthorized();
  next();
}
export const requireRole = (...roles: AuthUser['role'][]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) throw unauthorized();
  if (!roles.includes(req.user.role)) throw forbidden();
  next();
};

export async function createSession(req: Request, res: Response, userId: string) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + config.sessionDays * 86400_000);
  await q(
    'insert into auth_sessions (user_id, token_hash, user_agent, ip, expires_at) values ($1,$2,$3,$4,$5)',
    [userId, sha256(token), String(req.headers['user-agent'] ?? '').slice(0, 300), req.ip ?? null, expires],
  );
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, expires, path: '/',
  });
}
export const clearSessionCookie = (res: Response) => res.clearCookie(COOKIE, { path: '/' });
