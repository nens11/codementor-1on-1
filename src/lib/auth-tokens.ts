import crypto from 'crypto';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from './firebase-admin.ts';
import type { UserRole } from '../types.ts';

const TOKEN_SECRET = process.env['AUTH_TOKEN_SECRET'] || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export interface LocalTokenPayload {
  userId: number;
  uid: string;
  email: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export type VerifiedAuthResult =
  | {
      kind: 'local';
      userId: number;
      uid: string;
      email: string;
      role: UserRole;
    }
  | {
      kind: 'firebase';
      decoded: DecodedIdToken;
    };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signSessionToken(params: {
  userId: number;
  uid: string;
  email: string;
  role: UserRole;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'CMT' }));
  const payload: LocalTokenPayload = {
    userId: params.userId,
    uid: params.uid,
    email: params.email,
    role: params.role,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${body}`)
    .digest();
  return `${header}.${body}.${base64UrlEncode(signature)}`;
}

function tryVerifyLocalToken(token: string): LocalTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  if (!headerB64 || !bodyB64 || !sigB64) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64)) as { alg?: string; typ?: string };
    if (header.alg !== 'HS256' || header.typ !== 'CMT') {
      return null;
    }

    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', TOKEN_SECRET).update(`${headerB64}.${bodyB64}`).digest(),
    );
    const sigBuf = Buffer.from(sigB64);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      throw new Error('Invalid session token signature');
    }

    const payload = JSON.parse(base64UrlDecode(bodyB64)) as LocalTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp < now) {
      throw new Error('Session token expired');
    }
    if (
      typeof payload.userId !== 'number' ||
      typeof payload.uid !== 'string' ||
      typeof payload.email !== 'string' ||
      (payload.role !== 'mentor' && payload.role !== 'student')
    ) {
      throw new Error('Malformed session token payload');
    }

    return payload;
  } catch (err) {
    if (err instanceof SyntaxError) {
      return null;
    }
    throw err;
  }
}

export async function verifyAnyAuthToken(token: string): Promise<VerifiedAuthResult> {
  const parts = token.split('.');
  if (parts.length === 3) {
    try {
      const header = JSON.parse(base64UrlDecode(parts[0])) as { typ?: string };
      if (header.typ === 'CMT') {
        const local = tryVerifyLocalToken(token);
        if (!local) {
          throw new Error('Invalid local token');
        }
        return {
          kind: 'local',
          userId: local.userId,
          uid: local.uid,
          email: local.email,
          role: local.role,
        };
      }
    } catch (err) {
      if (!(err instanceof SyntaxError)) {
        throw err;
      }
    }
  }

  const decoded = await adminAuth.verifyIdToken(token);
  return {
    kind: 'firebase',
    decoded,
  };
}
