import { getDatabase } from 'firebase-admin/database';
import {
  getAdminAppWithServiceAccount,
  getBearerToken,
  getFirebaseRuntimeConfig,
  sendJson,
  VercelRequest,
  VercelResponse,
} from './_shared';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const cfg = getFirebaseRuntimeConfig();
  if (!cfg.databaseURL) {
    sendJson(res, 200, {
      rooms: [],
      queues: { '2p': 0, '4p': 0 },
      configured: false,
    });
    return;
  }

  try {
    const adminApp = getAdminAppWithServiceAccount();
    if (adminApp) {
      const db = getDatabase(adminApp);
      const [roomsSnap, statsSnap] = await Promise.all([
        db.ref('publicRooms').get(),
        db.ref('queueStats').get(),
      ]);
      const rawRooms = roomsSnap.exists() ? (roomsSnap.val() as Record<string, unknown>) : {};
      const stats = statsSnap.exists() ? (statsSnap.val() as Record<string, number>) : {};
      const rooms = Object.values(rawRooms)
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
        .slice(0, 20);

      sendJson(res, 200, {
        rooms,
        queues: {
          '2p': Number(stats['2p'] ?? 0),
          '4p': Number(stats['4p'] ?? 0),
        },
        configured: true,
      });
      return;
    }

    // Read using caller's Firebase Auth ID token via RTDB REST API
    const token = getBearerToken(req);
    const authSuffix = token ? `?auth=${encodeURIComponent(token)}` : '';
    const [roomsRes, statsRes] = await Promise.all([
      fetch(`${cfg.databaseURL}/publicRooms.json${authSuffix}`),
      fetch(`${cfg.databaseURL}/queueStats.json${authSuffix}`),
    ]);

    const roomsData = roomsRes.ok ? ((await roomsRes.json()) as Record<string, unknown> | null) : null;
    const statsData = statsRes.ok ? ((await statsRes.json()) as Record<string, number> | null) : null;

    const rooms = roomsData
      ? Object.values(roomsData)
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
          .slice(0, 20)
      : [];

    sendJson(res, 200, {
      rooms,
      queues: {
        '2p': Number(statsData?.['2p'] ?? 0),
        '4p': Number(statsData?.['4p'] ?? 0),
      },
      configured: true,
    });
  } catch {
    sendJson(res, 200, {
      rooms: [],
      queues: { '2p': 0, '4p': 0 },
      configured: true,
    });
  }
}
