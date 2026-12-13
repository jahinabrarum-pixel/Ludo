import React, { useState } from 'react';
import { Check, Copy, Link2, LogOut, Play, Sparkles, UserCheck, Users } from 'lucide-react';
import { PLAYER_THEME } from '../game/boardGeometry';
import { MODE_COLORS } from '../game/ludoEngine';
import { ActiveRoomPayload, TypingUser } from '../hooks/useMultiplayer';
import { AvatarCrest } from './AvatarCrest';
import { LiveChatPanel } from './LiveChatPanel';

interface LobbyViewProps {
  room: ActiveRoomPayload;
  myUid: string;
  typingUsers: TypingUser[];
  onToggleReady: (ready: boolean) => void;
  onStartMatch: () => void;
  onFillBotsStart: () => void;
  onLeaveRoom: () => void;
  onSendMessage: (text: string) => void;
  onReactMessage: (id: string, emoji: string) => void;
  onTypingChange: (isTyping: boolean) => void;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  room,
  myUid,
  typingUsers,
  onToggleReady,
  onStartMatch,
  onFillBotsStart,
  onLeaveRoom,
  onSendMessage,
  onReactMessage,
  onTypingChange,
}) => {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const { state } = room;
  const maxPlayers = state.mode === '2p' ? 2 : 4;
  const seatColors = MODE_COLORS[state.mode];
  const isHost = room.hostUid === myUid;
  const me = state.players.find((p) => p.uid === myUid);
  const allFilled = state.players.length === maxPlayers;
  const allReady = allFilled && state.players.every((p) => p.isBot || p.isReady);

  const inviteUrl = `${window.location.origin}/?room=${room.roomCode}`;

  const copyCode = async () => {
    await navigator.clipboard?.writeText(room.roomCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const copyLink = async () => {
    await navigator.clipboard?.writeText(inviteUrl).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Room Details & Seat Roster */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          <div className="bg-[#121829] border border-white/10 rounded-2xl p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-white/10">
              <div>
                <div className="text-xs text-[#D4AF37] uppercase tracking-[0.14em] font-medium mb-1">
                  {state.mode === '2p' ? 'Two-Player Duel' : 'Four-Player Table'} ·{' '}
                  {room.isPrivate ? 'Private Salon' : 'Public Table'}
                </div>
                <h1 className="text-3xl font-semibold text-[#F7F3E8]">{room.name}</h1>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={copyCode}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0A0F1E] border border-[#D4AF37]/40 text-sm font-mono-tabular text-[#F7F3E8] hover:border-[#D4AF37] transition-colors whitespace-nowrap"
                >
                  {copiedCode ? <Check className="w-4 h-4 text-[#86EFAC]" /> : <Copy className="w-4 h-4 text-[#D4AF37]" />}
                  <span>Code: {room.roomCode}</span>
                </button>
                <button
                  type="button"
                  onClick={copyLink}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#1A233D] border border-white/10 text-sm text-[#F7F3E8] hover:border-white/25 transition-colors whitespace-nowrap"
                >
                  {copiedLink ? <Check className="w-4 h-4 text-[#86EFAC]" /> : <Link2 className="w-4 h-4 text-[#D4AF37]" />}
                  <span>{copiedLink ? 'Invite Copied' : 'Copy Invite Link'}</span>
                </button>
              </div>
            </div>

            {/* Player Seats Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-6">
              {seatColors.map((color, idx) => {
                const player = state.players.find((p) => p.color === color);
                const theme = PLAYER_THEME[color];
                return (
                  <div
                    key={color}
                    className={`rounded-xl p-4 border transition-colors ${
                      player
                        ? 'bg-[#161F36] border-white/15'
                        : 'bg-[#0D1323] border-dashed border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {player ? (
                          <AvatarCrest avatarId={player.avatarId} size={42} />
                        ) : (
                          <div
                            className="w-[42px] h-[42px] rounded-full border border-white/15 flex items-center justify-center text-xs text-[#6B7694]"
                            style={{ backgroundColor: theme.light }}
                          >
                            {idx + 1}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: theme.fill }}
                            />
                            <span className="font-semibold text-[#F7F3E8] truncate">
                              {player ? player.displayName : `Open ${theme.label} Seat`}
                            </span>
                          </div>
                          <div className="text-xs text-[#9CA7C0] mt-0.5">
                            {player ? (
                              <>
                                {theme.label}
                                {player.uid === room.hostUid && ' · Host'}
                                {!player.connected && ' · Reconnecting'}
                              </>
                            ) : (
                              'Waiting for player to join...'
                            )}
                          </div>
                        </div>
                      </div>

                      {player && (
                        <span
                          className={`text-xs font-medium px-2.5 py-1 rounded-md whitespace-nowrap ${
                            player.isReady || player.isBot
                              ? 'bg-[#2E8B57]/25 text-[#86EFAC]'
                              : 'bg-white/5 text-[#9CA7C0]'
                          }`}
                        >
                          {player.isReady || player.isBot ? 'Ready' : 'Waiting'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Lobby Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/10">
              <div className="flex items-center gap-3 text-xs text-[#9CA7C0]">
                <Users className="w-4 h-4 text-[#D4AF37]" />
                <span>
                  {state.players.length}/{maxPlayers} seats filled · Turn timer {state.turnTimeoutSec}s
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/15 text-sm text-[#D1D7E6] hover:bg-white/5 transition-colors whitespace-nowrap"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Leave</span>
                </button>

                {me && (
                  <button
                    type="button"
                    onClick={() => onToggleReady(!me.isReady)}
                    className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium border transition-colors whitespace-nowrap ${
                      me.isReady
                        ? 'bg-[#2E8B57]/25 border-[#2E8B57] text-[#86EFAC]'
                        : 'bg-[#1A233D] border-[#D4AF37]/50 text-[#F7F3E8] hover:border-[#D4AF37]'
                    }`}
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>{me.isReady ? 'Ready' : 'Mark Ready'}</span>
                  </button>
                )}

                {isHost && allFilled && (
                  <button
                    type="button"
                    onClick={onStartMatch}
                    disabled={!allReady}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#0A0F1E] font-semibold text-sm hover:bg-[#E2C052] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                  >
                    <Play className="w-4 h-4" />
                    <span>Start Match</span>
                  </button>
                )}

                {isHost && !allFilled && (
                  <button
                    type="button"
                    onClick={onFillBotsStart}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#0A0F1E] font-semibold text-sm hover:bg-[#E2C052] transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Fill Empty Seats with AI & Start</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Integrated Lobby Chat */}
        <div className="lg:col-span-4 h-[480px] lg:h-auto min-h-[420px]">
          <LiveChatPanel
            messages={room.chat}
            myUid={myUid}
            onlineCount={state.players.filter((p) => p.connected && !p.isBot).length}
            typingUsers={typingUsers}
            onSendMessage={onSendMessage}
            onReactMessage={onReactMessage}
            onTypingChange={onTypingChange}
          />
        </div>
      </div>
    </div>
  );
};
