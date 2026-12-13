import {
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
  sendJson(res, 200, {
    ok: true,
    architecture: 'vercel-serverless+firebase-rtdb+cloud-functions',
    firebase: {
      projectId: cfg.projectId || null,
      firestoreDatabaseId: cfg.firestoreDatabaseId,
      hasDatabaseUrl: Boolean(cfg.databaseURL),
      functionsRegion: cfg.functionsRegion,
    },
    timestamp: Date.now(),
  });
}
