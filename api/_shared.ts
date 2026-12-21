import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getApp, getApps, initializeApp, cert, App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export interface VercelRequest extends IncomingMessage {
  query: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface VercelResponse extends ServerResponse {
  status(code: number): VercelResponse;
  json(data: unknown): VercelResponse;
}

export interface FirebaseRuntimeConfig {
  projectId: string;
  firestoreDatabaseId: string;
  databaseURL: string;
  functionsRegion: string;
}

let cachedConfig: FirebaseRuntimeConfig | null = null;

export function getFirebaseRuntimeConfig(): FirebaseRuntimeConfig {
  if (cachedConfig) return cachedConfig;

  let fileCfg: Record<string, string> = {};
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, string>;
    }
  } catch {
    // Ignore missing config file
  }

  cachedConfig = {
    projectId: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || fileCfg.projectId || '',
    firestoreDatabaseId:
      process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
      process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
      fileCfg.firestoreDatabaseId ||
      '(default)',
    databaseURL: (
      process.env.FIREBASE_DATABASE_URL ||
      process.env.VITE_FIREBASE_DATABASE_URL ||
      fileCfg.databaseURL ||
      ''
    ).replace(/\/+$/, ''),
    functionsRegion: process.env.VITE_FIREBASE_FUNCTIONS_REGION || 'us-central1',
  };

  return cachedConfig;
}

export function getAdminAppWithServiceAccount(): App | null {
  const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!rawSa) return null;

  try {
    const parsed = JSON.parse(rawSa);
    const cfg = getFirebaseRuntimeConfig();
    if (getApps().length > 0) {
      return getApp();
    }
    return initializeApp({
      credential: cert(parsed),
      projectId: cfg.projectId || parsed.project_id,
      databaseURL: cfg.databaseURL || undefined,
    });
  } catch {
    return null;
  }
}

export function getAdminAuthIfConfigured() {
  const app = getAdminAppWithServiceAccount();
  return app ? getAuth(app) : null;
}

export function getBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim() || null;
  }
  return null;
}

export async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function getLocalSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) return configured;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be configured in production before using guest-session signing.');
  }

  return crypto.createHash('sha256').update('ludoverse-dev-session').digest('hex');
}

export function signDevGuestToken(payload: { uid: string; displayName: string; avatarId: string }): string {
  const encoded = Buffer.from(JSON.stringify({ ...payload, isGuest: true })).toString('base64url');
  const sig = crypto.createHmac('sha256', getLocalSecret()).update(encoded).digest('base64url');
  return `guest.${encoded}.${sig}`;
}

export function verifyDevGuestToken(token: string): { uid: string; displayName: string; avatarId: string; isGuest: true } | null {
  if (!token.startsWith('guest.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', getLocalSecret()).update(encoded).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (typeof parsed.uid === 'string' && typeof parsed.displayName === 'string') {
      return {
        uid: parsed.uid,
        displayName: parsed.displayName,
        avatarId: parsed.avatarId || 'crown',
        isGuest: true,
      };
    }
  } catch {
    return null;
  }
  return null;
}
