import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { AuthUser, GameRoomManager } from './server/gameRoomManager';
import { AvatarId, GameMode } from './src/game/types';

// Load Firebase projectId (needs no IAM for verifyIdToken)
let firebaseProjectId: string | undefined;
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
      firebaseProjectId = parsed.projectId;
    }
  }
} catch {
  // Ignore missing config
}

const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;
const adminAuth = adminApp ? getAuth(adminApp) : null;

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const VALID_AVATARS = new Set<AvatarId>(['crown', 'falcon', 'lion', 'griffin', 'lotus', 'compass']);

function signGuestToken(user: AuthUser): string {
  const payload = Buffer.from(JSON.stringify(user)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `guest.${payload}.${sig}`;
}

function verifyGuestToken(token: string): AuthUser | null {
  if (!token.startsWith('guest.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof parsed.uid === 'string' && typeof parsed.displayName === 'string') {
      return {
        uid: parsed.uid,
        displayName: parsed.displayName.slice(0, 32),
        avatarId: VALID_AVATARS.has(parsed.avatarId) ? parsed.avatarId : 'crown',
        isGuest: true,
      };
    }
  } catch {
    return null;
  }
  return null;
}

async function authenticateToken(token: string, fallbackName?: string, fallbackAvatar?: AvatarId): Promise<AuthUser | null> {
  if (!token || typeof token !== 'string') return null;

  const guest = verifyGuestToken(token);
  if (guest) return guest;

  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const cleanName = (fallbackName || decoded.name || decoded.email?.split('@')[0] || 'Player')
        .trim()
        .slice(0, 32);
      return {
        uid: decoded.uid,
        displayName: cleanName.length >= 2 ? cleanName : 'Player',
        avatarId: fallbackAvatar && VALID_AVATARS.has(fallbackAvatar) ? fallbackAvatar : 'crown',
        isGuest: false,
      };
    } catch {
      return null;
    }
  }

  return null;
}

interface AuthedSocket extends WebSocket {
  user?: AuthUser;
  roomCode?: string;
  isAlive?: boolean;
}

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  const socketsByUid = new Map<string, Set<AuthedSocket>>();

  const roomManager = new GameRoomManager(
    (broadcast) => {
      const room = roomManager.getRoom(broadcast.roomCode);
      const targetUids = new Set<string>(
        room ? room.state.players.filter((p) => !p.isBot).map((p) => p.uid) : []
      );
      if (broadcast.type === 'room:closed') {
        for (const [uid, set] of socketsByUid.entries()) {
          for (const ws of set) {
            if (ws.roomCode === broadcast.roomCode && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: broadcast.type, payload: broadcast.payload }));
              ws.roomCode = undefined;
            }
          }
          if (set.size === 0) socketsByUid.delete(uid);
        }
        return;
      }

      for (const uid of targetUids) {
        if (broadcast.excludeUid && uid === broadcast.excludeUid) continue;
        const set = socketsByUid.get(uid);
        if (!set) continue;
        for (const ws of set) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: broadcast.type, payload: broadcast.payload }));
          }
        }
      }
    },
    (matchedUids, roomCode) => {
      for (const uid of matchedUids) {
        const set = socketsByUid.get(uid);
        if (!set) continue;
        for (const ws of set) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.roomCode = roomCode;
            ws.send(JSON.stringify({ type: 'matchmaking:found', payload: { roomCode } }));
          }
        }
      }
    },
    (queuedUids, queues) => {
      for (const uid of queuedUids) {
        const set = socketsByUid.get(uid);
        if (!set) continue;
        for (const ws of set) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'matchmaking:counts', payload: { queues } }));
          }
        }
      }
    }
  );

  // Periodic turn timeout & room cleanup ticker
  setInterval(() => {
    roomManager.tickTimeouts(Date.now());
  }, 1000);

  // REST Endpoints
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, queues: roomManager.getQueueCounts() });
  });

  app.post('/api/auth/guest', (req, res) => {
    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const avatarId: AvatarId = VALID_AVATARS.has(req.body?.avatarId) ? req.body.avatarId : 'crown';
    if (rawName.length < 2 || rawName.length > 24) {
      res.status(400).json({ error: 'Display name must be between 2 and 24 characters.' });
      return;
    }
    const existingUid =
      typeof req.body?.existingUid === 'string' && /^guest_[a-f0-9-]{8,64}$/.test(req.body.existingUid)
        ? req.body.existingUid
        : `guest_${crypto.randomUUID()}`;
    const user: AuthUser = {
      uid: existingUid,
      displayName: rawName,
      avatarId,
      isGuest: true,
    };
    const token = signGuestToken(user);
    res.json({ user, token });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({
      rooms: roomManager.listPublicRooms(),
      queues: roomManager.getQueueCounts(),
    });
  });

  app.get('/api/leaderboard', (_req, res) => {
    res.json({
      leaders: roomManager.getServerLeaderboard(),
    });
  });

  // Vite or Static Dist Middleware
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: AuthedSocket) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', async (raw) => {
      let msg: { type: string; payload?: Record<string, unknown> };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        ws.send(JSON.stringify({ type: 'room:error', payload: { error: 'Invalid message format.' } }));
        return;
      }

      const payload = msg.payload ?? {};

      try {
        if (msg.type === 'auth' || msg.type === 'auth:refresh') {
          const token = typeof payload.token === 'string' ? payload.token : '';
          const displayName = typeof payload.displayName === 'string' ? payload.displayName : undefined;
          const avatarId = VALID_AVATARS.has(payload.avatarId as AvatarId)
            ? (payload.avatarId as AvatarId)
            : undefined;
          const user = await authenticateToken(token, displayName, avatarId);
          if (!user) {
            ws.send(JSON.stringify({ type: 'auth:error', payload: { error: 'Authentication failed.' } }));
            return;
          }
          if (ws.user && ws.user.uid !== user.uid) {
            const oldSet = socketsByUid.get(ws.user.uid);
            if (oldSet) {
              oldSet.delete(ws);
              if (oldSet.size === 0) socketsByUid.delete(ws.user.uid);
            }
          }
          ws.user = user;
          if (!socketsByUid.has(user.uid)) socketsByUid.set(user.uid, new Set());
          socketsByUid.get(user.uid)!.add(ws);

          if (msg.type === 'auth') {
            const activeRoomCode = roomManager.getUserActiveRoomCode(user.uid);
            ws.send(
              JSON.stringify({
                type: 'auth:ok',
                payload: { user, activeRoomCode },
              })
            );
          }
          return;
        }

        if (!ws.user) {
          ws.send(JSON.stringify({ type: 'room:error', payload: { error: 'Please sign in first.' } }));
          return;
        }

        const uid = ws.user.uid;

        switch (msg.type) {
          case 'profile:update': {
            const nextName = typeof payload.displayName === 'string' ? payload.displayName.trim().slice(0, 32) : '';
            if (nextName.length >= 2) ws.user.displayName = nextName;
            if (VALID_AVATARS.has(payload.avatarId as AvatarId)) {
              ws.user.avatarId = payload.avatarId as AvatarId;
            }
            roomManager.updateLobbyProfile(uid, ws.user.displayName, ws.user.avatarId);
            break;
          }

          case 'room:create': {
            const mode: GameMode = payload.mode === '2p' ? '2p' : '4p';
            const room = roomManager.createRoom(ws.user, {
              name: typeof payload.name === 'string' ? payload.name : undefined,
              mode,
              isPrivate: Boolean(payload.isPrivate),
              turnTimeoutSec: typeof payload.turnTimeoutSec === 'number' ? payload.turnTimeoutSec : 30,
              withBots: Boolean(payload.withBots),
            });
            ws.roomCode = room.roomCode;
            break;
          }

          case 'room:join': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : '';
            const room = roomManager.joinRoom(ws.user, code);
            ws.roomCode = room.roomCode;
            break;
          }

          case 'room:ready': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            roomManager.setReady(uid, code, Boolean(payload.ready));
            break;
          }

          case 'room:start': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            roomManager.startHostMatch(uid, code);
            break;
          }

          case 'room:fill_bots_start': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            roomManager.fillWithBotsAndStart(uid, code);
            break;
          }

          case 'room:leave': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            roomManager.leaveRoom(uid, code);
            ws.roomCode = undefined;
            break;
          }

          case 'matchmaking:join': {
            const mode: GameMode = payload.mode === '2p' ? '2p' : '4p';
            const matchedRoom = roomManager.joinMatchmaking(ws.user, mode);
            if (!matchedRoom) {
              ws.send(
                JSON.stringify({
                  type: 'matchmaking:queued',
                  payload: { mode, queues: roomManager.getQueueCounts() },
                })
              );
            }
            break;
          }

          case 'matchmaking:leave': {
            roomManager.removeFromQueues(uid);
            ws.send(JSON.stringify({ type: 'matchmaking:cancelled', payload: {} }));
            break;
          }

          case 'game:roll': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            const expectedVersion =
              typeof payload.expectedVersion === 'number' ? payload.expectedVersion : undefined;
            roomManager.rollDice(uid, code, expectedVersion);
            break;
          }

          case 'game:move': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            const tokenId = typeof payload.tokenId === 'number' ? payload.tokenId : -1;
            const expectedVersion =
              typeof payload.expectedVersion === 'number' ? payload.expectedVersion : undefined;
            roomManager.moveToken(uid, code, tokenId, expectedVersion);
            break;
          }

          case 'game:draw_vote': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            roomManager.voteDraw(uid, code);
            break;
          }

          case 'chat:send': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            const text = typeof payload.text === 'string' ? payload.text : '';
            roomManager.sendChat(uid, code, text);
            break;
          }

          case 'chat:react': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
            const emoji = typeof payload.emoji === 'string' ? payload.emoji : '';
            roomManager.reactToChat(uid, code, messageId, emoji);
            break;
          }

          case 'chat:typing': {
            const code = typeof payload.roomCode === 'string' ? payload.roomCode : ws.roomCode ?? '';
            roomManager.broadcastTyping(uid, code, Boolean(payload.isTyping));
            break;
          }

          default:
            break;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Action failed.';
        ws.send(JSON.stringify({ type: 'room:error', payload: { error: message } }));
      }
    });

    ws.on('close', () => {
      if (ws.user) {
        const set = socketsByUid.get(ws.user.uid);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            socketsByUid.delete(ws.user.uid);
            roomManager.handleDisconnect(ws.user.uid);
          }
        }
      }
    });
  });

  // WebSocket heartbeat
  setInterval(() => {
    for (const client of wss.clients) {
      const sock = client as AuthedSocket;
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, 25_000);

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`LudoVerse server listening on http://localhost:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
