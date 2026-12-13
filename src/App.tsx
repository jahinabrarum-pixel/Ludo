import { useCallback, useEffect, useRef, useState } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import {
  Bot,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Settings,
  Swords,
  Users,
} from 'lucide-react';
import { AvatarCrest } from './components/AvatarCrest';
import {
  HistoryView,
  LeaderboardView,
  ProfileView,
  SettingsView,
} from './components/AccountViews';
import {
  CreateRoomModal,
  JoinRoomModal,
  MatchmakingModal,
} from './components/CreateJoinModals';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GameView } from './components/GameView';
import { LobbyView } from './components/LobbyView';
import { TitleScreen } from './components/TitleScreen';
import {
  AvatarId,
  GameMode,
  GameState,
  MatchHistoryItem,
  PublicPlayerProfile,
  RoomSummary,
  UserPreferences,
} from './game/types';
import { useMultiplayer } from './hooks/useMultiplayer';
import { soundEngine } from './lib/audio';
import {
  auth,
  ensureUserProfile,
  fetchLeaderboardFromFirestore,
  fetchMatchHistoryFromFirestore,
  recordMatchResultToFirestore,
  signInGuestAnonymously,
  signInWithFirebaseCustomToken,
  signInWithGooglePopup,
  signOutFirebase,
  updateUserProfileAndPrefs,
} from './lib/firebase';

type NavTab = 'dashboard' | 'modes' | 'leaderboard' | 'history' | 'profile' | 'settings';

interface SessionIdentity {
  uid: string;
  displayName: string;
  avatarId: AvatarId;
  email: string | null;
  isGuest: boolean;
  token: string;
}

const DEFAULT_PREFS: UserPreferences = {
  soundEnabled: true,
  musicEnabled: false,
  animationSpeed: 'normal',
};

function LudoVerseApp() {
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<SessionIdentity | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFS);
  const [profileStats, setProfileStats] = useState<PublicPlayerProfile | null>(null);

  const [navTab, setNavTab] = useState<NavTab>('dashboard');
  const [publicRooms, setPublicRooms] = useState<RoomSummary[]>([]);
  const [queueCounts, setQueueCounts] = useState<Record<GameMode, number>>({ '2p': 0, '4p': 0 });
  const [leaderboard, setLeaderboard] = useState<PublicPlayerProfile[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [matchHistory, setMatchHistory] = useState<MatchHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [createModalMode, setCreateModalMode] = useState<GameMode | null>(null);
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const recordedMatchesRef = useRef<Set<string>>(new Set());
  const loadedUidRef = useRef<string | null>(null);
  const autoGuestRef = useRef(false);
  const autoMatchRef = useRef(false);
  const pendingRoomFromUrl = useRef<string | null>(
    new URLSearchParams(window.location.search).get('room')?.toUpperCase() || null
  );

  // Sync audio preferences
  useEffect(() => {
    soundEngine.setSoundEnabled(preferences.soundEnabled);
    soundEngine.setMusicEnabled(preferences.musicEnabled);
  }, [preferences]);

  // Auth + ID token refresh listener (Google Firebase Auth, Anonymous/Custom-Token Guests, & Dev Preview Guests)
  useEffect(() => {
    const unsub = onIdTokenChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const isNewUid = loadedUidRef.current !== fbUser.uid;
          if (isNewUid) setAuthLoading(true);
          const tokenResult = await fbUser.getIdTokenResult();
          const token = tokenResult.token;
          const isGuestUser = fbUser.isAnonymous || Boolean(tokenResult.claims.isGuest);

          if (!isNewUid) {
            setIdentity((prev) => (prev && prev.uid === fbUser.uid ? { ...prev, token } : prev));
            return;
          }

          if (isGuestUser) {
            let metaName = fbUser.displayName || (tokenResult.claims.displayName as string) || 'Challenger';
            let metaAvatar: AvatarId = (tokenResult.claims.avatarId as AvatarId) || 'crown';
            try {
              const savedMeta = sessionStorage.getItem('ludoverse_guest_meta');
              if (savedMeta) {
                const parsed = JSON.parse(savedMeta) as { displayName?: string; avatarId?: AvatarId };
                if (parsed.displayName) metaName = parsed.displayName;
                if (parsed.avatarId) metaAvatar = parsed.avatarId;
              }
            } catch {
              // ignore storage errors
            }
            loadedUidRef.current = fbUser.uid;
            setIdentity({
              uid: fbUser.uid,
              displayName: metaName,
              avatarId: metaAvatar,
              email: null,
              isGuest: true,
              token,
            });
            setProfileStats({
              uid: fbUser.uid,
              displayName: metaName,
              avatarId: metaAvatar,
              wins: 0,
              losses: 0,
              matchesPlayed: 0,
              captures: 0,
              elo: 1200,
            });
            setAuthError(null);
            return;
          }

          const loaded = await ensureUserProfile(fbUser);
          loadedUidRef.current = fbUser.uid;
          setIdentity({
            uid: fbUser.uid,
            displayName: loaded.account.displayName,
            avatarId: loaded.account.avatarId,
            email: loaded.account.email,
            isGuest: false,
            token,
          });
          setPreferences(loaded.account.preferences);
          setProfileStats(loaded.stats);
          setAuthError(null);
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'Failed to load profile.');
        } finally {
          setAuthLoading(false);
          setAuthReady(true);
        }
      } else {
        loadedUidRef.current = null;
        // Restore local dev preview guest token from sessionStorage if present
        const savedGuest = sessionStorage.getItem('ludoverse_guest');
        if (savedGuest) {
          try {
            const parsed = JSON.parse(savedGuest) as SessionIdentity;
            setIdentity(parsed);
            setProfileStats({
              uid: parsed.uid,
              displayName: parsed.displayName,
              avatarId: parsed.avatarId,
              wins: 0,
              losses: 0,
              matchesPlayed: 0,
              captures: 0,
              elo: 1200,
            });
          } catch {
            sessionStorage.removeItem('ludoverse_guest');
          }
        }
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  const handleSoundEvent = useCallback((evt: GameState['lastEvent']) => {
    if (!evt) return;
    switch (evt.type) {
      case 'roll':
      case 'no_moves':
      case 'triple_six_forfeit':
        if (typeof evt.diceValue === 'number') {
          soundEngine.playDiceRoll();
        }
        break;
      case 'move':
        soundEngine.playTokenMove();
        break;
      case 'capture':
        soundEngine.playCapture();
        break;
      case 'home':
        soundEngine.playHomeFinish();
        break;
      case 'win':
        soundEngine.playVictory();
        break;
      default:
        break;
    }
  }, []);

  const handleChatReceived = useCallback(
    (msg: { senderUid: string; isSystem?: boolean }) => {
      if (!msg.isSystem && msg.senderUid !== identity?.uid) {
        soundEngine.playChatPing();
        if (!mobileChatOpen) {
          setUnreadChatCount((c) => c + 1);
        }
      }
    },
    [identity?.uid, mobileChatOpen]
  );

  const mp = useMultiplayer({
    uid: identity?.uid ?? null,
    token: identity?.token ?? null,
    displayName: identity?.displayName ?? 'Player',
    avatarId: identity?.avatarId ?? 'crown',
    onSoundEvent: handleSoundEvent,
    onChatReceived: handleChatReceived,
  });

  // Reset unread count & mobile drawer when entering or leaving a room
  useEffect(() => {
    setUnreadChatCount(0);
    setMobileChatOpen(false);
    if (mp.room) {
      mp.clearError();
    }
  }, [mp.room?.roomCode]);

  // Reset unread count when mobile chat opens
  useEffect(() => {
    if (mobileChatOpen) setUnreadChatCount(0);
  }, [mobileChatOpen]);

  // Auto-join room from ?room=CODE invite URL once authed
  useEffect(() => {
    if (mp.wsAuthed && pendingRoomFromUrl.current && !mp.room) {
      const code = pendingRoomFromUrl.current;
      pendingRoomFromUrl.current = null;
      mp.send('room:join', { roomCode: code });
    }
  }, [mp.wsAuthed, mp.room, mp.send]);

  // Support ?autostart=1 to boot straight into a playable AI match
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') !== '1' || !authReady) return;

    if (!identity && !autoGuestRef.current) {
      autoGuestRef.current = true;
      void handleGuestRegister('Challenger', 'crown');
      return;
    }
    if (identity && mp.wsAuthed && !mp.room && !autoMatchRef.current) {
      autoMatchRef.current = true;
      mp.send('room:create', {
        name: 'Quick Practice Salon',
        mode: '2p',
        isPrivate: true,
        withBots: true,
      });
    }
  }, [authReady, identity, mp.wsAuthed, mp.room]);

  // Sync document.body.dataset.state for game shell observability
  useEffect(() => {
    if (!identity) {
      document.body.dataset.state = 'title';
    } else if (mp.room?.state.status === 'playing') {
      document.body.dataset.state = 'playing';
    } else if (mp.room?.state.status === 'finished') {
      document.body.dataset.state = 'gameover';
    } else {
      document.body.dataset.state = 'lobby';
    }
  }, [identity, mp.room?.state.status]);

  // Record finished match to Firestore (and local guest history)
  useEffect(() => {
    const state = mp.room?.state;
    if (!state || state.status !== 'finished' || !identity) return;

    const matchKey = `${state.roomCode}_${state.endedAt ?? state.version}`;
    if (recordedMatchesRef.current.has(matchKey)) return;
    recordedMatchesRef.current.add(matchKey);

    const me = state.players.find((p) => p.uid === identity.uid);
    const didWin = !state.isDraw && state.winnerUid === identity.uid;
    const durationSec =
      state.startedAt && state.endedAt ? Math.round((state.endedAt - state.startedAt) / 1000) : 0;

    const matchItem: MatchHistoryItem = {
      matchId: `m_${state.roomCode}_${state.endedAt ?? Date.now()}`,
      roomCode: state.roomCode,
      mode: state.mode,
      winnerUid: state.winnerUid ?? 'draw',
      winnerName: state.winnerName ?? 'Mutual Draw',
      participantUids: state.players.filter((p) => !p.isBot).map((p) => p.uid),
      playerSummaries: state.players.map((p) => ({
        uid: p.uid,
        displayName: p.displayName,
        color: p.color,
        captures: p.captures,
        finishedCount: p.finishedCount,
        rank: p.rank ?? 1,
      })),
      durationSec,
      totalTurns: state.turnNumber,
      createdAt: state.endedAt ?? Date.now(),
    };

    setMatchHistory((prev) => [matchItem, ...prev]);

    if (!identity.isGuest && profileStats) {
      void recordMatchResultToFirestore({
        uid: identity.uid,
        match: matchItem,
        didWin,
        isDraw: state.isDraw,
        capturesEarned: me?.captures ?? 0,
        currentStats: profileStats,
      })
        .then((nextStats) => setProfileStats(nextStats))
        .catch(() => {});
    } else if (profileStats) {
      setProfileStats({
        ...profileStats,
        wins: profileStats.wins + (didWin ? 1 : 0),
        losses: profileStats.losses + (!didWin && !state.isDraw ? 1 : 0),
        matchesPlayed: profileStats.matchesPlayed + 1,
        captures: profileStats.captures + (me?.captures ?? 0),
        elo: Math.max(800, profileStats.elo + (didWin ? 24 : state.isDraw ? 4 : -12)),
      });
    }
  }, [mp.room?.state, identity, profileStats]);

  // Fetch public rooms when on dashboard/modes
  const refreshPublicRooms = useCallback(async () => {
    try {
      const res = await fetch('/api/rooms', {
        headers: identity?.token ? { Authorization: `Bearer ${identity.token}` } : undefined,
      });
      if (res.ok) {
        const data = await res.json();
        setPublicRooms(data.rooms ?? []);
        if (data.queues) setQueueCounts(data.queues);
      }
    } catch {
      // ignore transient network errors
    }
  }, [identity?.token]);

  useEffect(() => {
    if (identity && !mp.room && (navTab === 'dashboard' || navTab === 'modes')) {
      void refreshPublicRooms();
      const id = window.setInterval(() => void refreshPublicRooms(), 5000);
      return () => window.clearInterval(id);
    }
  }, [identity, mp.room, navTab, refreshPublicRooms]);

  // Load Leaderboard when tab opened
  useEffect(() => {
    if (navTab !== 'leaderboard' || !identity) return;
    setLeaderboardLoading(true);
    const load = async () => {
      try {
        const [fbRows, srvRes] = await Promise.all([
          !identity.isGuest ? fetchLeaderboardFromFirestore().catch(() => []) : Promise.resolve([]),
          fetch('/api/leaderboard', {
            headers: identity.token ? { Authorization: `Bearer ${identity.token}` } : undefined,
          })
            .then((r) => (r.ok ? r.json() : { leaders: [] }))
            .catch(() => ({ leaders: [] })),
        ]);
        const merged = new Map<string, PublicPlayerProfile>();
        for (const r of srvRes.leaders || []) {
          merged.set(r.uid, { ...r, losses: r.losses ?? 0, matchesPlayed: r.matchesPlayed ?? r.wins });
        }
        for (const r of fbRows) {
          merged.set(r.uid, r);
        }
        if (profileStats) {
          merged.set(profileStats.uid, profileStats);
        }
        setLeaderboard(Array.from(merged.values()).sort((a, b) => b.elo - a.elo));
      } finally {
        setLeaderboardLoading(false);
      }
    };
    void load();
  }, [navTab, identity, profileStats]);

  // Load History when tab opened
  useEffect(() => {
    if (navTab !== 'history' || !identity || identity.isGuest) return;
    setHistoryLoading(true);
    void fetchMatchHistoryFromFirestore(identity.uid)
      .then((items) => setMatchHistory(items))
      .catch(() => {})
      .finally(() => setHistoryLoading(false));
  }, [navTab, identity]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      sessionStorage.removeItem('ludoverse_guest');
      sessionStorage.removeItem('ludoverse_guest_meta');
      await signInWithGooglePopup();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (msg.includes('popup-closed-by-user')) {
        setAuthError('Google Sign-In was cancelled.');
      } else {
        setAuthError(msg);
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGuestRegister = async (displayName: string, avatarId: AvatarId) => {
    const res = await fetch('/api/auth/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName, avatarId }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to create guest session.');
    }

    sessionStorage.setItem('ludoverse_guest_meta', JSON.stringify({ displayName, avatarId }));

    if (data.customToken) {
      await signInWithFirebaseCustomToken(data.customToken, displayName);
      return;
    }

    if (data.useAnonymousAuth) {
      try {
        await signInGuestAnonymously(displayName);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Anonymous sign-in failed.';
        if (msg.includes('admin-restricted-operation') || msg.includes('operation-not-allowed')) {
          throw new Error(
            'Enable Anonymous sign-in in Firebase Console -> Authentication -> Sign-in method, or use Google Sign-In.'
          );
        }
        throw err;
      }
      return;
    }

    const guestSession: SessionIdentity = {
      uid: data.user.uid,
      displayName: data.user.displayName,
      avatarId: data.user.avatarId,
      email: null,
      isGuest: true,
      token: data.token,
    };
    sessionStorage.setItem('ludoverse_guest', JSON.stringify(guestSession));
    setIdentity(guestSession);
    setProfileStats({
      uid: guestSession.uid,
      displayName: guestSession.displayName,
      avatarId: guestSession.avatarId,
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      captures: 0,
      elo: 1200,
    });
  };

  const handleSignOut = async () => {
    if (mp.room) {
      mp.send('room:leave', { roomCode: mp.room.roomCode });
      mp.clearRoomLocal();
    }
    loadedUidRef.current = null;
    sessionStorage.removeItem('ludoverse_guest');
    sessionStorage.removeItem('ludoverse_guest_meta');
    if (auth.currentUser) {
      await signOutFirebase();
    }
    setIdentity(null);
    setProfileStats(null);
    setMatchHistory([]);
    setLeaderboard([]);
    setUnreadChatCount(0);
    setMobileChatOpen(false);
    setNavTab('dashboard');
  };

  const handleSaveProfile = async (displayName: string, avatarId: AvatarId) => {
    if (!identity) return;
    if (!identity.isGuest) {
      await updateUserProfileAndPrefs(identity.uid, { displayName, avatarId, preferences });
    } else {
      sessionStorage.setItem('ludoverse_guest_meta', JSON.stringify({ displayName, avatarId }));
      const saved = sessionStorage.getItem('ludoverse_guest');
      if (saved) {
        sessionStorage.setItem('ludoverse_guest', JSON.stringify({ ...identity, displayName, avatarId }));
      }
    }
    setIdentity((prev) => (prev ? { ...prev, displayName, avatarId } : prev));
    setProfileStats((prev) => (prev ? { ...prev, displayName, avatarId } : prev));
  };

  const handleUpdatePrefs = async (next: UserPreferences) => {
    setPreferences(next);
    if (identity && !identity.isGuest) {
      await updateUserProfileAndPrefs(identity.uid, {
        displayName: identity.displayName,
        avatarId: identity.avatarId,
        preferences: next,
      }).catch(() => {});
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0A0F1E] flex items-center justify-center text-[#9CA7C0] text-sm">
        Preparing LudoVerse...
      </div>
    );
  }

  // 1. Welcome / Onboarding / Auth Screen
  if (!identity) {
    return (
      <TitleScreen
        authLoading={authLoading}
        authError={authError}
        onGoogleSignIn={handleGoogleSignIn}
        onGuestRegister={handleGuestRegister}
        pendingRoomCode={pendingRoomFromUrl.current}
      />
    );
  }

  // 2. Active Match Game Screen (Game Shell)
  if (mp.room && (mp.room.state.status === 'playing' || mp.room.state.status === 'finished')) {
    return (
      <>
        <GameView
          room={mp.room}
          myUid={identity.uid}
          typingUsers={mp.typingUsers}
          soundEnabled={preferences.soundEnabled}
          musicEnabled={preferences.musicEnabled}
          animationSpeed={preferences.animationSpeed}
          unreadChatCount={unreadChatCount}
          mobileChatOpen={mobileChatOpen}
          onSetMobileChatOpen={setMobileChatOpen}
          onToggleSound={() =>
            void handleUpdatePrefs({ ...preferences, soundEnabled: !preferences.soundEnabled })
          }
          onToggleMusic={() =>
            void handleUpdatePrefs({ ...preferences, musicEnabled: !preferences.musicEnabled })
          }
          onRollDice={() => {
            mp.send('game:roll', {
              roomCode: mp.room!.roomCode,
              expectedVersion: mp.room!.state.version,
            });
          }}
          onSelectToken={(tokenId) => {
            mp.send('game:move', {
              roomCode: mp.room!.roomCode,
              tokenId,
              expectedVersion: mp.room!.state.version,
            });
          }}
          onVoteDraw={() => mp.send('game:draw_vote', { roomCode: mp.room!.roomCode })}
          onLeaveMatch={() => {
            mp.send('room:leave', { roomCode: mp.room!.roomCode });
            mp.clearRoomLocal();
          }}
          onPlayAgainBots={() => {
            const prevMode = mp.room!.state.mode;
            mp.send('room:leave', { roomCode: mp.room!.roomCode });
            mp.clearRoomLocal();
            mp.send('room:create', {
              name: `${identity.displayName}'s Rematch`,
              mode: prevMode,
              isPrivate: true,
              withBots: true,
            });
          }}
          onSendMessage={(text) =>
            mp.send('chat:send', { roomCode: mp.room!.roomCode, text })
          }
          onReactMessage={(messageId, emoji) =>
            mp.send('chat:react', { roomCode: mp.room!.roomCode, messageId, emoji })
          }
          onTypingChange={(isTyping) =>
            mp.send('chat:typing', { roomCode: mp.room!.roomCode, isTyping })
          }
        />
        {mp.errorMsg && (
          <div
            role="alert"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 bg-[#121829] border border-[#C83E4D] text-[#FCA5A5] px-4 py-2.5 rounded-xl text-sm flex items-center gap-3 shadow-xl"
          >
            <span>{mp.errorMsg}</span>
            <button type="button" onClick={mp.clearError} className="text-[#F7F3E8] underline text-xs">
              Dismiss
            </button>
          </div>
        )}
      </>
    );
  }

  // 3. Game Lobby Screen
  if (mp.room && mp.room.state.status === 'lobby') {
    return (
      <div className="min-h-screen bg-[#0A0F1E]">
        <header className="flex items-center justify-between gap-8 px-6 py-4 border-b border-white/10 bg-[#0F1526]">
          <span className="font-display text-2xl font-bold tracking-tight text-[#F7F3E8] whitespace-nowrap">
            LudoVerse
          </span>
          <span className="text-xs text-[#9CA7C0] whitespace-nowrap">
            Room {mp.room.roomCode} · Lobby
          </span>
          <div className="flex items-center gap-2.5 shrink-0">
            <AvatarCrest avatarId={identity.avatarId} size={30} />
            <span className="text-sm font-medium text-[#F7F3E8] hidden sm:inline">
              {identity.displayName}
            </span>
          </div>
        </header>
        <LobbyView
          room={mp.room}
          myUid={identity.uid}
          typingUsers={mp.typingUsers}
          onToggleReady={(ready) =>
            mp.send('room:ready', { roomCode: mp.room!.roomCode, ready })
          }
          onStartMatch={() => mp.send('room:start', { roomCode: mp.room!.roomCode })}
          onFillBotsStart={() =>
            mp.send('room:fill_bots_start', { roomCode: mp.room!.roomCode })
          }
          onLeaveRoom={() => {
            mp.send('room:leave', { roomCode: mp.room!.roomCode });
            mp.clearRoomLocal();
          }}
          onSendMessage={(text) =>
            mp.send('chat:send', { roomCode: mp.room!.roomCode, text })
          }
          onReactMessage={(messageId, emoji) =>
            mp.send('chat:react', { roomCode: mp.room!.roomCode, messageId, emoji })
          }
          onTypingChange={(isTyping) =>
            mp.send('chat:typing', { roomCode: mp.room!.roomCode, isTyping })
          }
        />
      </div>
    );
  }

  // 4. Platform Shell (Dashboard, Mode Select, Leaderboard, History, Profile, Settings)
  return (
    <div className="min-h-screen flex flex-col bg-[#0A0F1E]">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="flex items-center justify-between gap-8 px-4 sm:px-8 py-4 border-b border-white/10 bg-[#0E1425]">
        <button
          type="button"
          onClick={() => setNavTab('dashboard')}
          className="font-display text-2xl font-bold tracking-tight text-[#F7F3E8] whitespace-nowrap shrink-0"
        >
          LudoVerse
        </button>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium">
          {(
            [
              ['dashboard', 'Dashboard'],
              ['modes', 'Play Modes'],
              ['leaderboard', 'Leaderboard'],
              ['history', 'History'],
              ['profile', 'Profile'],
            ] as Array<[NavTab, string]>
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                setNavTab(tab);
              }}
              className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                navTab === tab
                  ? 'text-[#D4AF37] border-b border-[#D4AF37]'
                  : 'text-[#A8B1C7] hover:text-[#F7F3E8]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setNavTab('settings')}
            aria-label="Open settings"
            className="p-2 rounded-lg text-[#A8B1C7] hover:text-[#F7F3E8] hover:bg-white/5 transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setCreateModalMode('4p')}
            className="px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0A0F1E] text-xs font-semibold hover:bg-[#E2C052] transition-colors whitespace-nowrap shrink-0"
          >
            Create Table
          </button>
        </div>
      </header>

      {/* Mobile Nav Strip */}
      <nav aria-label="Mobile navigation" className="md:hidden flex items-center gap-2 px-4 py-2.5 border-b border-white/10 bg-[#0C1120] overflow-x-auto">
        {(
          [
            ['dashboard', 'Dashboard'],
            ['modes', 'Modes'],
            ['leaderboard', 'Ranks'],
            ['history', 'History'],
            ['profile', 'Profile'],
          ] as Array<[NavTab, string]>
        ).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            onClick={() => setNavTab(tab)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
              navTab === tab ? 'bg-[#D4AF37] text-[#0A0F1E]' : 'text-[#A8B1C7] bg-white/5'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* Main Content Area */}
      <main className="flex-1">
        {mp.errorMsg && (
          <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4">
            <div
              role="alert"
              className="bg-[#C83E4D]/15 border border-[#C83E4D]/50 text-[#FCA5A5] rounded-xl px-4 py-3 text-sm flex items-center justify-between"
            >
              <span>{mp.errorMsg}</span>
              <button type="button" onClick={mp.clearError} className="text-xs underline text-[#F7F3E8]">
                Dismiss
              </button>
            </div>
          </div>
        )}

        {navTab === 'dashboard' && (
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
            {/* Rejoin Active Match Banner */}
            {mp.activeReconnectCode && (
              <div className="bg-[#16213A] border border-[#D4AF37] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs uppercase tracking-[0.14em] text-[#D4AF37] font-semibold">
                    Match In Progress
                  </div>
                  <p className="text-sm text-[#F7F3E8] mt-1">
                    You have an active seat in room{' '}
                    <span className="font-mono-tabular font-semibold">{mp.activeReconnectCode}</span>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => mp.send('room:join', { roomCode: mp.activeReconnectCode })}
                  className="px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0A0F1E] text-sm font-semibold hover:bg-[#E2C052]"
                >
                  Rejoin Match
                </button>
              </div>
            )}

            {/* Hero Welcome & Quick Actions */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7 bg-[#121829] border border-white/10 rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-6">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <AvatarCrest avatarId={identity.avatarId} size={44} />
                    <div>
                      <h1 className="text-3xl font-semibold text-[#F7F3E8]">
                        Welcome back, {identity.displayName}
                      </h1>
                      <div className="text-xs text-[#9CA7C0]">
                        ELO <span className="font-mono-tabular text-[#D4AF37]">{profileStats?.elo ?? 1200}</span> ·{' '}
                        {profileStats?.wins ?? 0} wins · {mp.wsAuthed ? 'Live Sync Ready' : 'Connecting...'}
                      </div>
                    </div>
                  </div>
                  <p className="text-sm text-[#C7D0E2] leading-relaxed max-w-xl">
                    Host a private salon with friends, enter public 2-player or 4-player matchmaking, or challenge strategic AI opponents right now.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      mp.send('room:create', {
                        name: `${identity.displayName}'s AI Salon`,
                        mode: '4p',
                        isPrivate: true,
                        withBots: true,
                      })
                    }
                    className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#D4AF37] text-[#0A0F1E] font-semibold text-sm hover:bg-[#E2C052] transition-colors"
                  >
                    <Bot className="w-4 h-4" />
                    <span>Play vs AI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateModalMode('4p')}
                    className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#1A233D] border border-white/15 text-[#F7F3E8] font-medium text-sm hover:border-[#D4AF37] transition-colors"
                  >
                    <Plus className="w-4 h-4 text-[#D4AF37]" />
                    <span>Create Room</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setJoinModalOpen(true)}
                    className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#1A233D] border border-white/15 text-[#F7F3E8] font-medium text-sm hover:border-[#D4AF37] transition-colors"
                  >
                    <KeyRound className="w-4 h-4 text-[#D4AF37]" />
                    <span>Join Code</span>
                  </button>
                </div>
              </div>

              {/* Matchmaking Quick Launch */}
              <div className="lg:col-span-5 bg-[#121829] border border-white/10 rounded-2xl p-6 flex flex-col justify-between gap-4">
                <div>
                  <div className="text-xs uppercase tracking-[0.14em] text-[#D4AF37] font-medium">
                    Public Matchmaking
                  </div>
                  <h2 className="text-2xl font-semibold text-[#F7F3E8] mt-1">Instant Arena</h2>
                  <p className="text-sm text-[#9CA7C0] mt-1">
                    Enter the live queue to pair automatically with online challengers.
                  </p>
                </div>

                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => mp.send('matchmaking:join', { mode: '2p' })}
                    className="w-full flex items-center justify-between px-4 py-3 rounded-xl bg-[#0D1323] border border-white/10 hover:border-[#D4AF37] transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <Swords className="w-5 h-5 text-[#D4AF37]" />
                      <div>
                        <div className="text-sm font-semibold text-[#F7F3E8]">2-Player Duel</div>
                        <div className="text-xs text-[#9CA7C0]">Fast 1v1 diagonal clash</div>
                      </div>
                    </div>
                    <span className="text-xs font-mono-tabular text-[#D4AF37]">
                      {queueCounts['2p']} queued
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => mp.send('matchmaking:join', { mode: '4p' })}
                    className="w-full flex items-center justify-between px-4 py-3 rounded-xl bg-[#0D1323] border border-white/10 hover:border-[#D4AF37] transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <Users className="w-5 h-5 text-[#D4AF37]" />
                      <div>
                        <div className="text-sm font-semibold text-[#F7F3E8]">4-Player Grand Table</div>
                        <div className="text-xs text-[#9CA7C0]">Classic 4-corner championship</div>
                      </div>
                    </div>
                    <span className="text-xs font-mono-tabular text-[#D4AF37]">
                      {queueCounts['4p']} queued
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Open Public Tables */}
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-[#D4AF37]" />
                  <h2 className="text-2xl font-semibold text-[#F7F3E8]">Open Public Tables</h2>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshPublicRooms()}
                  className="flex items-center gap-1.5 text-xs text-[#9CA7C0] hover:text-[#F7F3E8]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh</span>
                </button>
              </div>

              {publicRooms.length === 0 ? (
                <div className="bg-[#121829] border border-white/10 rounded-2xl p-8 text-center text-sm text-[#9CA7C0]">
                  No public lobbies open right now. Create a public table or launch a private invite room above.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {publicRooms.map((r) => (
                    <div
                      key={r.roomCode}
                      className="bg-[#121829] border border-white/10 rounded-2xl p-5 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="text-xs text-[#D4AF37] font-mono-tabular">
                          {r.mode.toUpperCase()} · {r.roomCode}
                        </div>
                        <h3 className="text-lg font-semibold text-[#F7F3E8] mt-1 truncate">
                          {r.name}
                        </h3>
                        <p className="text-xs text-[#9CA7C0] mt-1">
                          Host: {r.hostName} · {r.playerCount}/{r.maxPlayers} players
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => mp.send('room:join', { roomCode: r.roomCode })}
                        className="w-full px-4 py-2 rounded-xl bg-[#1A233D] border border-[#D4AF37]/40 text-sm font-medium text-[#F7F3E8] hover:bg-[#D4AF37] hover:text-[#0A0F1E] transition-colors"
                      >
                        Join Table
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {navTab === 'modes' && (
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
            <div>
              <h1 className="text-3xl font-semibold text-[#F7F3E8]">Select Game Mode</h1>
              <p className="text-sm text-[#9CA7C0] mt-1">
                Choose a format to host with friends, match online, or practice offline-style against AI bots.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {[
                {
                  title: '2-Player Online Duel',
                  desc: 'Head-to-head diagonal board showdown. Create a private code or open public lobby.',
                  action: 'Create 2P Room',
                  onClick: () => setCreateModalMode('2p'),
                },
                {
                  title: '4-Player Grand Table',
                  desc: 'Full four-corner classic Ludo with alliances, cross-track captures, and live table chat.',
                  action: 'Create 4P Room',
                  onClick: () => setCreateModalMode('4p'),
                },
                {
                  title: 'Practice 2P vs Smart AI',
                  desc: 'Instant 1v1 match against a tactical server-backed AI opponent with full rules.',
                  action: 'Start 2P Practice',
                  onClick: () =>
                    mp.send('room:create', {
                      name: `${identity.displayName} vs AI`,
                      mode: '2p',
                      isPrivate: true,
                      withBots: true,
                    }),
                },
                {
                  title: 'Practice 4P vs Smart AI',
                  desc: 'Play a complete four-player championship immediately with three AI challengers.',
                  action: 'Start 4P Practice',
                  onClick: () =>
                    mp.send('room:create', {
                      name: `${identity.displayName}'s 4P Practice`,
                      mode: '4p',
                      isPrivate: true,
                      withBots: true,
                    }),
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className="bg-[#121829] border border-white/10 rounded-2xl p-6 flex flex-col justify-between gap-5"
                >
                  <div>
                    <h2 className="text-2xl font-semibold text-[#F7F3E8]">{card.title}</h2>
                    <p className="text-sm text-[#9CA7C0] mt-2 leading-relaxed">{card.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={card.onClick}
                    className="self-start px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0A0F1E] text-sm font-semibold hover:bg-[#E2C052]"
                  >
                    {card.action}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {navTab === 'leaderboard' && (
          <LeaderboardView
            leaders={leaderboard}
            loading={leaderboardLoading}
            myUid={identity.uid}
          />
        )}

        {navTab === 'history' && (
          <HistoryView matches={matchHistory} loading={historyLoading} myUid={identity.uid} />
        )}

        {navTab === 'profile' && profileStats && (
          <ProfileView
            profile={profileStats}
            email={identity.email}
            isGuest={identity.isGuest}
            onSaveProfile={handleSaveProfile}
            onSignOut={handleSignOut}
          />
        )}

        {navTab === 'settings' && (
          <SettingsView
            preferences={preferences}
            isGuest={identity.isGuest}
            onUpdatePreferences={(next) => void handleUpdatePrefs(next)}
          />
        )}
      </main>

      {/* Modals */}
      {createModalMode && (
        <CreateRoomModal
          defaultMode={createModalMode}
          onClose={() => setCreateModalMode(null)}
          onCreate={(opts) => {
            setCreateModalMode(null);
            mp.send('room:create', opts);
          }}
        />
      )}

      {joinModalOpen && (
        <JoinRoomModal
          onClose={() => setJoinModalOpen(false)}
          onJoin={(code) => {
            setJoinModalOpen(false);
            mp.send('room:join', { roomCode: code });
          }}
        />
      )}

      {mp.queuedMode && (
        <MatchmakingModal
          mode={mp.queuedMode}
          queueCount={mp.queueCounts[mp.queuedMode]}
          onCancel={() => mp.send('matchmaking:leave')}
          onPlayBotsInstead={() => {
            const m = mp.queuedMode!;
            mp.send('matchmaking:leave');
            mp.send('room:create', {
              name: `${identity.displayName}'s Practice`,
              mode: m,
              isPrivate: true,
              withBots: true,
            });
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LudoVerseApp />
    </ErrorBoundary>
  );
}
