import { getFirestore } from 'firebase-admin/firestore';
import {
  getAdminAppWithServiceAccount,
  getBearerToken,
  getFirebaseRuntimeConfig,
  sendJson,
  VercelRequest,
  VercelResponse,
} from './_shared';

interface LeaderboardRow {
  uid: string;
  displayName: string;
  avatarId: string;
  wins: number;
  losses: number;
  matchesPlayed: number;
  captures: number;
  elo: number;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const cfg = getFirebaseRuntimeConfig();
  if (!cfg.projectId) {
    sendJson(res, 200, { leaders: [] });
    return;
  }

  try {
    const adminApp = getAdminAppWithServiceAccount();
    if (adminApp) {
      const db = getFirestore(adminApp, cfg.firestoreDatabaseId);
      const snap = await db
        .collection('publicProfiles')
        .where('elo', '>=', 100)
        .orderBy('elo', 'desc')
        .limit(30)
        .get();

      const leaders: LeaderboardRow[] = snap.docs.map((doc) => {
        const d = doc.data();
        return {
          uid: String(d.uid ?? doc.id),
          displayName: String(d.displayName ?? 'Player'),
          avatarId: String(d.avatarId ?? 'crown'),
          wins: Number(d.wins ?? 0),
          losses: Number(d.losses ?? 0),
          matchesPlayed: Number(d.matchesPlayed ?? 0),
          captures: Number(d.captures ?? 0),
          elo: Number(d.elo ?? 1200),
        };
      });
      sendJson(res, 200, { leaders });
      return;
    }

    const token = getBearerToken(req);
    if (!token) {
      sendJson(res, 200, { leaders: [] });
      return;
    }

    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents:runQuery`;
    const restRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'publicProfiles' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'elo' },
              op: 'GREATER_THAN_OR_EQUAL',
              value: { integerValue: '100' },
            },
          },
          orderBy: [{ field: { fieldPath: 'elo' }, direction: 'DESCENDING' }],
          limit: 30,
        },
      }),
    });

    if (!restRes.ok) {
      sendJson(res, 200, { leaders: [] });
      return;
    }

    const rawList = (await restRes.json()) as Array<{
      document?: { fields?: Record<string, { stringValue?: string; integerValue?: string }> };
    }>;

    const leaders: LeaderboardRow[] = [];
    for (const item of rawList) {
      const f = item.document?.fields;
      if (!f) continue;
      leaders.push({
        uid: f.uid?.stringValue || '',
        displayName: f.displayName?.stringValue || 'Player',
        avatarId: f.avatarId?.stringValue || 'crown',
        wins: Number(f.wins?.integerValue ?? 0),
        losses: Number(f.losses?.integerValue ?? 0),
        matchesPlayed: Number(f.matchesPlayed?.integerValue ?? 0),
        captures: Number(f.captures?.integerValue ?? 0),
        elo: Number(f.elo?.integerValue ?? 1200),
      });
    }

    sendJson(res, 200, { leaders });
  } catch {
    sendJson(res, 200, { leaders: [] });
  }
}
