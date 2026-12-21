import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { users, roles, agents } from '../src/db/schema.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';

export type UserRoleName = 'customer' | 'agent' | 'admin';

export interface AuthenticatedUser {
  id: number;
  uid: string | null;
  email: string;
  fullName: string;
  role: UserRoleName;
  roleId: number;
  agentId: number | null;
  avatarInitials: string;
  language: string;
  theme: string;
  phone: string;
  notificationsEnabled: boolean;
  emailDigest: boolean;
  privacyShareHistory: boolean;
  isDemoAccount: boolean;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

// Read JWT secret from env or fall back to ephemeral CSPRNG secret in memory.
const JWT_SECRET = process.env['JWT_SECRET'] || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12 hours

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

export interface TokenPayload {
  sub: number;
  email: string;
  role: UserRoleName;
  iat: number;
  exp: number;
}

export function signSessionToken(payload: { sub: number; email: string; role: UserRoleName }): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    }),
  );
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest();
  return `${header}.${body}.${base64UrlEncode(signature)}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest(),
    );
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(body)) as TokenPayload;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    if (typeof decoded.sub !== 'number') return null;
    return decoded;
  } catch {
    return null;
  }
}

export async function loadAuthenticatedUserById(userId: number): Promise<AuthenticatedUser | null> {
  const rows = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      fullName: users.fullName,
      roleId: users.roleId,
      roleName: roles.name,
      avatarInitials: users.avatarInitials,
      language: users.language,
      theme: users.theme,
      phone: users.phone,
      notificationsEnabled: users.notificationsEnabled,
      emailDigest: users.emailDigest,
      privacyShareHistory: users.privacyShareHistory,
      isActive: users.isActive,
      isDemoAccount: users.isDemoAccount,
      agentId: agents.id,
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .leftJoin(agents, eq(users.id, agents.userId))
    .where(eq(users.id, userId))
    .limit(1);

  if (!rows.length || !rows[0].isActive) return null;
  const r = rows[0];
  return {
    id: r.id,
    uid: r.uid,
    email: r.email,
    fullName: r.fullName,
    role: (r.roleName as UserRoleName) || 'customer',
    roleId: r.roleId,
    agentId: r.agentId ?? null,
    avatarInitials: r.avatarInitials,
    language: r.language,
    theme: r.theme,
    phone: r.phone ?? '',
    notificationsEnabled: r.notificationsEnabled,
    emailDigest: r.emailDigest,
    privacyShareHistory: r.privacyShareHistory,
    isDemoAccount: r.isDemoAccount,
  };
}

export async function resolveUserFromToken(token: string): Promise<AuthenticatedUser | null> {
  const jwtPayload = verifySessionToken(token);
  if (jwtPayload) {
    return loadAuthenticatedUserById(jwtPayload.sub);
  }

  try {
    const decodedFirebase = await adminAuth.verifyIdToken(token);
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.uid, decodedFirebase.uid))
      .limit(1);
    if (existing.length) {
      return loadAuthenticatedUserById(existing[0].id);
    }
    if (decodedFirebase.email) {
      const byEmail = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, decodedFirebase.email.toLowerCase()))
        .limit(1);
      if (byEmail.length) {
        await db
          .update(users)
          .set({ uid: decodedFirebase.uid, updatedAt: new Date() })
          .where(eq(users.id, byEmail[0].id));
        return loadAuthenticatedUserById(byEmail[0].id);
      }
    }
    return null;
  } catch {
    return null;
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }
  try {
    const user = await resolveUserFromToken(token);
    if (!user) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(401).json({ error: 'Authentication failed.' });
  }
};

export const requireRole = (...allowedRoles: UserRoleName[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
};
