import React, { useEffect, useState } from 'react';
import { Award, Check, History, LogOut, Settings, Trophy, User } from 'lucide-react';
import { AvatarId, MatchHistoryItem, PublicPlayerProfile, UserPreferences } from '../game/types';
import { AVATAR_LABELS, AvatarCrest } from './AvatarCrest';

const AVATARS: AvatarId[] = ['crown', 'falcon', 'lion', 'griffin', 'lotus', 'compass'];

interface ProfileViewProps {
  profile: PublicPlayerProfile;
  email: string | null;
  isGuest: boolean;
  onSaveProfile: (displayName: string, avatarId: AvatarId) => Promise<void>;
  onSignOut: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  profile,
  email,
  isGuest,
  onSaveProfile,
  onSignOut,
}) => {
  const [name, setName] = useState(profile.displayName);
  const [avatarId, setAvatarId] = useState<AvatarId>(profile.avatarId);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setName(profile.displayName);
    setAvatarId(profile.avatarId);
  }, [profile.uid, profile.displayName, profile.avatarId]);

  const winRate =
    profile.matchesPlayed > 0 ? Math.round((profile.wins / profile.matchesPlayed) * 100) : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 32) {
      setErr('Display name must be between 2 and 32 characters.');
      return;
    }
    setErr(null);
    setSaving(true);
    try {
      await onSaveProfile(trimmed, avatarId);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="bg-[#121829] border border-white/10 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <AvatarCrest avatarId={avatarId} size={64} />
          <div>
            <h1 className="text-3xl font-semibold text-[#F7F3E8]">{profile.displayName}</h1>
            <div className="text-sm text-[#9CA7C0] mt-0.5">
              {isGuest ? 'Guest Table Pass' : email} · ELO{' '}
              <span className="font-mono-tabular text-[#D4AF37]">{profile.elo}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="flex items-center gap-2 px-4 py-2 rounded-xl border border-white/15 text-sm text-[#FCA5A5] hover:bg-[#C83E4D]/15 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Matches', value: profile.matchesPlayed },
          { label: 'Victories', value: profile.wins },
          { label: 'Win Rate', value: `${winRate}%` },
          { label: 'Captures', value: profile.captures },
        ].map((stat) => (
          <div key={stat.label} className="bg-[#121829] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-[#9CA7C0]">{stat.label}</div>
            <div className="text-2xl font-semibold text-[#F7F3E8] font-mono-tabular mt-1">
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Edit Profile Form */}
      <form onSubmit={handleSubmit} className="bg-[#121829] border border-white/10 rounded-2xl p-6 space-y-5">
        <div className="flex items-center gap-2 text-lg font-semibold text-[#F7F3E8]">
          <User className="w-5 h-5 text-[#D4AF37]" />
          <h2>Customize Identity</h2>
        </div>

        <div>
          <label htmlFor="profile-display-name" className="block text-xs font-medium text-[#C7D0E2] mb-1.5">
            Display Name
          </label>
          <input
            id="profile-display-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={32}
            className="w-full max-w-md bg-[#0A0F1E] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-[#F7F3E8] focus:outline-none focus:border-[#D4AF37]"
          />
        </div>

        <div>
          <span className="block text-xs font-medium text-[#C7D0E2] mb-2">
            Crest Emblem · {AVATAR_LABELS[avatarId]}
          </span>
          <div className="flex flex-wrap gap-2.5">
            {AVATARS.map((av) => (
              <button
                key={av}
                type="button"
                onClick={() => setAvatarId(av)}
                aria-label={`Select ${AVATAR_LABELS[av]}`}
                className={`p-2 rounded-xl border transition-all ${
                  avatarId === av
                    ? 'border-[#D4AF37] bg-[#D4AF37]/15'
                    : 'border-white/10 bg-[#0A0F1E] hover:border-white/25'
                }`}
              >
                <AvatarCrest avatarId={av} size={36} />
              </button>
            ))}
          </div>
        </div>

        {err && <p role="alert" className="text-xs text-[#FCA5A5]">{err}</p>}

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0A0F1E] font-semibold text-sm hover:bg-[#E2C052] disabled:opacity-50"
        >
          {saved ? <Check className="w-4 h-4" /> : null}
          <span>{saving ? 'Saving...' : saved ? 'Saved' : 'Save Changes'}</span>
        </button>
      </form>
    </div>
  );
};

interface LeaderboardViewProps {
  leaders: PublicPlayerProfile[];
  loading: boolean;
  myUid: string;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({ leaders, loading, myUid }) => {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-semibold text-[#F7F3E8]">Grand Leaderboard</h1>
          <p className="text-sm text-[#9CA7C0] mt-1">
            Top players ranked by ELO rating, victories, and captures.
          </p>
        </div>
        <Trophy className="w-8 h-8 text-[#D4AF37]" />
      </div>

      <div className="bg-[#121829] border border-white/10 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-[#9CA7C0]">Loading standings...</div>
        ) : leaders.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#9CA7C0]">
            Complete a match to appear on the LudoVerse leaderboard.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-xs text-[#9CA7C0] uppercase tracking-wider">
                  <th className="py-3.5 px-4">Rank</th>
                  <th className="py-3.5 px-4">Player</th>
                  <th className="py-3.5 px-4 text-right">Wins</th>
                  <th className="py-3.5 px-4 text-right">Captures</th>
                  <th className="py-3.5 px-4 text-right">ELO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-sm">
                {leaders.map((row, idx) => (
                  <tr
                    key={row.uid}
                    className={row.uid === myUid ? 'bg-[#D4AF37]/10' : 'hover:bg-white/[0.02]'}
                  >
                    <td className="py-3 px-4 font-mono-tabular text-[#D4AF37] font-semibold">
                      #{idx + 1}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <AvatarCrest avatarId={row.avatarId} size={28} />
                        <span className="font-medium text-[#F7F3E8]">
                          {row.displayName} {row.uid === myUid ? '(You)' : ''}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-[#D1D7E6]">
                      {row.wins}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-[#D1D7E6]">
                      {row.captures}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-[#F7F3E8]">
                      {row.elo}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

interface HistoryViewProps {
  matches: MatchHistoryItem[];
  loading: boolean;
  myUid: string;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ matches, loading, myUid }) => {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-semibold text-[#F7F3E8]">Match History</h1>
          <p className="text-sm text-[#9CA7C0] mt-1">
            Chronicle of your completed LudoVerse tables.
          </p>
        </div>
        <History className="w-8 h-8 text-[#D4AF37]" />
      </div>

      {loading ? (
        <div className="bg-[#121829] border border-white/10 rounded-2xl p-8 text-center text-sm text-[#9CA7C0]">
          Loading match records...
        </div>
      ) : matches.length === 0 ? (
        <div className="bg-[#121829] border border-white/10 rounded-2xl p-8 text-center text-sm text-[#9CA7C0]">
          No completed matches recorded yet. Start a duel or 4-player table to build your history.
        </div>
      ) : (
        <div className="space-y-3">
          {matches.map((m) => {
            const didWin = m.winnerUid === myUid;
            const mySummary = m.playerSummaries.find((p) => p.uid === myUid);
            return (
              <div
                key={m.matchId}
                className="bg-[#121829] border border-white/10 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F7F3E8]">
                    <Award className={`w-4 h-4 ${didWin ? 'text-[#D4AF37]' : 'text-[#9CA7C0]'}`} />
                    <span>
                      {m.winnerUid === 'draw'
                        ? 'Mutual Draw'
                        : didWin
                          ? 'Victory'
                          : `Winner: ${m.winnerName}`}
                    </span>
                    <span className="text-xs font-normal text-[#9CA7C0]">
                      · {m.mode.toUpperCase()} · Room {m.roomCode}
                    </span>
                  </div>
                  <div className="text-xs text-[#9CA7C0]">
                    {m.playerSummaries.map((p) => p.displayName).join(' vs ')}
                  </div>
                </div>

                <div className="text-right text-xs text-[#9CA7C0] font-mono-tabular space-y-0.5">
                  <div className="text-[#F7F3E8]">
                    Rank #{mySummary?.rank ?? '-'} · {mySummary?.captures ?? 0} captures
                  </div>
                  <div>
                    {m.totalTurns} turns · {m.durationSec}s · {new Date(m.createdAt).toLocaleDateString()}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface SettingsViewProps {
  preferences: UserPreferences;
  isGuest: boolean;
  onUpdatePreferences: (next: UserPreferences) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  preferences,
  isGuest,
  onUpdatePreferences,
}) => {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-semibold text-[#F7F3E8]">Settings</h1>
          <p className="text-sm text-[#9CA7C0] mt-1">Audio, board pacing, and account preferences.</p>
        </div>
        <Settings className="w-7 h-7 text-[#D4AF37]" />
      </div>

      <div className="bg-[#121829] border border-white/10 rounded-2xl divide-y divide-white/10">
        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-[#F7F3E8]">Sound Effects</div>
            <div className="text-xs text-[#9CA7C0]">Dice rolls, token steps, captures, and victory fanfare.</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={preferences.soundEnabled}
            onClick={() =>
              onUpdatePreferences({ ...preferences, soundEnabled: !preferences.soundEnabled })
            }
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              preferences.soundEnabled
                ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0A0F1E]'
                : 'bg-[#0A0F1E] border-white/15 text-[#9CA7C0]'
            }`}
          >
            {preferences.soundEnabled ? 'Enabled' : 'Muted'}
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-[#F7F3E8]">Ambient Salon Music</div>
            <div className="text-xs text-[#9CA7C0]">Soft warm acoustic pad while browsing or playing.</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={preferences.musicEnabled}
            onClick={() =>
              onUpdatePreferences({ ...preferences, musicEnabled: !preferences.musicEnabled })
            }
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              preferences.musicEnabled
                ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0A0F1E]'
                : 'bg-[#0A0F1E] border-white/15 text-[#9CA7C0]'
            }`}
          >
            {preferences.musicEnabled ? 'Playing' : 'Off'}
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-[#F7F3E8]">Token Animation Speed</div>
            <div className="text-xs text-[#9CA7C0]">Choose standard luxury glide or snappy rapid movement.</div>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0A0F1E] border border-white/10">
            {(['normal', 'fast'] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => onUpdatePreferences({ ...preferences, animationSpeed: spd })}
                className={`px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                  preferences.animationSpeed === spd
                    ? 'bg-[#D4AF37] text-[#0A0F1E]'
                    : 'text-[#9CA7C0] hover:text-[#F7F3E8]'
                }`}
              >
                {spd}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-[#121829] border border-white/10 rounded-2xl p-5 space-y-2 text-xs text-[#9CA7C0]">
        <div className="text-sm font-medium text-[#F7F3E8]">Firebase & Security Status</div>
        <p>
          {isGuest
            ? 'You are currently playing with an ephemeral Guest Pass. Sign in with Google from the Title screen to persist ELO ratings, leaderboard entries, and match history in Cloud Firestore.'
            : 'Signed in with Google via Firebase Authentication. Your profile and match records are protected by strict owner-scoped Firestore Security Rules.'}
        </p>
      </div>
    </div>
  );
};
