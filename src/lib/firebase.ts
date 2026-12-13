import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  getAuth,
  GoogleAuthProvider,
  signInAnonymously,
  signInWithCustomToken,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { Database, getDatabase } from 'firebase/database';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { Functions, getFunctions } from 'firebase/functions';
import defaultFirebaseConfig from '../../firebase-applet-config.json';
import { AvatarId, MatchHistoryItem, PublicPlayerProfile, UserPreferences } from '../game/types';

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain,
  projectId: env.VITE_FIREBASE_PROJECT_ID || defaultFirebaseConfig.projectId,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || defaultFirebaseConfig.storageBucket,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || defaultFirebaseConfig.messagingSenderId,
  appId: env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId,
  firestoreDatabaseId:
    env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || defaultFirebaseConfig.firestoreDatabaseId,
  databaseURL:
    env.VITE_FIREBASE_DATABASE_URL ||
    (defaultFirebaseConfig as { databaseURL?: string }).databaseURL ||
    '',
  recaptchaSiteKey:
    env.VITE_FIREBASE_RECAPTCHA_SITE_KEY || defaultFirebaseConfig.recaptchaSiteKey || '',
};

export const FUNCTIONS_REGION = env.VITE_FIREBASE_FUNCTIONS_REGION || 'us-central1';
export const hasRealtimeDatabase = Boolean(firebaseConfig.databaseURL);

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const rtdb: Database | null = hasRealtimeDatabase ? getDatabase(app) : null;
export const functions: Functions | null = hasRealtimeDatabase
  ? getFunctions(app, FUNCTIONS_REGION)
  : null;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Optional Firebase App Check when recaptchaSiteKey is configured
if (typeof window !== 'undefined' && firebaseConfig.recaptchaSiteKey) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(firebaseConfig.recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('App Check initialization skipped:', err);
  }
}

// Startup Firestore connection check
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const VALID_AVATARS = new Set<AvatarId>(['crown', 'falcon', 'lion', 'griffin', 'lotus', 'compass']);

function sanitizeDisplayName(name: string): string {
  const clean = name.trim().slice(0, 32);
  return clean.length >= 2 ? clean : 'Player';
}

function sanitizeAvatar(avatarId: AvatarId): AvatarId {
  return VALID_AVATARS.has(avatarId) ? avatarId : 'crown';
}

export async function signInWithGooglePopup(): Promise<User> {
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
}

export async function signInGuestAnonymously(displayName: string): Promise<User> {
  const res = await signInAnonymously(auth);
  await updateProfile(res.user, { displayName: sanitizeDisplayName(displayName) }).catch(() => {});
  return res.user;
}

export async function signInWithFirebaseCustomToken(customToken: string, displayName?: string): Promise<User> {
  const res = await signInWithCustomToken(auth, customToken);
  if (displayName) {
    await updateProfile(res.user, { displayName: sanitizeDisplayName(displayName) }).catch(() => {});
  }
  return res.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export interface LoadedUserProfile {
  account: {
    uid: string;
    email: string;
    displayName: string;
    avatarId: AvatarId;
    preferences: UserPreferences;
  };
  stats: PublicPlayerProfile;
}

export async function ensureUserProfile(user: User): Promise<LoadedUserProfile> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  const pubPath = `publicProfiles/${uid}`;

  try {
    const [userSnap, pubSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'publicProfiles', uid)),
    ]);

    if (userSnap.exists() && pubSnap.exists()) {
      const u = userSnap.data();
      const p = pubSnap.data();
      return {
        account: {
          uid,
          email: String(u.email ?? user.email ?? ''),
          displayName: sanitizeDisplayName(String(u.displayName ?? user.displayName ?? 'Player')),
          avatarId: sanitizeAvatar(u.avatarId),
          preferences: {
            soundEnabled: Boolean(u.soundEnabled ?? true),
            musicEnabled: Boolean(u.musicEnabled ?? false),
            animationSpeed: u.animationSpeed === 'fast' ? 'fast' : 'normal',
          },
        },
        stats: {
          uid,
          displayName: sanitizeDisplayName(String(p.displayName ?? u.displayName ?? 'Player')),
          avatarId: sanitizeAvatar(p.avatarId ?? u.avatarId),
          wins: Number(p.wins ?? 0),
          losses: Number(p.losses ?? 0),
          matchesPlayed: Number(p.matchesPlayed ?? 0),
          captures: Number(p.captures ?? 0),
          elo: Number(p.elo ?? 1200),
        },
      };
    }

    const displayName = sanitizeDisplayName(user.displayName || user.email?.split('@')[0] || 'Player');
    const avatarId: AvatarId = 'crown';
    const email = (user.email || `${uid}@ludoverse.app`).slice(0, 256);

    const batch = writeBatch(db);
    if (!userSnap.exists()) {
      batch.set(doc(db, 'users', uid), {
        uid,
        email,
        displayName,
        avatarId,
        soundEnabled: true,
        musicEnabled: false,
        animationSpeed: 'normal',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (!pubSnap.exists()) {
      batch.set(doc(db, 'publicProfiles', uid), {
        uid,
        displayName,
        avatarId,
        wins: 0,
        losses: 0,
        matchesPlayed: 0,
        captures: 0,
        elo: 1200,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    return {
      account: {
        uid,
        email,
        displayName,
        avatarId,
        preferences: {
          soundEnabled: true,
          musicEnabled: false,
          animationSpeed: 'normal',
        },
      },
      stats: {
        uid,
        displayName,
        avatarId,
        wins: 0,
        losses: 0,
        matchesPlayed: 0,
        captures: 0,
        elo: 1200,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${userPath} / ${pubPath}`);
  }
}

export async function updateUserProfileAndPrefs(
  uid: string,
  updates: {
    displayName: string;
    avatarId: AvatarId;
    preferences: UserPreferences;
  }
): Promise<void> {
  const displayName = sanitizeDisplayName(updates.displayName);
  const avatarId = sanitizeAvatar(updates.avatarId);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      displayName,
      avatarId,
      soundEnabled: Boolean(updates.preferences.soundEnabled),
      musicEnabled: Boolean(updates.preferences.musicEnabled),
      animationSpeed: updates.preferences.animationSpeed === 'fast' ? 'fast' : 'normal',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'publicProfiles', uid), {
      displayName,
      avatarId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function recordMatchResultToFirestore(params: {
  uid: string;
  match: MatchHistoryItem;
  didWin: boolean;
  isDraw: boolean;
  capturesEarned: number;
  currentStats: PublicPlayerProfile;
}): Promise<PublicPlayerProfile> {
  const { uid, match, didWin, isDraw, capturesEarned, currentStats } = params;
  const uidSuffix = uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12);
  const baseMatchId = match.matchId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 50);
  const safeMatchId = `${baseMatchId}_${uidSuffix}`.slice(0, 64);

  const nextWins = Math.round(currentStats.wins + (didWin ? 1 : 0));
  const nextLosses = Math.round(currentStats.losses + (!didWin && !isDraw ? 1 : 0));
  const nextMatches = Math.round(currentStats.matchesPlayed + 1);
  const nextCaptures = Math.round(currentStats.captures + Math.max(0, capturesEarned));
  const eloDelta = didWin ? 24 : isDraw ? 4 : -12;
  const nextElo = Math.round(Math.min(5000, Math.max(100, currentStats.elo + eloDelta)));

  const safeSummaries = match.playerSummaries.slice(0, 4).map((p) => ({
    uid: String(p.uid).slice(0, 128),
    displayName: sanitizeDisplayName(String(p.displayName ?? 'Player')),
    color: p.color,
    captures: Math.max(0, Math.round(Number(p.captures ?? 0))),
    finishedCount: Math.max(0, Math.min(4, Math.round(Number(p.finishedCount ?? 0)))),
    rank: Math.max(1, Math.min(4, Math.round(Number(p.rank ?? 1)))),
  }));

  try {
    const matchRef = doc(db, 'matches', safeMatchId);
    const existingSnap = await getDoc(matchRef);
    if (!existingSnap.exists()) {
      await setDoc(matchRef, {
        matchId: safeMatchId,
        ownerUid: uid,
        roomCode: match.roomCode.replace(/[^A-Z0-9]/g, '').slice(0, 16) || 'MATCH1',
        mode: match.mode,
        winnerUid: match.winnerUid.slice(0, 128),
        winnerName: match.winnerName.slice(0, 32) || 'Winner',
        participantUids: [uid],
        playerSummaries: safeSummaries,
        durationSec: Math.max(0, Math.min(86400, Math.round(match.durationSec))),
        totalTurns: Math.max(0, Math.min(5000, Math.round(match.totalTurns))),
        createdAt: serverTimestamp(),
      });
    }

    await updateDoc(doc(db, 'publicProfiles', uid), {
      wins: nextWins,
      losses: nextLosses,
      matchesPlayed: nextMatches,
      captures: nextCaptures,
      elo: nextElo,
      updatedAt: serverTimestamp(),
    });

    return {
      ...currentStats,
      wins: nextWins,
      losses: nextLosses,
      matchesPlayed: nextMatches,
      captures: nextCaptures,
      elo: nextElo,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `matches/${safeMatchId}`);
  }
}

export async function fetchLeaderboardFromFirestore(): Promise<PublicPlayerProfile[]> {
  if (!auth.currentUser) return [];
  try {
    const q = query(
      collection(db, 'publicProfiles'),
      where('elo', '>=', 100),
      orderBy('elo', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid),
        displayName: String(data.displayName),
        avatarId: sanitizeAvatar(data.avatarId),
        wins: Number(data.wins ?? 0),
        losses: Number(data.losses ?? 0),
        matchesPlayed: Number(data.matchesPlayed ?? 0),
        captures: Number(data.captures ?? 0),
        elo: Number(data.elo ?? 1200),
      };
    });
    return rows.sort((a, b) => b.elo - a.elo);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'publicProfiles');
  }
}

export async function fetchMatchHistoryFromFirestore(uid: string): Promise<MatchHistoryItem[]> {
  if (!auth.currentUser) return [];
  try {
    const q = query(
      collection(db, 'matches'),
      where('participantUids', 'array-contains', uid),
      limit(25)
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => {
      const data = d.data();
      const createdTs = data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now();
      return {
        matchId: String(data.matchId),
        roomCode: String(data.roomCode),
        mode: (data.mode === '2p' ? '2p' : '4p') as '2p' | '4p',
        winnerUid: String(data.winnerUid),
        winnerName: String(data.winnerName),
        participantUids: Array.isArray(data.participantUids) ? data.participantUids : [],
        playerSummaries: Array.isArray(data.playerSummaries) ? data.playerSummaries : [],
        durationSec: Number(data.durationSec ?? 0),
        totalTurns: Number(data.totalTurns ?? 0),
        createdAt: createdTs,
      };
    });
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'matches');
  }
}
