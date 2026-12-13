import React, { useState } from 'react';
import { ArrowRight, ShieldCheck, Users } from 'lucide-react';
import { AvatarId } from '../game/types';
import { AVATAR_LABELS, AvatarCrest } from './AvatarCrest';

interface TitleScreenProps {
  authLoading: boolean;
  authError: string | null;
  onGoogleSignIn: () => Promise<void>;
  onGuestRegister: (displayName: string, avatarId: AvatarId) => Promise<void>;
  pendingRoomCode: string | null;
}

const AVATARS: AvatarId[] = ['crown', 'falcon', 'lion', 'griffin', 'lotus', 'compass'];

export const TitleScreen: React.FC<TitleScreenProps> = ({
  authLoading,
  authError,
  onGoogleSignIn,
  onGuestRegister,
  pendingRoomCode,
}) => {
  const [guestName, setGuestName] = useState('');
  const [selectedAvatar, setSelectedAvatar] = useState<AvatarId>('crown');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleGuestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = guestName.trim();
    if (trimmed.length < 2 || trimmed.length > 24) {
      setLocalError('Please enter a display name between 2 and 24 characters.');
      return;
    }
    setLocalError(null);
    setSubmitting(true);
    try {
      await onGuestRegister(trimmed, selectedAvatar);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to register guest pass.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen flex items-center overflow-hidden bg-[#0A0F1E]">
      {/* Luxury Salon Backdrop with Measured Left Scrim */}
      <img
        src="/src/assets/images/ludo_salon_backdrop_1797167237621.jpg"
        alt=""
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-right opacity-55"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, #0A0F1E 0%, rgba(10,15,30,0.92) 48%, rgba(10,15,30,0.52) 100%)',
        }}
      />

      <main className="relative z-10 max-w-6xl w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        {/* Left: Editorial Hero & Primary Onboarding */}
        <div className="lg:col-span-7 space-y-6">
          <div className="flex items-center gap-3">
            <svg width="36" height="36" viewBox="0 0 40 40" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="36" height="36" rx="9" fill="#121829" stroke="#D4AF37" strokeWidth="1.5" />
              <rect x="8" y="8" width="10" height="10" rx="2" fill="#C83E4D" />
              <rect x="22" y="8" width="10" height="10" rx="2" fill="#2E8B57" />
              <rect x="22" y="22" width="10" height="10" rx="2" fill="#D99B26" />
              <rect x="8" y="22" width="10" height="10" rx="2" fill="#2B6CB0" />
              <circle cx="20" cy="20" r="3.5" fill="#F7F3E8" />
            </svg>
            <span className="text-sm uppercase tracking-[0.2em] text-[#D4AF37] font-medium">
              Private Tabletop Salon
            </span>
          </div>

          <h1 className="text-5xl sm:text-6xl font-bold text-[#F7F3E8] leading-[1.05] text-balance max-w-xl">
            LudoVerse
          </h1>
          <p className="text-base sm:text-lg text-[#C7D0E2] leading-relaxed max-w-lg">
            Real-time two-player and four-player Ludo with server-verified dice, private invitation tables, public matchmaking, and live tabletop chat.
          </p>

          {pendingRoomCode && (
            <div className="rounded-xl bg-[#162038] border border-[#D4AF37]/50 px-4 py-3 max-w-md text-sm text-[#F7F3E8]">
              Invitation detected for room{' '}
              <span className="font-mono-tabular font-semibold text-[#D4AF37]">{pendingRoomCode}</span>.
              Sign in or register below to join the table.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-6 pt-2 text-xs text-[#9CA7C0]">
            <span className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
              Server-authoritative rolls & move validation
            </span>
            <span className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#D4AF37]" />
              2P Duels · 4P Tables · Live Chat
            </span>
          </div>
        </div>

        {/* Right: Login & Registration Card */}
        <div className="lg:col-span-5">
          <div className="bg-[#11172A]/95 border border-[#D4AF37]/30 rounded-2xl p-6 sm:p-7 shadow-2xl space-y-6">
            <div>
              <h2 className="text-2xl font-semibold text-[#F7F3E8]">Enter the Salon</h2>
              <p className="text-sm text-[#9CA7C0] mt-1">
                Sign in with Google for cloud rankings and match history, or create an instant table pass.
              </p>
            </div>

            <button
              type="button"
              onClick={onGoogleSignIn}
              disabled={authLoading || submitting}
              className="w-full flex items-center justify-center gap-3 px-5 py-3 rounded-xl bg-[#F7F3E8] text-[#0A0F1E] font-semibold text-sm hover:bg-white transition-colors disabled:opacity-50"
            >
              <span>Continue with Google</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 text-xs text-[#6B7694]">
              <div className="flex-1 h-px bg-white/10" />
              <span>or register a guest pass</span>
              <div className="flex-1 h-px bg-white/10" />
            </div>

            <form onSubmit={handleGuestSubmit} className="space-y-4">
              <div>
                <label htmlFor="guest-name-input" className="block text-xs font-medium text-[#C7D0E2] mb-1.5">
                  Player Name
                </label>
                <input
                  id="guest-name-input"
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  maxLength={24}
                  placeholder="Enter your display name"
                  className="w-full bg-[#0A0F1E] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-[#F7F3E8] placeholder:text-[#6B7694] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-[#C7D0E2] mb-2">
                  Select Crest · {AVATAR_LABELS[selectedAvatar]}
                </span>
                <div className="grid grid-cols-6 gap-2">
                  {AVATARS.map((av) => (
                    <button
                      key={av}
                      type="button"
                      onClick={() => setSelectedAvatar(av)}
                      aria-label={`Select ${AVATAR_LABELS[av]} crest`}
                      aria-pressed={selectedAvatar === av}
                      className={`p-1.5 rounded-xl border flex items-center justify-center transition-all ${
                        selectedAvatar === av
                          ? 'border-[#D4AF37] bg-[#D4AF37]/15 scale-105'
                          : 'border-white/10 bg-[#0A0F1E] hover:border-white/25'
                      }`}
                    >
                      <AvatarCrest avatarId={av} size={32} />
                    </button>
                  ))}
                </div>
              </div>

              {(localError || authError) && (
                <p role="alert" className="text-xs text-[#FCA5A5] bg-[#C83E4D]/15 border border-[#C83E4D]/35 rounded-lg px-3 py-2">
                  {localError || authError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || authLoading}
                data-start="true"
                className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#D4AF37] text-[#0A0F1E] font-semibold text-sm hover:bg-[#E2C052] transition-colors disabled:opacity-50"
              >
                <span>{submitting ? 'Preparing Table...' : 'Enter as Guest'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
};
