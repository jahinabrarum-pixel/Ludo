import React, { useEffect, useState } from 'react';
import { Loader2, Lock, Globe, X } from 'lucide-react';
import { GameMode } from '../game/types';

interface CreateRoomModalProps {
  defaultMode: GameMode;
  onClose: () => void;
  onCreate: (opts: { name: string; mode: GameMode; isPrivate: boolean; turnTimeoutSec: number }) => void;
}

export const CreateRoomModal: React.FC<CreateRoomModalProps> = ({
  defaultMode,
  onClose,
  onCreate,
}) => {
  const [name, setName] = useState('');
  const [mode, setMode] = useState<GameMode>(defaultMode);
  const [isPrivate, setIsPrivate] = useState(true);
  const [turnTimeoutSec, setTurnTimeoutSec] = useState(30);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length > 0 && trimmed.length < 2) {
      setErr('Room name must be at least 2 characters.');
      return;
    }
    onCreate({
      name: trimmed || `${mode === '2p' ? '2P Duel' : '4P Grand'} Table`,
      mode,
      isPrivate,
      turnTimeoutSec,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create Room"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="max-w-md w-full bg-[#121829] border border-[#D4AF37]/35 rounded-2xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-semibold text-[#F7F3E8]">Create Table</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-[#9CA7C0] hover:text-[#F7F3E8]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="room-name-input" className="block text-xs font-medium text-[#C7D0E2] mb-1.5">
              Table Name
            </label>
            <input
              id="room-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={36}
              placeholder="e.g. Evening Velvet Salon"
              className="w-full bg-[#0A0F1E] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-[#F7F3E8] placeholder:text-[#6B7694] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-[#C7D0E2] mb-2">Player Mode</span>
            <div className="grid grid-cols-2 gap-2.5">
              {(['2p', '4p'] as GameMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-3 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                    mode === m
                      ? 'bg-[#D4AF37]/15 border-[#D4AF37] text-[#F7F3E8]'
                      : 'bg-[#0A0F1E] border-white/10 text-[#9CA7C0] hover:border-white/25'
                  }`}
                >
                  {m === '2p' ? '2-Player Duel' : '4-Player Classic'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-[#C7D0E2] mb-2">Visibility</span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setIsPrivate(true)}
                className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                  isPrivate
                    ? 'bg-[#D4AF37]/15 border-[#D4AF37] text-[#F7F3E8]'
                    : 'bg-[#0A0F1E] border-white/10 text-[#9CA7C0]'
                }`}
              >
                <Lock className="w-4 h-4" />
                <span>Private Code</span>
              </button>
              <button
                type="button"
                onClick={() => setIsPrivate(false)}
                className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                  !isPrivate
                    ? 'bg-[#D4AF37]/15 border-[#D4AF37] text-[#F7F3E8]'
                    : 'bg-[#0A0F1E] border-white/10 text-[#9CA7C0]'
                }`}
              >
                <Globe className="w-4 h-4" />
                <span>Public Lobby</span>
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="turn-timer-select" className="block text-xs font-medium text-[#C7D0E2] mb-1.5">
              Turn Time Limit
            </label>
            <select
              id="turn-timer-select"
              value={turnTimeoutSec}
              onChange={(e) => setTurnTimeoutSec(Number(e.target.value))}
              className="w-full bg-[#0A0F1E] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-[#F7F3E8] focus:outline-none focus:border-[#D4AF37]"
            >
              <option value={15}>15 seconds (Blitz)</option>
              <option value={30}>30 seconds (Standard)</option>
              <option value={45}>45 seconds (Relaxed)</option>
              <option value={60}>60 seconds (Extended)</option>
            </select>
          </div>

          {err && <p className="text-xs text-[#FCA5A5]">{err}</p>}

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 rounded-xl border border-white/15 text-sm text-[#D1D7E6] hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#D4AF37] text-[#0A0F1E] text-sm font-semibold hover:bg-[#E2C052]"
            >
              Create Room
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface JoinRoomModalProps {
  onClose: () => void;
  onJoin: (roomCode: string) => void;
}

export const JoinRoomModal: React.FC<JoinRoomModalProps> = ({ onClose, onJoin }) => {
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = code.trim().toUpperCase();
    if (clean.length < 4 || !/^[A-Z0-9]+$/.test(clean)) {
      setErr('Enter a valid 6-character room code (letters and numbers).');
      return;
    }
    onJoin(clean);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Join Room"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="max-w-sm w-full bg-[#121829] border border-[#D4AF37]/35 rounded-2xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-semibold text-[#F7F3E8]">Join by Code</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-[#9CA7C0] hover:text-[#F7F3E8]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="join-code-input" className="block text-xs font-medium text-[#C7D0E2] mb-1.5">
              Room Code
            </label>
            <input
              id="join-code-input"
              type="text"
              value={code}
              onChange={(e) => {
                setErr(null);
                setCode(e.target.value.toUpperCase());
              }}
              maxLength={10}
              placeholder="e.g. A7K9P2"
              className="w-full bg-[#0A0F1E] border border-white/15 rounded-xl px-4 py-3 text-center text-lg font-mono-tabular tracking-[0.22em] text-[#F7F3E8] placeholder:text-[#6B7694] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          {err && <p role="alert" className="text-xs text-[#FCA5A5]">{err}</p>}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 rounded-xl border border-white/15 text-sm text-[#D1D7E6] hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#D4AF37] text-[#0A0F1E] text-sm font-semibold hover:bg-[#E2C052]"
            >
              Join Table
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface MatchmakingModalProps {
  mode: GameMode;
  queueCount: number;
  onCancel: () => void;
  onPlayBotsInstead: () => void;
}

export const MatchmakingModal: React.FC<MatchmakingModalProps> = ({
  mode,
  queueCount,
  onCancel,
  onPlayBotsInstead,
}) => {
  const needed = mode === '2p' ? 2 : 4;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Public Matchmaking"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="max-w-sm w-full bg-[#121829] border border-[#D4AF37]/40 rounded-2xl p-6 text-center space-y-5 shadow-2xl">
        <div className="w-14 h-14 mx-auto rounded-full bg-[#18223D] border border-[#D4AF37]/40 flex items-center justify-center">
          <Loader2 className="w-7 h-7 text-[#D4AF37] animate-spin" />
        </div>
        <div>
          <div className="text-xs uppercase tracking-[0.14em] text-[#D4AF37]">
            Public Matchmaking · {mode.toUpperCase()}
          </div>
          <h2 className="text-2xl font-semibold text-[#F7F3E8] mt-1">Searching for Opponents</h2>
          <p className="text-sm text-[#9CA7C0] mt-2">
            Players in queue: <span className="font-mono-tabular text-[#F7F3E8]">{queueCount}/{needed}</span>.
            Matching automatically once {needed} players connect.
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onPlayBotsInstead}
            className="w-full px-4 py-2.5 rounded-xl bg-[#D4AF37] text-[#0A0F1E] text-sm font-semibold hover:bg-[#E2C052]"
          >
            Play Practice vs Smart AI Now
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full px-4 py-2.5 rounded-xl border border-white/15 text-sm text-[#D1D7E6] hover:bg-white/5"
          >
            Cancel Search
          </button>
        </div>
      </div>
    </div>
  );
};
