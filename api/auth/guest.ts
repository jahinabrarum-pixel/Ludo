import crypto from 'node:crypto';
import {
  getAdminAuthIfConfigured,
  getFirebaseRuntimeConfig,
  readJsonBody,
  sendJson,
  signDevGuestToken,
  VercelRequest,
  VercelResponse,
} from '../_shared';

const VALID_AVATARS = new Set(['crown', 'falcon', 'lion', 'griffin', 'lotus', 'compass']);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const body = await readJsonBody(req);
  const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const avatarId = VALID_AVATARS.has(String(body.avatarId)) ? String(body.avatarId) : 'crown';

  if (rawName.length < 2 || rawName.length > 24) {
    sendJson(res, 400, { error: 'Display name must be between 2 and 24 characters.' });
    return;
  }

  const existingUid =
    typeof body.existingUid === 'string' && /^guest_[a-f0-9-]{8,64}$/.test(body.existingUid)
      ? body.existingUid
      : `guest_${crypto.randomUUID()}`;

  const user = {
    uid: existingUid,
    displayName: rawName,
    avatarId,
    isGuest: true,
  };

  // If Firebase service account is configured on Vercel, mint an official Firebase Custom Token
  const adminAuth = getAdminAuthIfConfigured();
  if (adminAuth) {
    try {
      const customToken = await adminAuth.createCustomToken(existingUid, {
        isGuest: true,
        displayName: rawName,
        avatarId,
      });
      sendJson(res, 200, { user, customToken });
      return;
    } catch {
      // Fall through to Anonymous Auth / dev session guidance
    }
  }

  const cfg = getFirebaseRuntimeConfig();
  if (cfg.databaseURL) {
    // Production client uses Firebase Anonymous Auth when no service account is set
    sendJson(res, 200, { user, useAnonymousAuth: true });
    return;
  }

  // Local Vite preview bridge when RTDB URL is not configured
  const token = signDevGuestToken(user);
  sendJson(res, 200, { user, token });
}
