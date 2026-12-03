/**
 * Cloud Firestore Persistence & Firebase Auth Service
 * Stores Roads & Boats match states, solo bookmarks, and private planning notes
 * using native Firestore Maps and Lists so code updates never wipe running games.
 */

import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { GameBookmark, GameState, MapNote, MapNoteColor } from '../game/types';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = firebaseConfig.firestoreDatabaseId
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);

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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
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
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function subscribeToFirebaseAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

export function getCurrentFirebaseUser(): User | null {
  return auth.currentUser;
}

export async function signInWithGoogleAccount(): Promise<User | null> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutGoogleAccount(): Promise<void> {
  await signOut(auth);
}

/**
 * Recursively strips `undefined` properties so Firestore native Maps never reject optional fields.
 */
function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter(item => item !== undefined)
      .map(item => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([k, v]) => {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    });
    return out as T;
  }
  return value;
}

function normalizeMatchId(id: string): string {
  return (id || '').trim().toUpperCase();
}

function buildNativeGameSnapshot(game: GameState): Record<string, unknown> {
  const sanitized: GameState = {
    ...game,
    id: normalizeMatchId(game.id),
    history: [],
    redoStack: [],
    bookmarks: [],
  };
  return stripUndefinedDeep(sanitized) as unknown as Record<string, unknown>;
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.floor(Number.isFinite(val) ? val : min);
  return Math.max(min, Math.min(max, n));
}

function normalizeStatus(status?: string): 'waiting' | 'playing' | 'finished' {
  if (status === 'waiting' || status === 'playing' || status === 'finished') return status;
  return 'playing';
}

function normalizePhase(
  phase?: string
): 'PRODUCTION' | 'MOVEMENT' | 'BUILDING' | 'WONDER' | 'COMPLETED' {
  if (
    phase === 'PRODUCTION' ||
    phase === 'MOVEMENT' ||
    phase === 'BUILDING' ||
    phase === 'WONDER' ||
    phase === 'COMPLETED'
  ) {
    return phase;
  }
  return 'MOVEMENT';
}

export interface HydratedMatchBundle {
  game: GameState;
  bookmarks: GameBookmark[];
}

const matchSyncQueues = new Map<string, Promise<void>>();

export function syncMatchToFirestore(
  game: GameState,
  uid: string,
  bookmarksOverride?: GameBookmark[]
): Promise<void> {
  if (!uid || !game?.id) return Promise.resolve();
  const matchId = normalizeMatchId(game.id);
  const prev = matchSyncQueues.get(matchId) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(() => executeSyncMatchToFirestore(game, uid, bookmarksOverride));
  matchSyncQueues.set(matchId, next);
  return next;
}

async function executeSyncMatchToFirestore(
  game: GameState,
  uid: string,
  bookmarksOverride?: GameBookmark[]
): Promise<void> {
  if (!uid || !game?.id) return;
  const matchId = normalizeMatchId(game.id);
  const matchPath = `matches/${matchId}`;
  const matchRef = doc(db, 'matches', matchId);

  const isSolo = Boolean(game.isSolitaire || game.mapName?.startsWith('scenario_'));
  const visibleCount = isSolo ? 1 : Math.max(1, game.players?.length || 1);
  const bookmarkCount = clampInt(
    bookmarksOverride?.length ?? game.bookmarks?.length ?? 0,
    0,
    50
  );
  const snapshotMap = buildNativeGameSnapshot(game);
  const normalizedName = (game.name || 'Roads & Boats Match').trim().slice(0, 80) || 'Roads & Boats Match';
  const normalizedMapName = (game.mapName || 'river_valley').trim().slice(0, 80) || 'river_valley';
  const status = normalizeStatus(game.status);
  const round = clampInt(game.round || 1, 1, 999);
  const phase = normalizePhase(game.phase);
  const playerCount = clampInt(visibleCount, 1, 4);

  let existingSnap;
  try {
    existingSnap = await getDoc(matchRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, matchPath);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(matchRef, {
        id: matchId,
        name: normalizedName,
        mapName: normalizedMapName,
        status,
        round,
        phase,
        isSolitaire: isSolo,
        playerCount,
        bookmarkCount,
        creatorUid: uid,
        participantUids: [uid],
        gameSnapshot: snapshotMap,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, matchPath);
    }
  } else {
    const existingData = existingSnap.data();
    const existingParticipants = Array.isArray(existingData.participantUids)
      ? (existingData.participantUids as string[])
      : [];

    // Terminal state lock: if finished doc is being reset to active by its creator, recreate doc
    if (existingData.status === 'finished') {
      if (status !== 'finished' && existingData.creatorUid === uid) {
        try {
          await deleteDoc(matchRef);
          await setDoc(matchRef, {
            id: matchId,
            name: normalizedName,
            mapName: normalizedMapName,
            status,
            round,
            phase,
            isSolitaire: isSolo,
            playerCount,
            bookmarkCount,
            creatorUid: uid,
            participantUids: [uid],
            gameSnapshot: snapshotMap,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, matchPath);
        }
      }
      return;
    }

    if (existingParticipants.includes(uid)) {
      try {
        await updateDoc(matchRef, {
          name: normalizedName,
          status,
          round,
          phase,
          playerCount,
          bookmarkCount,
          gameSnapshot: snapshotMap,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, matchPath);
      }
    } else if (!existingData.isSolitaire && existingParticipants.length < 8) {
      try {
        await updateDoc(matchRef, {
          participantUids: [...existingParticipants, uid],
          gameSnapshot: snapshotMap,
          playerCount,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, matchPath);
      }
    }
  }

  const bookmarksToSync = (bookmarksOverride || game.bookmarks || []).filter(
    bm => bm && bm.id && bm.snapshot && bm.snapshot.length > 2
  );
  for (const bm of bookmarksToSync) {
    await syncSingleBookmarkToFirestore(matchId, uid, bm);
  }
}

export async function syncSingleBookmarkToFirestore(
  matchIdRaw: string,
  uid: string,
  bookmark: GameBookmark
): Promise<void> {
  if (!uid || !matchIdRaw || !bookmark?.id || !bookmark.snapshot) return;
  const matchId = normalizeMatchId(matchIdRaw);
  const bmId = bookmark.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const bmPath = `matches/${matchId}/bookmarks/${bmId}`;
  const bmRef = doc(db, 'matches', matchId, 'bookmarks', bmId);

  let parsedState: Record<string, unknown> | null = null;
  try {
    parsedState = stripUndefinedDeep(JSON.parse(bookmark.snapshot)) as Record<string, unknown>;
  } catch {
    return;
  }
  if (!parsedState || typeof parsedState !== 'object') return;

  let existingSnap;
  try {
    existingSnap = await getDoc(bmRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, bmPath);
  }

  const cleanName = (bookmark.name || 'Saved Bookmark').trim().slice(0, 80) || 'Saved Bookmark';
  const cleanNote = bookmark.note ? bookmark.note.trim().slice(0, 120) : undefined;

  if (!existingSnap.exists()) {
    const payload: Record<string, unknown> = {
      id: bmId,
      matchId,
      ownerUid: uid,
      name: cleanName,
      round: clampInt(bookmark.round || 1, 1, 999),
      maxRounds: clampInt(bookmark.maxRounds || 20, 1, 999),
      phase: normalizePhase(bookmark.phase),
      score: Math.max(0, Number(bookmark.score || 0)),
      transporterCount: clampInt(bookmark.transporterCount || 0, 0, 200),
      buildingCount: clampInt(bookmark.buildingCount || 0, 0, 200),
      stateData: parsedState,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanNote) {
      payload.note = cleanNote;
    }
    try {
      await setDoc(bmRef, payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, bmPath);
    }
  } else {
    const patch: Record<string, unknown> = {
      name: cleanName,
      updatedAt: serverTimestamp(),
    };
    if (cleanNote !== undefined) {
      patch.note = cleanNote;
    }
    try {
      await updateDoc(bmRef, patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, bmPath);
    }
  }
}

export async function deleteBookmarkFromFirestore(
  matchIdRaw: string,
  bookmarkId: string
): Promise<void> {
  const matchId = normalizeMatchId(matchIdRaw);
  const bmId = bookmarkId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const bmPath = `matches/${matchId}/bookmarks/${bmId}`;
  try {
    await deleteDoc(doc(db, 'matches', matchId, 'bookmarks', bmId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, bmPath);
  }
}

async function loadBookmarksForMatch(matchId: string, uid: string): Promise<GameBookmark[]> {
  const colPath = `matches/${matchId}/bookmarks`;
  try {
    const q = query(
      collection(db, 'matches', matchId, 'bookmarks'),
      where('ownerUid', '==', uid)
    );
    const snap = await getDocs(q);
    const list: GameBookmark[] = [];
    snap.forEach(docSnap => {
      const d = docSnap.data();
      if (d?.stateData && typeof d.stateData === 'object') {
        const createdMillis =
          typeof d.createdAt?.toMillis === 'function' ? d.createdAt.toMillis() : Date.now();
        list.push({
          id: String(d.id || docSnap.id),
          name: String(d.name || 'Saved Bookmark'),
          note: typeof d.note === 'string' && d.note.length > 0 ? d.note : undefined,
          round: Number(d.round || 1),
          maxRounds: Number(d.maxRounds || 20),
          phase: normalizePhase(d.phase),
          score: Number(d.score || 0),
          transporterCount: Number(d.transporterCount || 0),
          buildingCount: Number(d.buildingCount || 0),
          createdAt: createdMillis,
          snapshot: JSON.stringify(d.stateData),
        });
      }
    });
    list.sort((a, b) => a.createdAt - b.createdAt);
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

function hydrateGameFromDocData(
  data: Record<string, any>,
  bookmarks: GameBookmark[]
): GameState | null {
  const rawState = data?.gameSnapshot as GameState | undefined;
  if (!rawState || typeof rawState !== 'object' || !rawState.hexes || !rawState.players) {
    return null;
  }
  const serverUpdatedMillis =
    typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : Date.now();
  const rawUpdatedAt = Number(rawState.updatedAt || 0);
  return {
    ...rawState,
    id: normalizeMatchId(rawState.id || data.id),
    name: String(data.name || rawState.name || 'Roads & Boats Match'),
    status: normalizeStatus(data.status || rawState.status),
    round: Number(data.round || rawState.round || 1),
    phase: normalizePhase(data.phase || rawState.phase),
    history: [],
    redoStack: [],
    bookmarks,
    updatedAt: rawUpdatedAt > 0 ? rawUpdatedAt : serverUpdatedMillis,
  };
}

export async function loadUserMatchesFromFirestore(uid: string): Promise<HydratedMatchBundle[]> {
  if (!uid) return [];
  const path = 'matches';
  let snap;
  try {
    const q = query(collection(db, 'matches'), where('participantUids', 'array-contains', uid));
    snap = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }

  const bundles: HydratedMatchBundle[] = [];
  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const matchId = normalizeMatchId(String(data.id || docSnap.id));
    let bookmarks: GameBookmark[] = [];
    if (data.isSolitaire && (Number(data.bookmarkCount || 0) > 0 || data.isSolitaire)) {
      try {
        bookmarks = await loadBookmarksForMatch(matchId, uid);
      } catch {
        bookmarks = [];
      }
    }
    const hydrated = hydrateGameFromDocData(data, bookmarks);
    if (hydrated) {
      bundles.push({ game: hydrated, bookmarks });
    }
  }
  bundles.sort((a, b) => (b.game.updatedAt || 0) - (a.game.updatedAt || 0));
  return bundles;
}

export async function fetchMatchFromFirestore(
  matchIdRaw: string,
  uid: string
): Promise<HydratedMatchBundle | null> {
  if (!uid || !matchIdRaw) return null;
  const matchId = normalizeMatchId(matchIdRaw);
  const path = `matches/${matchId}`;
  let docSnap;
  try {
    docSnap = await getDoc(doc(db, 'matches', matchId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (!docSnap.exists()) return null;
  const data = docSnap.data();
  const isParticipant =
    Array.isArray(data.participantUids) && data.participantUids.includes(uid);
  const bookmarks =
    data.isSolitaire && isParticipant ? await loadBookmarksForMatch(matchId, uid) : [];
  const game = hydrateGameFromDocData(data, bookmarks);
  return game ? { game, bookmarks } : null;
}

export async function deleteMatchFromFirestore(matchIdRaw: string, uid?: string): Promise<void> {
  const matchId = normalizeMatchId(matchIdRaw);
  if (!matchId) return;
  const path = `matches/${matchId}`;
  const matchRef = doc(db, 'matches', matchId);

  try {
    const snap = await getDoc(matchRef);
    if (!snap.exists()) return;
    if (uid && snap.data()?.creatorUid !== uid) {
      // Only match creator may delete the cloud match document
      return;
    }
    if (uid) {
      const bmCol = query(
        collection(db, 'matches', matchId, 'bookmarks'),
        where('ownerUid', '==', uid)
      );
      const bmSnap = await getDocs(bmCol);
      for (const b of bmSnap.docs) {
        await deleteDoc(b.ref);
      }
    }
    await deleteDoc(matchRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncPrivateNoteToFirestore(
  uid: string,
  matchIdRaw: string,
  note: MapNote
): Promise<void> {
  if (!uid || !matchIdRaw || !note?.id) return;
  const matchId = normalizeMatchId(matchIdRaw);
  const noteId = note.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const path = `users/${uid}/gameNotes/${noteId}`;
  const noteRef = doc(db, 'users', uid, 'gameNotes', noteId);

  let existingSnap;
  try {
    existingSnap = await getDoc(noteRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const cleanText = (note.text || '').trim().slice(0, 240);
  if (!cleanText) return;
  const color: MapNoteColor =
    note.color === 'sky' || note.color === 'emerald' || note.color === 'rose'
      ? note.color
      : 'amber';

  if (!existingSnap.exists()) {
    try {
      await setDoc(noteRef, {
        id: noteId,
        ownerUid: uid,
        matchId,
        x: Math.round(note.x * 10) / 10,
        y: Math.round(note.y * 10) / 10,
        text: cleanText,
        color,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(noteRef, {
        x: Math.round(note.x * 10) / 10,
        y: Math.round(note.y * 10) / 10,
        text: cleanText,
        color,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function syncPrivateNotesToFirestore(
  uid: string,
  matchIdRaw: string,
  notes: MapNote[]
): Promise<void> {
  if (!uid || !matchIdRaw) return;
  for (const note of notes) {
    await syncPrivateNoteToFirestore(uid, matchIdRaw, note);
  }
}

export async function loadPrivateNotesFromFirestore(
  uid: string,
  matchIdRaw: string
): Promise<MapNote[]> {
  if (!uid || !matchIdRaw) return [];
  const matchId = normalizeMatchId(matchIdRaw);
  const path = `users/${uid}/gameNotes`;
  try {
    const q = query(
      collection(db, 'users', uid, 'gameNotes'),
      where('ownerUid', '==', uid)
    );
    const snap = await getDocs(q);
    const notes: MapNote[] = [];
    snap.forEach(docSnap => {
      const d = docSnap.data();
      if (d?.matchId === matchId && d?.text) {
        const createdMillis =
          typeof d.createdAt?.toMillis === 'function' ? d.createdAt.toMillis() : Date.now();
        const updatedMillis =
          typeof d.updatedAt?.toMillis === 'function' ? d.updatedAt.toMillis() : createdMillis;
        notes.push({
          id: String(d.id || docSnap.id),
          x: Number(d.x || 0),
          y: Number(d.y || 0),
          text: String(d.text),
          color:
            d.color === 'sky' || d.color === 'emerald' || d.color === 'rose' ? d.color : 'amber',
          createdAt: createdMillis,
          updatedAt: updatedMillis,
        });
      }
    });
    notes.sort((a, b) => a.createdAt - b.createdAt);
    return notes;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deletePrivateNoteFromFirestore(uid: string, noteIdRaw: string): Promise<void> {
  if (!uid || !noteIdRaw) return;
  const noteId = noteIdRaw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const path = `users/${uid}/gameNotes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'gameNotes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAllPrivateNotesForMatchInFirestore(
  uid: string,
  matchIdRaw: string
): Promise<void> {
  if (!uid || !matchIdRaw) return;
  const matchId = normalizeMatchId(matchIdRaw);
  const path = `users/${uid}/gameNotes`;
  try {
    const q = query(
      collection(db, 'users', uid, 'gameNotes'),
      where('ownerUid', '==', uid)
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      if (d.data()?.matchId === matchId) {
        await deleteDoc(d.ref);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
