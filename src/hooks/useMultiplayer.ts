import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatMessage, GameMode, GameState, AvatarId } from '../game/types';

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

export function useMultiplayer({
  uid,
  token,
  displayName,
  avatarId,
  onSoundEvent,
  onChatReceived,
}: UseMultiplayerParams) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const lastEventKeyRef = useRef<string>('');
  const typingExpiryRef = useRef<Map<string, number>>(new Map());
  const pendingQueueRef = useRef<Array<{ type: string; payload: Record<string, unknown> }>>([]);
  const wsAuthedRef = useRef(false);

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;
  const avatarIdRef = useRef(avatarId);
  avatarIdRef.current = avatarId;

  const [wsConnected, setWsConnected] = useState(false);
  const [wsAuthed, setWsAuthed] = useState(false);
  const [room, setRoom] = useState<ActiveRoomPayload | null>(null);
  const [activeReconnectCode, setActiveReconnectCode] = useState<string | null>(null);
  const [queuedMode, setQueuedMode] = useState<GameMode | null>(null);
  const [queueCounts, setQueueCounts] = useState<Record<GameMode, number>>({ '2p': 0, '4p': 0 });
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const onSoundRef = useRef(onSoundEvent);
  onSoundRef.current = onSoundEvent;
  const onChatRef = useRef(onChatReceived);
  onChatRef.current = onChatReceived;

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && wsAuthedRef.current) {
      ws.send(JSON.stringify({ type, payload }));
    } else if (type !== 'chat:typing' && type !== 'profile:update') {
      pendingQueueRef.current.push({ type, payload });
      if (pendingQueueRef.current.length > 10) {
        pendingQueueRef.current.shift();
      }
    }
  }, []);

  useEffect(() => {
    if (!uid || !tokenRef.current) {
      wsAuthedRef.current = false;
      setWsAuthed(false);
      setWsConnected(false);
      pendingQueueRef.current = [];
      return;
    }

    let unmounted = false;
    let attempt = 0;

    const clearAllTyping = () => {
      for (const timerId of typingExpiryRef.current.values()) {
        window.clearTimeout(timerId);
      }
      typingExpiryRef.current.clear();
      setTypingUsers([]);
    };

    const connect = () => {
      if (unmounted) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'auth',
            payload: {
              token: tokenRef.current,
              displayName: displayNameRef.current,
              avatarId: avatarIdRef.current,
            },
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          switch (msg.type) {
            case 'auth:ok': {
              wsAuthedRef.current = true;
              setWsAuthed(true);
              const activeCode = msg.payload?.activeRoomCode ?? null;
              setActiveReconnectCode(activeCode);

              // Flush any queued user actions clicked before auth:ok completed
              if (pendingQueueRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
                const queued = [...pendingQueueRef.current];
                pendingQueueRef.current = [];
                for (const item of queued) {
                  ws.send(JSON.stringify(item));
                }
              } else {
                // Auto-rejoin if session had an active room
                const savedRoom = sessionStorage.getItem('ludoverse_active_room');
                if (activeCode && savedRoom === activeCode) {
                  ws.send(JSON.stringify({ type: 'room:join', payload: { roomCode: activeCode } }));
                }
              }
              break;
            }
            case 'auth:error':
              wsAuthedRef.current = false;
              setWsAuthed(false);
              setErrorMsg(msg.payload?.error || 'Authentication failed.');
              break;
            case 'room:state': {
              const nextRoom = msg.payload as ActiveRoomPayload;
              setRoom(nextRoom);
              setQueuedMode(null);
              setActiveReconnectCode(
                nextRoom.state.status !== 'finished' ? nextRoom.roomCode : null
              );
              if (nextRoom.state.status !== 'finished') {
                sessionStorage.setItem('ludoverse_active_room', nextRoom.roomCode);
              } else {
                sessionStorage.removeItem('ludoverse_active_room');
              }

              const eventKey = `${nextRoom.roomCode}:${nextRoom.state.version}`;
              if (eventKey !== lastEventKeyRef.current) {
                lastEventKeyRef.current = eventKey;
                if (nextRoom.state.lastEvent && onSoundRef.current) {
                  onSoundRef.current(nextRoom.state.lastEvent);
                }
              }
              break;
            }
            case 'room:chat': {
              const chatMsg = msg.payload as ChatMessage;
              // Clear typing indicator for the user who just sent a message
              const tTimer = typingExpiryRef.current.get(chatMsg.senderUid);
              if (tTimer) {
                window.clearTimeout(tTimer);
                typingExpiryRef.current.delete(chatMsg.senderUid);
                setTypingUsers((prev) => prev.filter((u) => u.uid !== chatMsg.senderUid));
              }
              setRoom((prev) => {
                if (!prev || prev.roomCode !== chatMsg.roomCode) return prev;
                if (prev.chat.some((c) => c.id === chatMsg.id)) return prev;
                return { ...prev, chat: [...prev.chat, chatMsg] };
              });
              if (onChatRef.current) onChatRef.current(chatMsg);
              break;
            }
            case 'room:chat_update': {
              const updated = msg.payload as ChatMessage;
              setRoom((prev) => {
                if (!prev || prev.roomCode !== updated.roomCode) return prev;
                return {
                  ...prev,
                  chat: prev.chat.map((c) => (c.id === updated.id ? updated : c)),
                };
              });
              break;
            }
            case 'room:typing': {
              const { uid: typerUid, displayName: typerName, isTyping } = msg.payload as {
                uid: string;
                displayName: string;
                isTyping: boolean;
              };
              const existingTimer = typingExpiryRef.current.get(typerUid);
              if (existingTimer) {
                window.clearTimeout(existingTimer);
                typingExpiryRef.current.delete(typerUid);
              }
              if (isTyping) {
                const expiryId = window.setTimeout(() => {
                  typingExpiryRef.current.delete(typerUid);
                  setTypingUsers((prev) => prev.filter((u) => u.uid !== typerUid));
                }, 3500);
                typingExpiryRef.current.set(typerUid, expiryId);
              }
              setTypingUsers((prev) => {
                const filtered = prev.filter((u) => u.uid !== typerUid);
                return isTyping ? [...filtered, { uid: typerUid, displayName: typerName }] : filtered;
              });
              break;
            }
            case 'room:closed': {
              setRoom(null);
              setActiveReconnectCode(null);
              lastEventKeyRef.current = '';
              clearAllTyping();
              sessionStorage.removeItem('ludoverse_active_room');
              break;
            }
            case 'matchmaking:queued': {
              setQueuedMode(msg.payload?.mode ?? null);
              if (msg.payload?.queues) setQueueCounts(msg.payload.queues);
              break;
            }
            case 'matchmaking:counts': {
              if (msg.payload?.queues) setQueueCounts(msg.payload.queues);
              break;
            }
            case 'matchmaking:cancelled': {
              setQueuedMode(null);
              break;
            }
            case 'matchmaking:found': {
              setQueuedMode(null);
              break;
            }
            case 'room:error': {
              setErrorMsg(msg.payload?.error || 'Action could not be completed.');
              break;
            }
            default:
              break;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        wsAuthedRef.current = false;
        setWsConnected(false);
        setWsAuthed(false);
        clearAllTyping();
        if (!unmounted) {
          const delay = Math.min(8000, 1000 * Math.pow(1.6, attempt));
          attempt += 1;
          reconnectTimerRef.current = window.setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      unmounted = true;
      wsAuthedRef.current = false;
      clearAllTyping();
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [uid]);

  // Refresh server token smoothly without reconnecting WebSocket
  useEffect(() => {
    const ws = wsRef.current;
    if (token && ws && ws.readyState === WebSocket.OPEN && wsAuthedRef.current) {
      ws.send(
        JSON.stringify({
          type: 'auth:refresh',
          payload: { token, displayName, avatarId },
        })
      );
    }
  }, [token, displayName, avatarId]);

  // Keep server profile synced when display name / avatar updates
  useEffect(() => {
    if (wsAuthed) {
      send('profile:update', { displayName, avatarId });
    }
  }, [wsAuthed, displayName, avatarId, send]);

  const clearRoomLocal = useCallback(() => {
    setRoom(null);
    lastEventKeyRef.current = '';
    for (const timerId of typingExpiryRef.current.values()) {
      window.clearTimeout(timerId);
    }
    typingExpiryRef.current.clear();
    setTypingUsers([]);
    sessionStorage.removeItem('ludoverse_active_room');
  }, []);

  return {
    wsConnected,
    wsAuthed,
    room,
    activeReconnectCode,
    queuedMode,
    queueCounts,
    typingUsers,
    errorMsg,
    clearError: () => setErrorMsg(null),
    clearRoomLocal,
    send,
  };
}
