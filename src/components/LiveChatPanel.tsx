import React, { useEffect, useRef, useState } from 'react';
import { Send, Smile, MessageSquare, X } from 'lucide-react';
import { PLAYER_THEME } from '../game/boardGeometry';
import { ChatMessage } from '../game/types';
import { TypingUser } from '../hooks/useMultiplayer';
import { AvatarCrest } from './AvatarCrest';

interface LiveChatPanelProps {
  messages: ChatMessage[];
  myUid: string;
  onlineCount: number;
  typingUsers: TypingUser[];
  onSendMessage: (text: string) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onTypingChange: (isTyping: boolean) => void;
  onCloseMobile?: () => void;
}

const QUICK_REACTIONS = ['👍', '🔥', '👏', '🎲', '👑', '😅'];
const EMOJI_PICKER = [
  '🎲', '👑', '🏆', '🔥', '👏', '👍', '😅', '😮',
  '😎', '🤝', '✨', '🎯', '💥', '🫡', '🎉', '🙏',
];

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const LiveChatPanel: React.FC<LiveChatPanelProps> = ({
  messages,
  myUid,
  onlineCount,
  typingUsers,
  onSendMessage,
  onReactMessage,
  onTypingChange,
  onCloseMobile,
}) => {
  const [draft, setDraft] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [hoveredMsgId, setHoveredMsgId] = useState<string | null>(null);
  const [pinnedMsgId, setPinnedMsgId] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    };
  }, []);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    onTypingChange(val.trim().length > 0);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      onTypingChange(false);
    }, 1800);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft('');
    setShowEmojiPicker(false);
    onTypingChange(false);
  };

  return (
    <aside
      aria-label="Table chat"
      className="flex flex-col h-full bg-[#101628] border border-white/10 rounded-2xl overflow-hidden shadow-xl"
      data-testid="live-chat-panel"
    >
      {/* Chat Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-[#131B31]">
        <div className="flex items-center gap-2.5">
          <MessageSquare className="w-4 h-4 text-[#D4AF37]" />
          <h2 className="text-base font-semibold text-[#F7F3E8] tracking-wide">Table Chat</h2>
          <span className="text-xs text-[#9CA7C0] font-mono-tabular">
            · {onlineCount} online
          </span>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close chat panel"
            className="p-1.5 rounded-lg text-[#9CA7C0] hover:text-[#F7F3E8] hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 min-h-[240px]">
        {messages.map((msg) => {
          if (msg.isSystem) {
            return (
              <div key={msg.id} className="text-center py-1">
                <span className="text-[11px] text-[#9CA7C0] leading-relaxed">
                  {msg.text} · <span className="font-mono-tabular">{formatTime(msg.timestamp)}</span>
                </span>
              </div>
            );
          }

          const isMe = msg.senderUid === myUid;
          const colorTheme = msg.senderColor ? PLAYER_THEME[msg.senderColor] : null;
          const reactionEntries = Object.entries(msg.reactions || {}).filter(
            ([, uids]) => uids.length > 0
          );

          return (
            <div
              key={msg.id}
              onMouseEnter={() => setHoveredMsgId(msg.id)}
              onMouseLeave={() => setHoveredMsgId(null)}
              className={`group flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
            >
              <div className="flex items-center gap-1.5 mb-1 text-[11px] text-[#9CA7C0]">
                {!isMe && <AvatarCrest avatarId={msg.senderAvatar} size={18} />}
                <span
                  className="font-medium"
                  style={{ color: colorTheme ? colorTheme.text : '#F7F3E8' }}
                >
                  {isMe ? 'You' : msg.senderName}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{formatTime(msg.timestamp)}</span>
              </div>

              <div
                onClick={() => {
                  if (pinnedMsgId === msg.id) {
                    setPinnedMsgId(null);
                    setHoveredMsgId(null);
                  } else {
                    setPinnedMsgId(msg.id);
                  }
                }}
                className={`relative max-w-[85%] rounded-xl px-3 py-2 text-sm leading-snug break-words cursor-pointer ${
                  isMe
                    ? 'bg-[#1D2847] text-[#F7F3E8] border border-[#D4AF37]/30'
                    : 'bg-[#161E34] text-[#F7F3E8] border border-white/10'
                }`}
              >
                {msg.text}
              </div>

              {/* Existing Reactions */}
              {reactionEntries.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {reactionEntries.map(([emoji, uids]) => {
                    const reacted = uids.includes(myUid);
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => onReactMessage(msg.id, emoji)}
                        aria-label={`Toggle ${emoji} reaction (${uids.length})`}
                        className={`text-xs px-1.5 py-0.5 rounded-md border transition-colors ${
                          reacted
                            ? 'bg-[#D4AF37]/20 border-[#D4AF37]/60 text-[#F7F3E8]'
                            : 'bg-[#161E34] border-white/10 text-[#9CA7C0] hover:border-white/25'
                        }`}
                      >
                        {emoji} <span className="font-mono-tabular text-[11px]">{uids.length}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Quick Reaction Bar on Hover or Tap */}
              {(hoveredMsgId === msg.id || pinnedMsgId === msg.id) && (
                <div className="flex items-center gap-0.5 mt-1 bg-[#0B1020] border border-white/10 rounded-lg px-1.5 py-0.5">
                  {QUICK_REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        onReactMessage(msg.id, emoji);
                        setPinnedMsgId(null);
                      }}
                      aria-label={`React with ${emoji}`}
                      className="text-xs px-1 py-0.5 rounded hover:bg-white/10 transition-colors"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div ref={listEndRef} />
      </div>

      {/* Typing Indicator */}
      <div className="px-4 h-5 flex items-center text-[11px] text-[#D4AF37]">
        {typingUsers.length > 0 && (
          <span className="truncate">
            {typingUsers.map((u) => u.displayName).join(', ')}{' '}
            {typingUsers.length === 1 ? 'is' : 'are'} typing...
          </span>
        )}
      </div>

      {/* Emoji Picker Drawer */}
      {showEmojiPicker && (
        <div className="px-3 py-2 border-t border-white/10 bg-[#0D1323] grid grid-cols-8 gap-1">
          {EMOJI_PICKER.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => handleDraftChange(draft + emoji)}
              aria-label={`Insert ${emoji}`}
              className="p-1.5 text-base rounded hover:bg-white/10 transition-colors"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* Quick Emoji Strip */}
      <div className="px-3 py-1.5 border-t border-white/5 bg-[#0F1526] flex items-center gap-1 overflow-x-auto">
        {QUICK_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onSendMessage(emoji)}
            aria-label={`Send quick ${emoji}`}
            className="text-xs px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 text-[#F7F3E8] shrink-0 transition-colors"
          >
            {emoji}
          </button>
        ))}
      </div>

      {/* Input Form */}
      <form onSubmit={handleSubmit} className="p-2.5 border-t border-white/10 bg-[#131B31] flex items-center gap-2">
        <button
          type="button"
          onClick={() => setShowEmojiPicker((v) => !v)}
          aria-label="Toggle emoji picker"
          aria-expanded={showEmojiPicker}
          className="p-2 rounded-lg text-[#9CA7C0] hover:text-[#D4AF37] hover:bg-white/5 transition-colors shrink-0"
        >
          <Smile className="w-4 h-4" />
        </button>
        <input
          type="text"
          value={draft}
          onChange={(e) => handleDraftChange(e.target.value)}
          maxLength={320}
          placeholder="Message table..."
          aria-label="Chat message input"
          className="flex-1 min-w-0 bg-[#0A0F1E] border border-white/10 rounded-lg px-3 py-2 text-sm text-[#F7F3E8] placeholder:text-[#6B7694] focus:outline-none focus:border-[#D4AF37]"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Send message"
          className="p-2 rounded-lg bg-[#D4AF37] text-[#0A0F1E] hover:bg-[#E2C052] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
};
