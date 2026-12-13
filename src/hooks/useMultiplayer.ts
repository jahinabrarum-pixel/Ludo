import { useCallback, useEffect, useRef, useState } from 'react';
import { onDisconnect, onValue, ref, remove, serverTimestamp, set } from 'firebase/database';
import { httpsCallable } from 'firebase/functions';
import { AvatarId, ChatMessage, GameMode, GameState, PlayerSlot, TokenState } from '../game/types';
import { functions, hasRealtimeDatabase, rtdb } from '../lib/firebase';

export interface ActiveRoomPayload {
  roomCode: string;
  name: string;
  isPrivate: boolean;
  hostUid: string;
  state: GameState;
  chat: ChatMessage[];
}

export interface TypingUser {
  uid: string;
  displayName: string;
}

interface UseMultiplayerParams {
  uid: string | null;
  token: string | null;
  displayName: string;
  avatarId: AvatarId;
  onSoundEvent?: (evt: GameState['lastEvent']) => void;
  onChatReceived?: (msg: ChatMessage) => void;
}

interface RawRtdbRoom {
  meta?: {
    roomCode: string;
    name: string;
    mode: GameMode;
    isPrivate: boolean;
    hostUid: string;
  };
  state?: GameState;
  presence?: Record<string, { connected: boolean; lastSeenAt: number }>;
  typing?: Record<string, { displayName: string; isTyping: boolean; updatedAt: number }>;
}

const ACTION_TO_CALLABLE: Record<string, string> = {
  'room:create': 'createRoom',
  'room:join': 'joinRoom',
  'room:ready': 'setReady',
  'room:start': 'startMatch',
  'room:fill_bots_start': 'fillBotsAndStart',
  'room:leave': 'leaveRoom',
  'game:roll': 'rollDice',
  'game:move': 'moveToken',
  'game:bot_turn': 'advanceBotTurn',
  'game:timeout': 'enforceTurnTimeout',
  'game:disconnect_forfeit': 'claimDisconnectForfeit',
  'game:draw_vote': 'voteDraw',
  'chat:send': 'sendChat',
  'chat:react': 'reactToChat',
  'matchmaking:join': 'joinMatchmaking',
  'matchmaking:leave': 'leaveMatchmaking',
  'profile:update': 'updateLobbyProfile',
};

function normalizeState(raw: GameState, presenceMap?: Record<string, { connected: boolean; lastSeenAt: number }>): GameState {
  const players: PlayerSlot[] = Array.isArray(raw.players)
    ? raw.players.map((p) => {
        const tokens: TokenState[] = [0, 1, 2, 3].map((id) => {
          const found = Array.isArray(p.tokens) ? p.tokens.find((t) => t && t.id === id) : undefined;
          return {
            id,
            color: found?.color ?? p.color,
            progress: typeof found?.progress === 'number' ? found.progress : -1,
          };
        });
        const pres = presenceMap?.[p.uid];
        return {
          ...p,
          connected: p.isBot ? true : pres ? Boolean(pres.connected) : Boolean(p.connected),
          lastSeenAt: pres?.lastSeenAt ?? p.lastSeenAt,
          tokens,
          captures: typeof p.captures === 'number' ? p.captures : 0,
          finishedCount: typeof p.finishedCount === 'number' ? p.finishedCount : 0,
        };
      })
    : [];

  return {
    ...raw,
    players,
    diceValue: raw.diceValue ?? null,
    consecutiveSixes: raw.consecutiveSixes ?? 0,
    legalMoves: Array.isArray(raw.legalMoves) ? raw.legalMoves : [],
    winnerColor: raw.winnerColor ?? null,
    winnerUid: raw.winnerUid ?? null,
    winnerName: raw.winnerName ?? null,
    isDraw: Boolean(raw.isDraw),
    drawVotes: Array.isArray(raw.drawVotes) ? raw.drawVotes : [],
    startedAt: raw.startedAt ?? null,
    endedAt: raw.endedAt ?? null,
    lastEvent: raw.lastEvent ?? null,
    eventLog: Array.isArray(raw.eventLog) ? raw.eventLog : [],
  };
}

function normalizeChatList(raw: Record<string, ChatMessage> | ChatMessage[] | null | undefined): ChatMessage[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : Object.values(raw);
  return arr
    .filter((m): m is ChatMessage => Boolean(m && typeof m === 'object' && m.id))
    .map((m) => {
      const reactions: Record<string, string[]> = {};
      if (m.reactions && typeof m.reactions === 'object') {
        for (const [emoji, val] of Object.entries(m.reactions)) {
          if (Array.isArray(val)) {
            reactions[emoji] = val.filter((v): v is string => typeof v === 'string');
          } else if (val && typeof val === 'object') {
            reactions[emoji] = Object.keys(val).filter((k) => Boolean((val as Record<string, unknown>)[k]));
          }
        }
      }
      return { ...m, reactions };
    })
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function useMultiplayer({
  uid,
  token,
  displayName,
  avatarId,
  onSoundEvent,
  onChatReceived,
}: UseMultiplayerParams) {
  const isFirebaseMode = hasRealtimeDatabase && Boolean(rtdb) && Boolean(functions);
  const isDevBridgeMode = !isFirebaseMode && import.meta.env.DEV;

  const [wsConnected, setWsConnected] = useState(false);
  const [wsAuthed, setWsAuthed] = useState(false);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [room, setRoom] = useState<ActiveRoomPayload | null>(null);
  const [activeReconnectCode, setActiveReconnectCode] = useState<string | null>(null);
  const [queuedMode, setQueuedMode] = useState<GameMode | null>(null);
  const [queueCounts, setQueueCounts] = useState<Record<GameMode, number>>({ '2p': 0, '4p': 0 });
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;
  const avatarIdRef = useRef(avatarId);
  avatarIdRef.current = avatarId;
  const roomRef = useRef<ActiveRoomPayload | null>(null);
  roomRef.current = room;
  const roomCodeRef = useRef<string | null>(null);
  const updateRoomCode = useCallback((nextCode: string | null) => {
    roomCodeRef.current = nextCode;
    setRoomCode(nextCode);
  }, []);

  const lastEventKeyRef = useRef<string>('');
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const chatInitializedRef = useRef<string | null>(null);
  const actionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const onSoundRef = useRef(onSoundEvent);
  onSoundRef.current = onSoundEvent;
  const onChatRef = useRef(onChatReceived);
  onChatRef.current = onChatReceived;

  const processIncomingState = useCallback(
    (nextPayload: ActiveRoomPayload, presenceMap?: Record<string, { connected: boolean; lastSeenAt: number }>) => {
      const normalizedState = normalizeState(nextPayload.state, presenceMap);
      const normalizedRoom: ActiveRoomPayload = {
        ...nextPayload,
        state: normalizedState,
      };
      setRoom(normalizedRoom);
      setQueuedMode(null);

      if (normalizedState.status !== 'finished') {
        setActiveReconnectCode(normalizedRoom.roomCode);
        sessionStorage.setItem('ludoverse_active_room', normalizedRoom.roomCode);
      } else {
        setActiveReconnectCode(null);
        sessionStorage.removeItem('ludoverse_active_room');
      }

      const eventKey = `${normalizedRoom.roomCode}:${normalizedState.version}`;
      if (eventKey !== lastEventKeyRef.current) {
        lastEventKeyRef.current = eventKey;
        if (normalizedState.lastEvent && onSoundRef.current) {
          onSoundRef.current(normalizedState.lastEvent);
        }
      }
    },
    []
  );

  const processIncomingChat = useCallback((code: string, chatList: ChatMessage[]) => {
    if (chatInitializedRef.current !== code) {
      chatInitializedRef.current = code;
      seenChatIdsRef.current = new Set(chatList.map((m) => m.id));
    } else {
      for (const msg of chatList) {
        if (!seenChatIdsRef.current.has(msg.id)) {
          seenChatIdsRef.current.add(msg.id);
          if (onChatRef.current) onChatRef.current(msg);
        }
      }
    }
    setRoom((prev) => (prev && prev.roomCode === code ? { ...prev, chat: chatList } : prev));
  }, []);

  const clearRoomLocal = useCallback(() => {
    updateRoomCode(null);
    setRoom(null);
    lastEventKeyRef.current = '';
    chatInitializedRef.current = null;
    seenChatIdsRef.current.clear();
    setTypingUsers([]);
    sessionStorage.removeItem('ludoverse_active_room');
  }, [updateRoomCode]);

  const invokeAction = useCallback(
    async (type: string, payload: Record<string, unknown> = {}) => {
      if (!uid) return null;

      if (type === 'chat:typing') {
        const targetCode = String(payload.roomCode || roomCodeRef.current || '').toUpperCase();
        if (!targetCode) return null;
        const isTyping = Boolean(payload.isTyping);
        if (isFirebaseMode && rtdb) {
          const typingRef = ref(rtdb, `rooms/${targetCode}/typing/${uid}`);
          if (isTyping) {
            await set(typingRef, {
              displayName: displayNameRef.current,
              isTyping: true,
              updatedAt: Date.now(),
            }).catch(() => {});
          } else {
            await remove(typingRef).catch(() => {});
          }
          return null;
        }
        if (isDevBridgeMode) {
          await fetch('/api/_dev/rpc', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fn: 'setTyping',
              uid,
              displayName: displayNameRef.current,
              avatarId: avatarIdRef.current,
              payload: { roomCode: targetCode, isTyping },
            }),
          }).catch(() => {});
          return null;
        }
      }

      const fnName = ACTION_TO_CALLABLE[type];
      if (!fnName) return null;

      const reqData = {
        ...payload,
        displayName: displayNameRef.current,
        avatarId: avatarIdRef.current,
      };

      if (isFirebaseMode && functions) {
        const callable = httpsCallable<Record<string, unknown>, Record<string, unknown>>(functions, fnName);
        const res = await callable(reqData);
        return res.data;
      }

      if (isDevBridgeMode) {
        const res = await fetch('/api/_dev/rpc', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(tokenRef.current ? { Authorization: `Bearer ${tokenRef.current}` } : {}),
          },
          body: JSON.stringify({
            fn: fnName,
            uid,
            displayName: displayNameRef.current,
            avatarId: avatarIdRef.current,
            payload: reqData,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Action failed.');
        }
        return data as Record<string, unknown>;
      }

      throw new Error(
        'Firebase Realtime Database URL is not configured (VITE_FIREBASE_DATABASE_URL) for multiplayer.'
      );
    },
    [uid, isFirebaseMode, isDevBridgeMode]
  );

  const send = useCallback(
    (type: string, payload: Record<string, unknown> = {}) => {
      if (type === 'chat:typing') {
        void invokeAction(type, payload);
        return;
      }

      actionQueueRef.current = actionQueueRef.current.then(async () => {
        try {
          if (type === 'matchmaking:join') {
            setQueuedMode((payload.mode === '2p' ? '2p' : '4p') as GameMode);
          } else if (type === 'matchmaking:leave') {
            setQueuedMode(null);
          }

          const result = await invokeAction(type, payload);
          if (!result) return;

          if (type === 'room:create' || type === 'room:join') {
            const joinedRoom = result as unknown as ActiveRoomPayload;
            if (joinedRoom?.roomCode) {
              updateRoomCode(joinedRoom.roomCode);
              processIncomingState(joinedRoom);
              processIncomingChat(joinedRoom.roomCode, normalizeChatList(joinedRoom.chat));
            }
          } else if (result.state && roomRef.current) {
            processIncomingState({
              ...roomRef.current,
              state: result.state as GameState,
            });
          } else if (type === 'matchmaking:join') {
            if (result.queues) {
              setQueueCounts(result.queues as Record<GameMode, number>);
            }
            if (typeof result.matchedRoomCode === 'string' && result.matchedRoomCode) {
              setQueuedMode(null);
              const joined = await invokeAction('room:join', { roomCode: result.matchedRoomCode });
              if (joined && (joined as unknown as ActiveRoomPayload).roomCode) {
                const payloadRoom = joined as unknown as ActiveRoomPayload;
                updateRoomCode(payloadRoom.roomCode);
                processIncomingState(payloadRoom);
                processIncomingChat(payloadRoom.roomCode, normalizeChatList(payloadRoom.chat));
              }
            }
          } else if (type === 'matchmaking:leave') {
            setQueuedMode(null);
            if (result.queues) {
              setQueueCounts(result.queues as Record<GameMode, number>);
            }
          } else if (type === 'room:leave') {
            clearRoomLocal();
          }
        } catch (err) {
          if (type === 'matchmaking:join') setQueuedMode(null);
          const msg = err instanceof Error ? err.message : 'Action could not be completed.';
          setErrorMsg(msg);
        }
      });
    },
    [invokeAction, processIncomingState, processIncomingChat, clearRoomLocal, updateRoomCode]
  );

  // 1. Production Firebase RTDB subscriptions (connection status, userRooms, queueStats)
  useEffect(() => {
    if (!uid) {
      setWsConnected(false);
      setWsAuthed(false);
      clearRoomLocal();
      setActiveReconnectCode(null);
      return;
    }

    if (!isFirebaseMode && !isDevBridgeMode) {
      setWsConnected(false);
      setWsAuthed(false);
      setErrorMsg(
        'Multiplayer requires Firebase Realtime Database URL (VITE_FIREBASE_DATABASE_URL) and deployed Cloud Functions.'
      );
      return;
    }

    if (isFirebaseMode && rtdb) {
      setWsAuthed(true);
      const unsubConn = onValue(ref(rtdb, '.info/connected'), (snap) => {
        setWsConnected(Boolean(snap.val()));
      });

      const unsubUserRoom = onValue(ref(rtdb, `userRooms/${uid}`), (snap) => {
        const val = snap.val() as { roomCode?: string; status?: string } | null;
        if (val?.roomCode && val.status !== 'finished') {
          setActiveReconnectCode(val.roomCode);
          const savedRoom = sessionStorage.getItem('ludoverse_active_room');
          if (savedRoom === val.roomCode && !roomCodeRef.current) {
            updateRoomCode(val.roomCode);
          }
        } else {
          setActiveReconnectCode(null);
        }
      });

      const unsubQueues = onValue(ref(rtdb, 'queueStats'), (snap) => {
        const val = snap.val() as Record<GameMode, number> | null;
        if (val) {
          setQueueCounts({ '2p': Number(val['2p'] ?? 0), '4p': Number(val['4p'] ?? 0) });
        }
      });

      return () => {
        unsubConn();
        unsubUserRoom();
        unsubQueues();
      };
    }

    // Local Dev Bridge SSE subscription when running locally without RTDB configured
    if (isDevBridgeMode) {
      let closed = false;
      setWsConnected(true);
      setWsAuthed(true);

      const syncDevSnapshot = async () => {
        if (closed) return;
        const requestedRoomCode = roomCodeRef.current;
        try {
          const qs = new URLSearchParams({ uid });
          if (requestedRoomCode) qs.set('roomCode', requestedRoomCode);
          const res = await fetch(`/api/_dev/state?${qs.toString()}`);
          if (!res.ok || closed) return;
          const data = (await res.json()) as {
            activeReconnectCode: string | null;
            queues: Record<GameMode, number>;
            room: ActiveRoomPayload | null;
            typing: TypingUser[];
          };

          // Ignore stale responses if the user switched rooms while the fetch was in flight
          if (requestedRoomCode !== roomCodeRef.current) {
            return;
          }

          setQueueCounts(data.queues);
          setActiveReconnectCode(data.activeReconnectCode);

          const saved = sessionStorage.getItem('ludoverse_active_room');
          if (!requestedRoomCode && data.activeReconnectCode && saved === data.activeReconnectCode) {
            updateRoomCode(data.activeReconnectCode);
          }

          if (data.room) {
            processIncomingState(data.room);
            processIncomingChat(data.room.roomCode, data.room.chat);
            setTypingUsers(data.typing.filter((t) => t.uid !== uid));
          } else if (requestedRoomCode && requestedRoomCode === roomCodeRef.current) {
            clearRoomLocal();
          }
        } catch {
          // ignore transient poll error
        }
      };

      void syncDevSnapshot();
      const es = new EventSource(`/api/_dev/events?uid=${encodeURIComponent(uid)}`);
      es.onmessage = () => {
        void syncDevSnapshot();
      };
      const pollId = window.setInterval(() => void syncDevSnapshot(), 2500);

      return () => {
        closed = true;
        es.close();
        window.clearInterval(pollId);
      };
    }
  }, [uid, isFirebaseMode, isDevBridgeMode, processIncomingState, processIncomingChat, clearRoomLocal, updateRoomCode]);

  // 2. Firebase RTDB Active Room + Chat + Presence + Typing subscriptions
  useEffect(() => {
    if (!isFirebaseMode || !rtdb || !uid || !roomCode) return;

    const roomPathRef = ref(rtdb, `rooms/${roomCode}`);
    const chatPathRef = ref(rtdb, `chat/${roomCode}`);
    const myPresenceRef = ref(rtdb, `rooms/${roomCode}/presence/${uid}`);
    const connectedRef = ref(rtdb, '.info/connected');

    const unsubRoom = onValue(roomPathRef, (snap) => {
      if (!snap.exists()) {
        clearRoomLocal();
        return;
      }
      const raw = snap.val() as RawRtdbRoom;
      if (!raw?.meta || !raw?.state) return;

      const currentChat = roomRef.current?.roomCode === roomCode ? roomRef.current.chat : [];
      processIncomingState(
        {
          roomCode: raw.meta.roomCode,
          name: raw.meta.name,
          isPrivate: raw.meta.isPrivate,
          hostUid: raw.meta.hostUid,
          state: raw.state,
          chat: currentChat,
        },
        raw.presence
      );

      const now = Date.now();
      const nextTyping: TypingUser[] = [];
      if (raw.typing) {
        for (const [typerUid, entry] of Object.entries(raw.typing)) {
          if (typerUid !== uid && entry?.isTyping && now - Number(entry.updatedAt ?? 0) < 4000) {
            nextTyping.push({ uid: typerUid, displayName: entry.displayName || 'Player' });
          }
        }
      }
      setTypingUsers(nextTyping);
    });

    const unsubChat = onValue(chatPathRef, (snap) => {
      const chatList = normalizeChatList(snap.val() as Record<string, ChatMessage> | null);
      processIncomingChat(roomCode, chatList);
    });

    const unsubPresence = onValue(connectedRef, (snap) => {
      if (snap.val() === true) {
        void onDisconnect(myPresenceRef)
          .set({ connected: false, lastSeenAt: serverTimestamp() })
          .catch(() => {});
        void set(myPresenceRef, { connected: true, lastSeenAt: serverTimestamp() }).catch(() => {});
      }
    });

    return () => {
      unsubRoom();
      unsubChat();
      unsubPresence();
    };
  }, [isFirebaseMode, uid, roomCode, processIncomingState, processIncomingChat, clearRoomLocal]);

  // 3. Keep lobby profile synced when user updates name/avatar
  useEffect(() => {
    if (wsAuthed && roomCode && room?.state.status === 'lobby') {
      void invokeAction('profile:update', { roomCode }).catch(() => {});
    }
  }, [wsAuthed, roomCode, room?.state.status, displayName, avatarId, invokeAction]);

  // 4. Authoritative Server-Validated Bot Turns, Turn Timeouts, and Disconnect Grace Claims
  useEffect(() => {
    const state = room?.state;
    if (!state || state.status !== 'playing' || !uid) return;

    const active = state.players[state.activePlayerIndex];
    const timers: number[] = [];

    // Trigger server-authoritative bot turn (Cloud Function validates active.isBot & version atomically)
    if (active?.isBot) {
      const botTimer = window.setTimeout(() => {
        void invokeAction('game:bot_turn', {
          roomCode: state.roomCode,
          expectedVersion: state.version,
        }).catch(() => {});
      }, 650);
      timers.push(botTimer);
    }

    // Trigger server-authoritative turn timeout if deadline expires
    const msUntilDeadline = Math.max(250, state.turnDeadlineAt - Date.now() + 350);
    const deadlineTimer = window.setTimeout(() => {
      void invokeAction('game:timeout', {
        roomCode: state.roomCode,
        expectedVersion: state.version,
      }).catch(() => {});
    }, msUntilDeadline);
    timers.push(deadlineTimer);

    // Trigger disconnect forfeit grace enforcement after 45s offline
    for (const p of state.players) {
      if (!p.isBot && !p.connected && p.uid !== uid) {
        const remainingGrace = Math.max(500, p.lastSeenAt + 45_500 - Date.now());
        const dcTimer = window.setTimeout(() => {
          void invokeAction('game:disconnect_forfeit', {
            roomCode: state.roomCode,
            targetUid: p.uid,
          }).catch(() => {});
        }, remainingGrace);
        timers.push(dcTimer);
      }
    }

    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [
    uid,
    room?.state.roomCode,
    room?.state.status,
    room?.state.version,
    room?.state.activePlayerIndex,
    room?.state.phase,
    room?.state.turnDeadlineAt,
    invokeAction,
  ]);

  const clearError = useCallback(() => setErrorMsg(null), []);

  return {
    wsConnected,
    wsAuthed,
    room,
    activeReconnectCode,
    queuedMode,
    queueCounts,
    typingUsers,
    errorMsg,
    clearError,
    clearRoomLocal,
    send,
  };
}
