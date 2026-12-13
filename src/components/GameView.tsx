import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Flag,
  Handshake,
  LogOut,
  MessageSquare,
  Volume2,
  VolumeX,
  Music,
} from 'lucide-react';
import { PLAYER_THEME } from '../game/boardGeometry';
import { ActiveRoomPayload, TypingUser } from '../hooks/useMultiplayer';
import { AvatarCrest } from './AvatarCrest';
import { LiveChatPanel } from './LiveChatPanel';
import { LudoBoard } from './LudoBoard';
import { TactileDie } from './TactileDie';

interface GameViewProps {
  room: ActiveRoomPayload;
  myUid: string;
  typingUsers: TypingUser[];
  soundEnabled: boolean;
  musicEnabled: boolean;
  animationSpeed: 'normal' | 'fast';
  unreadChatCount: number;
  mobileChatOpen: boolean;
  onSetMobileChatOpen: (open: boolean) => void;
  onToggleSound: () => void;
  onToggleMusic: () => void;
  onRollDice: () => void;
  onSelectToken: (tokenId: number) => void;
  onVoteDraw: () => void;
  onLeaveMatch: () => void;
  onPlayAgainBots: () => void;
  onSendMessage: (text: string) => void;
  onReactMessage: (id: string, emoji: string) => void;
  onTypingChange: (isTyping: boolean) => void;
}

export const GameView: React.FC<GameViewProps> = ({
  room,
  myUid,
  typingUsers,
  soundEnabled,
  musicEnabled,
  animationSpeed,
  unreadChatCount,
  mobileChatOpen,
  onSetMobileChatOpen,
  onToggleSound,
  onToggleMusic,
  onRollDice,
  onSelectToken,
  onVoteDraw,
  onLeaveMatch,
  onPlayAgainBots,
  onSendMessage,
  onReactMessage,
  onTypingChange,
}) => {
  const { state } = room;
  const [rollingAnim, setRollingAnim] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(state.turnTimeoutSec);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const activePlayer = state.players[state.activePlayerIndex];
  const isMyTurn = state.status === 'playing' && activePlayer?.uid === myUid;
  const canRoll = isMyTurn && state.phase === 'awaiting_roll';

  // Trigger brief tactile die roll animation on actual dice roll events
  useEffect(() => {
    if (
      typeof state.lastEvent?.diceValue === 'number' &&
      (state.lastEvent.type === 'roll' ||
        state.lastEvent.type === 'no_moves' ||
        state.lastEvent.type === 'triple_six_forfeit')
    ) {
      setRollingAnim(true);
      const t = window.setTimeout(() => setRollingAnim(false), 420);
      return () => window.clearTimeout(t);
    }
  }, [state.version, state.lastEvent]);

  // Close rules modal on Escape
  useEffect(() => {
    if (!showRules) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowRules(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showRules]);

  // Live countdown display
  useEffect(() => {
    if (state.status !== 'playing') return;
    const update = () => {
      const rem = Math.max(0, Math.ceil((state.turnDeadlineAt - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    update();
    const id = window.setInterval(update, 500);
    return () => window.clearInterval(id);
  }, [state.turnDeadlineAt, state.status]);

  const handleCopyCode = async () => {
    await navigator.clipboard?.writeText(room.roomCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1600);
  };

  const handleRollClick = () => {
    if (!canRoll || rollingAnim) return;
    setRollingAnim(true);
    onRollDice();
    window.setTimeout(() => setRollingAnim(false), 420);
  };

  const humanCount = state.players.filter((p) => !p.isBot && p.connected).length;
  const hasVotedDraw = state.drawVotes.includes(myUid);

  return (
    <div className="min-h-screen flex flex-col bg-[#0A0F1E]">
      {/* Compact Game Shell Top Bar */}
      <header className="flex items-center justify-between gap-2 sm:gap-4 px-3 sm:px-6 py-2.5 sm:py-3 border-b border-white/10 bg-[#0F1526]">
        <div className="flex items-center gap-3 sm:gap-4 shrink-0">
          <span className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F7F3E8] whitespace-nowrap shrink-0">
            LudoVerse
          </span>
          <button
            type="button"
            onClick={handleCopyCode}
            aria-label="Copy room code"
            className="hidden sm:flex items-center gap-1.5 text-xs font-mono-tabular text-[#D4AF37] hover:text-[#F5D77F] transition-colors whitespace-nowrap"
          >
            {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{room.roomCode}</span>
          </button>
          <span className="hidden md:inline text-xs text-[#9CA7C0] whitespace-nowrap">
            · Turn <span className="font-mono-tabular">{state.turnNumber}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowRules(true)}
            aria-label="Game rules"
            className="p-1.5 sm:p-2 rounded-lg text-[#9CA7C0] hover:text-[#F7F3E8] hover:bg-white/5 transition-colors shrink-0"
          >
            <BookOpen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
            className="p-1.5 sm:p-2 rounded-lg text-[#9CA7C0] hover:text-[#F7F3E8] hover:bg-white/5 transition-colors shrink-0"
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-[#D4AF37]" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onToggleMusic}
            aria-label={musicEnabled ? 'Mute ambient music' : 'Play ambient music'}
            className="hidden sm:inline-flex p-2 rounded-lg text-[#9CA7C0] hover:text-[#F7F3E8] hover:bg-white/5 transition-colors shrink-0"
          >
            <Music className={`w-4 h-4 ${musicEnabled ? 'text-[#D4AF37]' : ''}`} />
          </button>
          {state.status === 'playing' && humanCount > 1 && (
            <button
              type="button"
              onClick={onVoteDraw}
              disabled={hasVotedDraw}
              aria-label="Propose mutual draw"
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 text-xs text-[#D1D7E6] hover:bg-white/5 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              <Handshake className="w-3.5 h-3.5" />
              <span>{hasVotedDraw ? `Draw (${state.drawVotes.length}/${humanCount})` : 'Draw'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onSetMobileChatOpen(!mobileChatOpen)}
            aria-label="Toggle live chat"
            className="lg:hidden relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#18213A] border border-white/15 text-xs text-[#F7F3E8] whitespace-nowrap shrink-0"
          >
            <MessageSquare className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Chat</span>
            {unreadChatCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-[#D4AF37] text-[#0A0F1E] font-mono-tabular text-[10px] font-bold">
                {unreadChatCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={onLeaveMatch}
            aria-label="Leave match"
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-white/15 text-xs text-[#FCA5A5] hover:bg-[#C83E4D]/15 transition-colors whitespace-nowrap shrink-0"
          >
            {state.status === 'playing' ? <Flag className="w-3.5 h-3.5" /> : <LogOut className="w-3.5 h-3.5" />}
            <span>{state.status === 'playing' ? 'Resign' : 'Exit'}</span>
          </button>
        </div>
      </header>

      {/* Main Arena + Integrated Chat */}
      <main className="flex-1 max-w-[1400px] w-full mx-auto px-3 sm:px-6 py-4 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left/Center: Player Cards + Board + Dice Dock */}
        <div className="lg:col-span-8 flex flex-col justify-between gap-3.5">
          {/* Player Roster Strip */}
          <div className={`grid gap-2.5 ${state.players.length === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
            {state.players.map((p, idx) => {
              const theme = PLAYER_THEME[p.color];
              const isTurn = state.status === 'playing' && state.activePlayerIndex === idx;
              return (
                <div
                  key={p.uid}
                  className={`rounded-xl px-2.5 sm:px-3 py-2 sm:py-2.5 border transition-all ${
                    isTurn
                      ? 'bg-[#17213B] border-[#D4AF37] shadow-[0_0_20px_rgba(212,175,55,0.16)]'
                      : 'bg-[#11172A] border-white/10 opacity-85'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <AvatarCrest avatarId={p.avatarId} size={28} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F7F3E8] truncate">
                          {p.displayName}{p.uid === myUid ? ' (You)' : ''}
                        </div>
                        <div className="text-[11px] text-[#9CA7C0] flex items-center gap-1 whitespace-nowrap">
                          <span
                            className="inline-block w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: theme.fill }}
                          />
                          <span className="font-mono-tabular">{p.finishedCount}/4</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{p.captures} cap</span>
                        </div>
                      </div>
                    </div>
                    {isTurn && (
                      <span className="text-xs font-mono-tabular text-[#D4AF37] shrink-0">
                        {secondsLeft}s
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Centerpiece Board */}
          <div className="flex-1 flex items-center justify-center">
            <LudoBoard
              state={state}
              myUid={myUid}
              animationSpeed={animationSpeed}
              onSelectToken={onSelectToken}
            />
          </div>

          {/* Bottom Unified Control Dock */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-[#11172A] border border-white/10 rounded-2xl px-4 py-3">
            <div className="flex items-center gap-4">
              <TactileDie
                value={state.diceValue}
                rolling={rollingAnim}
                canRoll={canRoll}
                activeColor={activePlayer?.color ?? 'red'}
                onRoll={handleRollClick}
              />
              {isMyTurn && state.phase === 'awaiting_move' && (
                <div className="text-xs sm:text-sm text-[#F5D77F] font-medium">
                  Select a highlighted token on the board ({state.legalMoves.length} legal{' '}
                  {state.legalMoves.length === 1 ? 'move' : 'moves'})
                </div>
              )}
            </div>

            <div className="text-xs text-[#A8B1C7] max-w-xs sm:text-right">
              {state.lastEvent?.message ?? 'Roll the dice to begin.'}
            </div>
          </div>
        </div>

        {/* Right: Desktop Live Chat */}
        <div className="hidden lg:block lg:col-span-4 h-[calc(100vh-92px)] max-h-[820px]">
          <LiveChatPanel
            messages={room.chat}
            myUid={myUid}
            onlineCount={humanCount}
            typingUsers={typingUsers}
            onSendMessage={onSendMessage}
            onReactMessage={onReactMessage}
            onTypingChange={onTypingChange}
          />
        </div>
      </main>

      {/* Mobile Chat Drawer */}
      {mobileChatOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-black/70 flex justify-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) onSetMobileChatOpen(false);
          }}
        >
          <div className="w-full max-w-sm h-full p-3 bg-[#0A0F1E]">
            <LiveChatPanel
              messages={room.chat}
              myUid={myUid}
              onlineCount={humanCount}
              typingUsers={typingUsers}
              onSendMessage={onSendMessage}
              onReactMessage={onReactMessage}
              onTypingChange={onTypingChange}
              onCloseMobile={() => onSetMobileChatOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Rules Reference Modal */}
      {showRules && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="LudoVerse Rules"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRules(false);
          }}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="max-w-lg w-full bg-[#121829] border border-[#D4AF37]/30 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-semibold text-[#F7F3E8]">Traditional Ludo Rules</h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="text-sm text-[#9CA7C0] hover:text-[#F7F3E8]"
              >
                Close
              </button>
            </div>
            <ul className="space-y-2 text-sm text-[#D1D7E6] leading-relaxed list-disc pl-5">
              <li>Roll a 6 to deploy a token from your home yard onto your colored start cell.</li>
              <li>Rolling a 6, capturing an opponent token, or reaching the center Home grants a bonus roll.</li>
              <li>Rolling three consecutive 6s forfeits your turn automatically.</li>
              <li>Star squares and start squares are safe sanctuaries — tokens there cannot be captured.</li>
              <li>Landing on an opponent token on any non-safe cell sends it back to its yard.</li>
              <li>An exact roll is required to enter the central Home Sanctuary. First player with all 4 tokens home wins.</li>
            </ul>
          </div>
        </div>
      )}

      {/* Victory / Match Summary Modal */}
      {state.status === 'finished' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Match Result"
          data-testid="match-result-modal"
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-[#121829] border border-[#D4AF37]/50 rounded-2xl p-6 text-center space-y-5 shadow-2xl">
            <img
              src="/src/assets/images/ludo_victory_crest_1797167235397.jpg"
              alt="Championship Victory Crest"
              referrerPolicy="no-referrer"
              className="w-24 h-24 rounded-full mx-auto object-cover border-2 border-[#D4AF37]"
            />
            <div>
              <div className="text-xs uppercase tracking-[0.16em] text-[#D4AF37] font-medium">
                {state.isDraw ? 'Mutual Draw' : 'Match Concluded'}
              </div>
              <h2 className="text-3xl font-bold text-[#F7F3E8] mt-1">
                {state.isDraw
                  ? 'Honors Shared'
                  : state.winnerUid === myUid
                    ? 'Victory Claimed!'
                    : `${state.winnerName} Wins`}
              </h2>
              <p className="text-sm text-[#9CA7C0] mt-1">
                {state.lastEvent?.message}
              </p>
            </div>

            <div className="space-y-2 text-left">
              {[...state.players]
                .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))
                .map((p) => (
                  <div
                    key={p.uid}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#0D1323] border border-white/10 text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-tabular text-[#D4AF37] font-semibold">
                        #{p.rank ?? '-'}
                      </span>
                      <AvatarCrest avatarId={p.avatarId} size={26} />
                      <span className="text-[#F7F3E8] font-medium">{p.displayName}</span>
                    </div>
                    <div className="text-xs text-[#9CA7C0] font-mono-tabular">
                      {p.finishedCount}/4 · {p.captures} cap
                    </div>
                  </div>
                ))}
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onLeaveMatch}
                className="flex-1 px-4 py-2.5 rounded-lg border border-white/15 text-sm font-medium text-[#F7F3E8] hover:bg-white/5 transition-colors"
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={onPlayAgainBots}
                data-start="true"
                className="flex-1 px-4 py-2.5 rounded-lg bg-[#D4AF37] text-[#0A0F1E] text-sm font-semibold hover:bg-[#E2C052] transition-colors"
              >
                Play Again
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
