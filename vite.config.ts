import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'path';
import { defineConfig, ViteDevServer } from 'vite';

function createVercelLikeDevPlugin() {
  return {
    name: 'ludoverse-vercel-api-dev-bridge',
    apply: 'serve' as const,
    async configureServer(server: ViteDevServer) {
      const { InMemoryRtdbStore } = (await server.ssrLoadModule('/functions/src/rtdbStore.ts')) as {
        InMemoryRtdbStore: new () => {
          subscribe: (fn: (paths: string[]) => void) => () => void;
          get: <T = unknown>(p: string) => Promise<T | null>;
          set: (p: string, v: unknown) => Promise<void>;
          remove: (p: string) => Promise<void>;
        };
      };
      const { LudoRoomService, normalizeChatMessage, normalizeGameState } = (await server.ssrLoadModule(
        '/functions/src/roomService.ts'
      )) as typeof import('./functions/src/roomService');

      const rtdbStore = new InMemoryRtdbStore();
      const roomService = new LudoRoomService(rtdbStore as never);
      const sseClients = new Set<ServerResponse>();

      rtdbStore.subscribe(() => {
        for (const client of sseClients) {
          try {
            client.write(`data: ${Date.now()}\n\n`);
          } catch {
            sseClients.delete(client);
          }
        }
      });

      const readBody = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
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
      };

      const sendJson = (res: ServerResponse, status: number, payload: unknown) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(payload));
      };

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        const parsed = new URL(rawUrl, 'http://localhost');
        const pathname = parsed.pathname;

        if (!pathname.startsWith('/api/')) {
          next();
          return;
        }

        // Dev SSE notifications when RTDB URL is not configured
        if (pathname === '/api/_dev/events') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/event-stream');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Connection', 'keep-alive');
          res.write(`data: connected\n\n`);
          sseClients.add(res);
          req.on('close', () => sseClients.delete(res));
          return;
        }

        if (pathname === '/api/_dev/state' && req.method === 'GET') {
          const uid = parsed.searchParams.get('uid') || '';
          const reqRoomCode = (parsed.searchParams.get('roomCode') || '').toUpperCase();
          const userRoom = uid
            ? await rtdbStore.get<{ roomCode: string; status: string }>(`/userRooms/${uid}`)
            : null;
          const activeReconnectCode =
            userRoom?.roomCode && userRoom.status !== 'finished' ? userRoom.roomCode : null;

          const { queues } = await roomService.listPublicRooms();

          let roomPayload: unknown = null;
          let typingList: Array<{ uid: string; displayName: string }> = [];

          if (reqRoomCode) {
            const rawRoom = await rtdbStore.get<{
              meta: { roomCode: string; name: string; isPrivate: boolean; hostUid: string };
              state: unknown;
              members?: Record<string, boolean>;
              presence?: Record<string, { connected: boolean; lastSeenAt: number }>;
              typing?: Record<string, { displayName: string; isTyping: boolean; updatedAt: number }>;
            }>(`/rooms/${reqRoomCode}`);

            if (rawRoom && rawRoom.meta && rawRoom.state && (!uid || rawRoom.members?.[uid])) {
              const rawChat = await rtdbStore.get<Record<string, unknown>>(`/chat/${reqRoomCode}`);
              const chat = rawChat
                ? Object.values(rawChat)
                    .map((m) => normalizeChatMessage(m as never))
                    .sort((a, b) => a.timestamp - b.timestamp)
                : [];
              roomPayload = {
                roomCode: rawRoom.meta.roomCode,
                name: rawRoom.meta.name,
                isPrivate: rawRoom.meta.isPrivate,
                hostUid: rawRoom.meta.hostUid,
                state: normalizeGameState(rawRoom.state as never),
                chat,
              };

              const now = Date.now();
              if (rawRoom.typing) {
                typingList = Object.entries(rawRoom.typing)
                  .filter(([, entry]) => entry?.isTyping && now - Number(entry.updatedAt ?? 0) < 4000)
                  .map(([typerUid, entry]) => ({
                    uid: typerUid,
                    displayName: entry.displayName || 'Player',
                  }));
              }
            }
          }

          sendJson(res, 200, {
            activeReconnectCode,
            queues,
            room: roomPayload,
            typing: typingList,
          });
          return;
        }

        if (pathname === '/api/_dev/rpc' && req.method === 'POST') {
          const body = await readBody(req);
          const fn = String(body.fn || '');
          const uid = String(body.uid || '');
          const displayName = String(body.displayName || 'Player').slice(0, 32);
          const avatarId = String(body.avatarId || 'crown');
          const payload = (body.payload && typeof body.payload === 'object'
            ? body.payload
            : {}) as Record<string, unknown>;

          if (!uid) {
            sendJson(res, 401, { error: 'Sign in first.' });
            return;
          }

          const user = {
            uid,
            displayName,
            avatarId: avatarId as never,
            isGuest: uid.startsWith('guest_'),
          };

          try {
            let result: unknown = { ok: true };
            switch (fn) {
              case 'createRoom':
                result = await roomService.createRoom(user, {
                  name: typeof payload.name === 'string' ? payload.name : undefined,
                  mode: payload.mode === '2p' ? '2p' : '4p',
                  isPrivate: Boolean(payload.isPrivate),
                  turnTimeoutSec:
                    typeof payload.turnTimeoutSec === 'number' ? payload.turnTimeoutSec : 30,
                  withBots: Boolean(payload.withBots),
                });
                break;
              case 'joinRoom':
                result = await roomService.joinRoom(user, String(payload.roomCode || ''));
                break;
              case 'setReady':
                result = {
                  state: await roomService.setReady(
                    uid,
                    String(payload.roomCode || ''),
                    Boolean(payload.ready)
                  ),
                };
                break;
              case 'startMatch':
                result = {
                  state: await roomService.startMatch(uid, String(payload.roomCode || '')),
                };
                break;
              case 'fillBotsAndStart':
                result = {
                  state: await roomService.fillBotsAndStart(uid, String(payload.roomCode || '')),
                };
                break;
              case 'leaveRoom':
                result = await roomService.leaveRoom(uid, String(payload.roomCode || ''));
                break;
              case 'rollDice':
                result = {
                  state: await roomService.rollDice(
                    uid,
                    String(payload.roomCode || ''),
                    typeof payload.expectedVersion === 'number' ? payload.expectedVersion : undefined
                  ),
                };
                break;
              case 'moveToken':
                result = {
                  state: await roomService.moveToken(
                    uid,
                    String(payload.roomCode || ''),
                    Number(payload.tokenId ?? -1),
                    typeof payload.expectedVersion === 'number' ? payload.expectedVersion : undefined
                  ),
                };
                break;
              case 'advanceBotTurn':
                result = {
                  state: await roomService.advanceBotTurn(
                    uid,
                    String(payload.roomCode || ''),
                    typeof payload.expectedVersion === 'number' ? payload.expectedVersion : undefined
                  ),
                };
                break;
              case 'enforceTurnTimeout':
                result = {
                  state: await roomService.enforceTurnTimeout(
                    uid,
                    String(payload.roomCode || ''),
                    typeof payload.expectedVersion === 'number' ? payload.expectedVersion : undefined
                  ),
                };
                break;
              case 'claimDisconnectForfeit':
                result = {
                  state: await roomService.claimDisconnectForfeit(
                    uid,
                    String(payload.roomCode || ''),
                    String(payload.targetUid || '')
                  ),
                };
                break;
              case 'voteDraw':
                result = {
                  state: await roomService.voteDraw(uid, String(payload.roomCode || '')),
                };
                break;
              case 'updateLobbyProfile':
                await roomService.updateLobbyProfile(
                  uid,
                  String(payload.roomCode || ''),
                  displayName,
                  avatarId as never
                );
                break;
              case 'sendChat':
                result = {
                  message: await roomService.sendChat(
                    uid,
                    String(payload.roomCode || ''),
                    String(payload.text || '')
                  ),
                };
                break;
              case 'reactToChat':
                await roomService.reactToChat(
                  uid,
                  String(payload.roomCode || ''),
                  String(payload.messageId || ''),
                  String(payload.emoji || '')
                );
                break;
              case 'setTyping': {
                const targetCode = String(payload.roomCode || '').toUpperCase();
                if (targetCode) {
                  if (payload.isTyping) {
                    await rtdbStore.set(`/rooms/${targetCode}/typing/${uid}`, {
                      displayName,
                      isTyping: true,
                      updatedAt: Date.now(),
                    });
                  } else {
                    await rtdbStore.remove(`/rooms/${targetCode}/typing/${uid}`);
                  }
                }
                break;
              }
              case 'joinMatchmaking':
                result = await roomService.joinMatchmaking(
                  user,
                  payload.mode === '2p' ? '2p' : '4p'
                );
                break;
              case 'leaveMatchmaking':
                result = { queues: await roomService.leaveMatchmaking(uid) };
                break;
              default:
                sendJson(res, 404, { error: `Unknown function: ${fn}` });
                return;
            }
            sendJson(res, 200, result);
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : 'Action failed.',
            });
          }
          return;
        }

        // If RTDB URL isn't set locally, serve /api/rooms from the dev RTDB store
        if (pathname === '/api/rooms' && !process.env.VITE_FIREBASE_DATABASE_URL && !process.env.FIREBASE_DATABASE_URL) {
          const data = await roomService.listPublicRooms();
          sendJson(res, 200, { ...data, configured: false });
          return;
        }

        // Route standard /api/* endpoints directly to Vercel Serverless Function files
        const apiRouteMap: Record<string, string> = {
          '/api/health': '/api/health.ts',
          '/api/rooms': '/api/rooms.ts',
          '/api/leaderboard': '/api/leaderboard.ts',
          '/api/auth/guest': '/api/auth/guest.ts',
        };
        const targetModule = apiRouteMap[pathname];
        if (!targetModule) {
          next();
          return;
        }

        try {
          const mod = (await server.ssrLoadModule(targetModule)) as {
            default: (req: unknown, res: unknown) => Promise<void>;
          };
          const query: Record<string, string> = {};
          for (const [k, v] of parsed.searchParams.entries()) {
            query[k] = v;
          }
          const reqShim = Object.assign(req, { query });
          const resShim = Object.assign(res, {
            status(code: number) {
              res.statusCode = code;
              return resShim;
            },
            json(data: unknown) {
              sendJson(res, res.statusCode || 200, data);
              return resShim;
            },
          });
          await mod.default(reqShim, resShim);
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'API route error',
          });
        }
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      createVercelLikeDevPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
