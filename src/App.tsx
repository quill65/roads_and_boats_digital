/**
 * Roads & Boats - Main Application Container & Real-Time Controller
 */

import React, { useState, useEffect, useRef } from 'react';
import type { User } from 'firebase/auth';
import {
  BuildingType,
  GameAction,
  GameState,
  GoodType,
  MapNote,
  MapNoteColor,
  ResearchUpgradeSelection,
} from './game/types';
import {
  BuildFactoryOptions,
  canDeleteMatch,
  compareGameProgress,
  getEligibleResearchSites,
  getProductionCargoCandidates,
  getRoundReminder,
  isGameCompletedState,
  isSoloGameState,
  shouldUpgradeSoloServerState,
  TransporterProductionCandidate,
  willAdvanceFromWonderRunProduction,
} from './game/engine';
import { getEdgeKey, parseHexKey } from './game/hexMath';
import { HexBoard } from './components/HexBoard';
import { GameHUD } from './components/GameHUD';
import { BuildMenuModal } from './components/BuildMenuModal';
import { WonderPyramidModal } from './components/WonderPyramidModal';
import { ProductionCargoPromptModal } from './components/ProductionCargoPromptModal';
import { ProductionResearchModal } from './components/ProductionResearchModal';
import { RoundReminderModal } from './components/RoundReminderModal';
import { GameOverModal } from './components/GameOverModal';
import { AlmanacModal } from './components/AlmanacModal';
import { PlayerAidModal } from './components/PlayerAidModal';
import { TutorialDrawer } from './components/TutorialDrawer';
import { MultiplayerLobby } from './components/MultiplayerLobby';
import { RevertHistoryDrawer } from './components/RevertHistoryDrawer';
import { SoloBookmarksDrawer } from './components/SoloBookmarksDrawer';
import { SolitaireModal } from './components/SolitaireModal';
import { SolitaireScenario } from './game/scenarios';
import { sounds } from './utils/soundEffects';
import {
  clearSavedPlayerId,
  getClientId,
  getSavedPlayerId,
  savePlayerId,
} from './utils/clientIdentity';
import {
  deleteAllPrivateNotesForMatchInFirestore,
  deleteBookmarkFromFirestore,
  deleteMatchFromFirestore,
  deletePrivateNoteFromFirestore,
  fetchMatchFromFirestore,
  getCurrentFirebaseUser,
  loadPrivateNotesFromFirestore,
  loadUserMatchesFromFirestore,
  signInWithGoogleAccount,
  signOutGoogleAccount,
  subscribeToFirebaseAuth,
  syncMatchToFirestore,
  syncPrivateNotesToFirestore,
  syncPrivateNoteToFirestore,
} from './utils/firebaseDb';
import {
  deleteLocalMatchBackup,
  deleteLocalPrivateNotes,
  getLocalMatchBackup,
  loadAllLocalMatchBackups,
  loadLocalPrivateNotes,
  saveLocalMatchBackup,
  saveLocalPrivateNotes,
} from './utils/localMatchVault';

export default function App() {
  // Screen state: 'lobby' | 'game'
  const [screen, setScreen] = useState<'lobby' | 'game'>('lobby');
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [activePlayerId, setActivePlayerId] = useState<string>('');

  // Selection states
  const [selectedTransporterId, setSelectedTransporterId] = useState<string | null>(null);
  const [selectedHexId, setSelectedHexId] = useState<string | null>(null);
  const [buildMode, setBuildMode] = useState<'none' | 'road' | 'factory' | 'wonder'>('none');

  // Modals & Drawers
  const [showBuildModal, setShowBuildModal] = useState(false);
  const [showWonderModal, setShowWonderModal] = useState(false);
  const [showAlmanacModal, setShowAlmanacModal] = useState(false);
  const [showPlayerAidModal, setShowPlayerAidModal] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showSolitaireModal, setShowSolitaireModal] = useState(false);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [showBookmarksDrawer, setShowBookmarksDrawer] = useState(false);
  const [showProductionResearchModal, setShowProductionResearchModal] = useState(false);
  const [showGameOverModal, setShowGameOverModal] = useState(false);
  const [productionCargoPrompt, setProductionCargoPrompt] = useState<TransporterProductionCandidate[] | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [originalMatchId, setOriginalMatchId] = useState<string | null>(null);
  const [isObserving, setIsObserving] = useState(false);

  // Private per-player map planning notes (hidden from other players & observers)
  const [mapNotes, setMapNotes] = useState<MapNote[]>([]);
  const [showMapNotes, setShowMapNotes] = useState(true);
  const [noteMode, setNoteMode] = useState(false);

  // Notification Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [dismissedRoundReminders, setDismissedRoundReminders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('rb_dismissed_round_reminders');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => getCurrentFirebaseUser());
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [lobbyRefreshNonce, setLobbyRefreshNonce] = useState(0);

  const eventSourceRef = useRef<EventSource | null>(null);
  const isObservingRef = useRef(false);
  isObservingRef.current = isObserving;
  const firebaseUserRef = useRef<User | null>(firebaseUser);
  firebaseUserRef.current = firebaseUser;
  const gameStateRef = useRef<GameState | null>(gameState);
  gameStateRef.current = gameState;
  const activePlayerIdRef = useRef<string>(activePlayerId);
  activePlayerIdRef.current = activePlayerId;
  const lastResearchPromptKeyRef = useRef<string | null>(null);
  const lastWonderPromptKeyRef = useRef<string | null>(null);
  const lastGameOverKeyRef = useRef<string | null>(null);
  const previousPhaseRef = useRef<string | null>(null);
  const inFlightMoveTransportersRef = useRef<Set<string>>(new Set());
  const inFlightLockKeysRef = useRef<Set<string>>(new Set());
  const deletedGameIdsRef = useRef<Set<string>>(new Set());
  const cloudSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(prev => (prev === msg ? null : prev));
    }, 3500);
  };

  const fetchBackupGameFromServer = async (
    gameId: string,
    playerId?: string
  ): Promise<GameState | null> => {
    try {
      const params = new URLSearchParams({ clientId: getClientId() });
      if (playerId) params.set('playerId', playerId);
      const res = await fetch(`/api/games/${encodeURIComponent(gameId)}/backup?${params.toString()}`);
      if (!res.ok) return null;
      const data = await res.json();
      return (data?.game as GameState) || null;
    } catch {
      return null;
    }
  };

  const persistMatchEverywhere = async (
    game: GameState,
    playerId?: string,
    options?: { immediateCloud?: boolean; fetchFullBookmarks?: boolean }
  ) => {
    if (!game?.id) return;
    const normalizedId = game.id.toUpperCase();
    if (deletedGameIdsRef.current.has(normalizedId)) return;

    let fullGame = game;
    const needsBackupFetch = Boolean(
      options?.fetchFullBookmarks ||
        (isSoloGameState(game) &&
          (game.bookmarks?.length || 0) > 0 &&
          game.bookmarks?.some(bm => !bm.snapshot))
    );

    if (needsBackupFetch) {
      const exported = await fetchBackupGameFromServer(normalizedId, playerId);
      if (exported) {
        fullGame = exported;
      } else {
        const localPrev = await getLocalMatchBackup(normalizedId);
        if (localPrev?.game?.bookmarks && localPrev.game.bookmarks.length > 0 && fullGame.bookmarks) {
          const prevSnaps = new Map(localPrev.game.bookmarks.map(b => [b.id, b.snapshot]));
          fullGame = {
            ...fullGame,
            bookmarks: fullGame.bookmarks.map(b => ({
              ...b,
              snapshot: b.snapshot || prevSnaps.get(b.id) || '',
            })),
          };
        }
      }
    }

    await saveLocalMatchBackup(fullGame, playerId);

    const user = firebaseUserRef.current;
    if (!user || !user.emailVerified) return;

    const runCloudSync = async () => {
      try {
        if (deletedGameIdsRef.current.has(normalizedId)) return;
        await syncMatchToFirestore(fullGame, user.uid, fullGame.bookmarks);
      } catch (err) {
        console.warn('Cloud match sync deferred:', err);
      }
    };

    if (cloudSyncTimerRef.current) {
      clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }

    if (options?.immediateCloud) {
      await runCloudSync();
    } else {
      cloudSyncTimerRef.current = setTimeout(() => {
        void runCloudSync();
      }, 650);
    }
  };

  const tryRestoreSingleGameToServer = async (
    gameIdRaw: string,
    fallbackGame?: GameState | null
  ): Promise<boolean> => {
    const cleanId = (gameIdRaw || '').trim().toUpperCase();
    if (!cleanId) return false;

    const candidates: Array<{ game: GameState; playerId?: string }> = [];
    const localBackup = await getLocalMatchBackup(cleanId);
    if (localBackup?.game) {
      candidates.push({ game: localBackup.game, playerId: localBackup.playerId });
    }
    const user = firebaseUserRef.current;
    if (user?.emailVerified) {
      try {
        const cloudBundle = await fetchMatchFromFirestore(cleanId, user.uid);
        if (cloudBundle?.game) {
          candidates.push({ game: cloudBundle.game });
        }
      } catch {
        // Ignore if not found or offline
      }
    }
    if (fallbackGame && fallbackGame.id.toUpperCase() === cleanId) {
      candidates.push({ game: fallbackGame, playerId: activePlayerIdRef.current || undefined });
    }

    if (candidates.length === 0) return false;
    candidates.sort((a, b) => {
      const progressDiff = compareGameProgress(b.game, a.game);
      if (progressDiff !== 0) return progressDiff;
      return (b.game.updatedAt || 0) - (a.game.updatedAt || 0);
    });
    const best = candidates[0];

    try {
      const res = await fetch('/api/games/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: best.game, clientId: getClientId() }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      if (best.playerId) {
        savePlayerId(cleanId, best.playerId);
      }
      return Boolean(data.game);
    } catch {
      return false;
    }
  };

  const rehydrateAllPersistedGames = async (user: User | null) => {
    setIsCloudSyncing(true);
    try {
      const serverIds = new Map<
        string,
        {
          updatedAt: number;
          isSolitaire?: boolean;
          round: number;
          phase: GameState['phase'];
          status: GameState['status'];
        }
      >();
      try {
        const listRes = await fetch('/api/games');
        if (listRes.ok) {
          const listData = await listRes.json();
          for (const item of listData.games || []) {
            serverIds.set(String(item.id).toUpperCase(), {
              updatedAt: Number(item.updatedAt || 0),
              isSolitaire: Boolean(item.isSolitaire),
              round: Number(item.round || 1),
              phase: (item.phase || 'PRODUCTION') as GameState['phase'],
              status: (item.status || 'playing') as GameState['status'],
            });
          }
        }
      } catch {
        // Server list unavailable
      }

      const localBackups = await loadAllLocalMatchBackups();
      const cloudBundles =
        user?.emailVerified ? await loadUserMatchesFromFirestore(user.uid).catch(() => []) : [];

      const merged = new Map<
        string,
        { game: GameState; playerId?: string; fromCloud: boolean; fromLocal: boolean }
      >();

      for (const local of localBackups) {
        const id = local.game.id.toUpperCase();
        if (deletedGameIdsRef.current.has(id)) continue;
        merged.set(id, {
          game: local.game,
          playerId: local.playerId,
          fromCloud: false,
          fromLocal: true,
        });
      }

      for (const bundle of cloudBundles) {
        const id = bundle.game.id.toUpperCase();
        if (deletedGameIdsRef.current.has(id)) continue;
        const prev = merged.get(id);
        const cloudProgressVsPrev = prev ? compareGameProgress(bundle.game, prev.game) : 1;
        const shouldPreferCloud =
          !prev ||
          (!isGameCompletedState(prev.game) && isGameCompletedState(bundle.game)) ||
          (cloudProgressVsPrev >= 0 &&
            (bundle.game.updatedAt || 0) >= (prev.game.updatedAt || 0));
        if (shouldPreferCloud) {
          merged.set(id, {
            game: bundle.game,
            playerId: prev?.playerId,
            fromCloud: true,
            fromLocal: Boolean(prev?.fromLocal),
          });
        } else {
          merged.set(id, {
            ...prev,
            fromCloud: true,
          });
        }
      }

      let restoredAny = false;
      const clientId = getClientId();
      for (const [id, entry] of merged.entries()) {
        if (entry.playerId) {
          savePlayerId(id, entry.playerId);
        } else if (isSoloGameState(entry.game) && entry.game.players[0]?.id) {
          savePlayerId(id, entry.game.players[0].id);
        }

        const serverEntry = serverIds.get(id);
        const shouldRestoreToServer =
          !serverEntry ||
          shouldUpgradeSoloServerState(
            entry.game,
            {
              ...entry.game,
              round: serverEntry.round,
              phase: serverEntry.phase,
              status: serverEntry.status,
              updatedAt: serverEntry.updatedAt,
            },
            clientId
          );

        if (shouldRestoreToServer) {
          try {
            const restoreRes = await fetch('/api/games/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ game: entry.game, clientId }),
            });
            if (restoreRes.ok) {
              const restoreData = await restoreRes.json();
              if (restoreData.restored) {
                restoredAny = true;
              }
            }
          } catch {
            // Continue restoring remaining matches
          }
        }

        // Sync local-only backups to Firestore once signed in, and cache cloud backups locally
        if (!entry.fromLocal) {
          await saveLocalMatchBackup(entry.game, entry.playerId);
        }
        if (user?.emailVerified && !entry.fromCloud) {
          syncMatchToFirestore(entry.game, user.uid, entry.game.bookmarks).catch(() => {});
        }
      }

      if (restoredAny) {
        setLobbyRefreshNonce(n => n + 1);
      }
    } finally {
      setIsCloudSyncing(false);
    }
  };

  const didAutoResumeSessionRef = useRef(false);

  // Remember the active match in sessionStorage so an accidental iframe reload returns to it
  useEffect(() => {
    try {
      if (screen === 'game' && activeGameId) {
        const storedName =
          gameState?.players.find(p => p.id === activePlayerId)?.name ||
          localStorage.getItem('rb_player_name') ||
          'Sovereign Player';
        sessionStorage.setItem(
          'rb_active_match_session',
          JSON.stringify({
            gameId: activeGameId,
            playerName: storedName,
            isObserving,
          })
        );
      } else if (didAutoResumeSessionRef.current && screen === 'lobby') {
        sessionStorage.removeItem('rb_active_match_session');
      }
    } catch {
      // ignore storage restrictions
    }
  }, [screen, activeGameId, activePlayerId, isObserving, gameState?.players]);

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      await rehydrateAllPersistedGames(getCurrentFirebaseUser());
      if (cancelled) return;
      try {
        const raw = sessionStorage.getItem('rb_active_match_session');
        if (raw && !gameStateRef.current) {
          const parsed = JSON.parse(raw) as {
            gameId?: string;
            playerName?: string;
            isObserving?: boolean;
          };
          if (parsed?.gameId) {
            if (parsed.isObserving) {
              await handleObserveGame(parsed.gameId);
            } else {
              await handleJoinGame(parsed.gameId, parsed.playerName || 'Sovereign Player');
            }
          }
        }
      } catch {
        // ignore invalid stored session
      } finally {
        didAutoResumeSessionRef.current = true;
      }
    };
    void init();

    const unsubscribe = subscribeToFirebaseAuth(user => {
      setFirebaseUser(user);
      if (user) {
        void rehydrateAllPersistedGames(user);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const handleCloudSignIn = async () => {
    try {
      setIsCloudSyncing(true);
      const user = await signInWithGoogleAccount();
      if (user) {
        setFirebaseUser(user);
        await rehydrateAllPersistedGames(user);
        if (gameStateRef.current) {
          await persistMatchEverywhere(gameStateRef.current, activePlayerIdRef.current || undefined, {
            immediateCloud: true,
            fetchFullBookmarks: true,
          });
        }
        showToast(`Cloud Save active for ${user.email || user.displayName || 'Google account'}`);
      }
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        showToast(err?.message || 'Google sign-in failed');
      }
    } finally {
      setIsCloudSyncing(false);
    }
  };

  const handleCloudSignOut = async () => {
    try {
      await signOutGoogleAccount();
      setFirebaseUser(null);
      showToast('Signed out of Cloud Save (local browser backup remains active)');
    } catch {
      showToast('Failed to sign out');
    }
  };

  // Connect to SSE real-time stream when activeGameId is set
  useEffect(() => {
    if (!activeGameId) return;

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const sse = new EventSource(`/api/games/${activeGameId}/stream`);
    eventSourceRef.current = sse;

    sse.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload?.deleted) {
          clearSavedPlayerId(payload.gameId || activeGameId);
          sse.close();
          setActiveGameId(null);
          setGameState(null);
          setActivePlayerId('');
          setIsObserving(false);
          setSelectedTransporterId(null);
          setSelectedHexId(null);
          setScreen('lobby');
          showToast(payload.reason || 'Match was removed.');
          return;
        }
        const freshState = payload as GameState;
        setGameState(prev =>
          prev && prev.id === freshState.id && freshState.updatedAt < prev.updatedAt
            ? prev
            : freshState
        );
        if (!isObservingRef.current && freshState.isSolitaire && freshState.players[0]?.id) {
          setActivePlayerId(freshState.players[0].id);
        }
      } catch (err) {
        console.error('SSE parse error:', err);
      }
    };

    sse.onerror = () => {
      // Stream reconnection handled automatically by browser EventSource
    };

    return () => {
      sse.close();
    };
  }, [activeGameId]);

  // Fetch & rehydrate private per-player map notes whenever entering a game as a seated player
  useEffect(() => {
    if (!activeGameId || !activePlayerId || isObserving) {
      setMapNotes([]);
      setNoteMode(false);
      return;
    }

    let cancelled = false;
    const ownerKey = `${activePlayerId}:${getClientId()}`;
    const fetchAndRehydrateNotes = async () => {
      try {
        const params = new URLSearchParams({
          playerId: activePlayerId,
          clientId: getClientId(),
        });
        const res = await fetch(
          `/api/games/${encodeURIComponent(activeGameId)}/notes?${params.toString()}`
        );
        const serverNotes: MapNote[] = res.ok
          ? ((await res.json())?.notes as MapNote[]) || []
          : [];

        const localNotes = await loadLocalPrivateNotes(activeGameId, ownerKey);
        const user = firebaseUserRef.current;
        const cloudNotes = user?.emailVerified
          ? await loadPrivateNotesFromFirestore(user.uid, activeGameId).catch(() => [])
          : [];

        const mergedMap = new Map<string, MapNote>();
        for (const n of [...localNotes, ...cloudNotes, ...serverNotes]) {
          if (!n?.id) continue;
          const prev = mergedMap.get(n.id);
          if (!prev || (n.updatedAt || 0) >= (prev.updatedAt || 0)) {
            mergedMap.set(n.id, n);
          }
        }
        let finalNotes = Array.from(mergedMap.values()).sort(
          (a, b) => (a.createdAt || 0) - (b.createdAt || 0)
        );

        // If local/cloud had notes missing on server (e.g. after code update), restore them to server
        if (finalNotes.length > serverNotes.length && res.ok) {
          const restoreRes = await fetch(
            `/api/games/${encodeURIComponent(activeGameId)}/notes/restore`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                playerId: activePlayerId,
                clientId: getClientId(),
                notes: finalNotes,
              }),
            }
          );
          if (restoreRes.ok) {
            const restoreData = await restoreRes.json();
            if (Array.isArray(restoreData.notes)) {
              finalNotes = restoreData.notes;
            }
          }
        }

        if (!cancelled) {
          setMapNotes(finalNotes);
        }
        if (finalNotes.length > 0) {
          await saveLocalPrivateNotes(activeGameId, ownerKey, finalNotes);
          if (user?.emailVerified && cloudNotes.length < finalNotes.length) {
            syncPrivateNotesToFirestore(user.uid, activeGameId, finalNotes).catch(() => {});
          }
        }
      } catch (err) {
        console.error('Failed to load private map notes:', err);
      }
    };

    void fetchAndRehydrateNotes();
    return () => {
      cancelled = true;
    };
  }, [activeGameId, activePlayerId, isObserving]);

  // Execute an action against the backend API
  const sendGameAction = async (action: GameAction) => {
    if (!activeGameId) return false;
    if (isObservingRef.current) {
      showToast('Observer mode is read-only. Join or resume a match to play.');
      return false;
    }

    // Dedupe rapid double-taps on movements or single-step phase/revert actions
    if (action.type === 'MOVE_TRANSPORTER') {
      if (inFlightMoveTransportersRef.current.has(action.transporterId)) {
        return false;
      }
      inFlightMoveTransportersRef.current.add(action.transporterId);
    }

    const lockKey =
      action.type === 'ADVANCE_PHASE' ||
      action.type === 'BUILD_ROAD' ||
      action.type === 'UNDO_MOVE' ||
      action.type === 'REDO_MOVE' ||
      action.type === 'REVERT_TO_HISTORY' ||
      action.type === 'RESTORE_BOOKMARK'
        ? action.type
        : null;

    if (lockKey) {
      if (inFlightLockKeysRef.current.has(lockKey)) {
        return false;
      }
      inFlightLockKeysRef.current.add(lockKey);
    }

    try {
      let res = await fetch(`/api/games/${activeGameId}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...action, playerId: activePlayerId }),
      });

      // Transparent mid-game recovery if a server code update wiped server memory while playing
      if (res.status === 404) {
        const restored = await tryRestoreSingleGameToServer(activeGameId, gameStateRef.current);
        if (restored) {
          res = await fetch(`/api/games/${activeGameId}/action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...action, playerId: activePlayerId }),
          });
        }
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.reason || 'Action not permitted by game rules');
        return false;
      }

      if (data.game) {
        setGameState(data.game);
        const isImmediateAction =
          action.type === 'ADVANCE_PHASE' ||
          action.type === 'CREATE_BOOKMARK' ||
          action.type === 'RESTORE_BOOKMARK' ||
          action.type === 'RENAME_BOOKMARK' ||
          action.type === 'DELETE_BOOKMARK' ||
          action.type === 'BUILD_WONDER' ||
          action.type === 'BUILD_FACTORY' ||
          action.type === 'BUILD_ROAD' ||
          action.type === 'UNDO_MOVE' ||
          action.type === 'REDO_MOVE' ||
          action.type === 'REVERT_TO_HISTORY' ||
          action.type === 'RESEARCH_TECH';

        if (action.type === 'DELETE_BOOKMARK' && firebaseUserRef.current?.emailVerified) {
          deleteBookmarkFromFirestore(activeGameId, action.bookmarkId).catch(() => {});
        }
        void persistMatchEverywhere(data.game, activePlayerId, {
          immediateCloud: isImmediateAction,
          fetchFullBookmarks:
            action.type === 'CREATE_BOOKMARK' || action.type === 'RENAME_BOOKMARK',
        });
      }
      return true;
    } catch (err) {
      console.error('Failed to execute game action:', err);
      showToast('Network error processing move');
      return false;
    } finally {
      if (action.type === 'MOVE_TRANSPORTER') {
        inFlightMoveTransportersRef.current.delete(action.transporterId);
      }
      if (lockKey) {
        inFlightLockKeysRef.current.delete(lockKey);
      }
    }
  };

  // Handlers for player actions
  const handleMoveTransporter = async (
    transporterId: string,
    targetHexId: string,
    targetSide?: number
  ) => {
    const success = await sendGameAction({
      type: 'MOVE_TRANSPORTER',
      transporterId,
      targetHexId,
      targetSide,
    });
    if (success) {
      sounds.playMove();
      setSelectedHexId(targetHexId);
    }
  };

  const handlePickupGoods = async (
    transporterId: string,
    good: GoodType,
    amount: number,
    targetSide?: number
  ) => {
    const success = await sendGameAction({
      type: 'PICKUP_GOODS',
      transporterId,
      good,
      amount,
      targetSide,
    });
    if (success) {
      sounds.playPickup();
    }
  };

  const handleDropGoods = async (
    transporterId: string,
    good: GoodType,
    amount: number,
    targetSide?: number
  ) => {
    const success = await sendGameAction({
      type: 'DROP_GOODS',
      transporterId,
      good,
      amount,
      targetSide,
    });
    if (success) {
      sounds.playDrop();
    }
  };

  const handleBuildRoadEdge = async (
    hexA: string,
    hexB: string,
    options?: {
      material?: 'boards' | 'stone';
      buildType?: 'road' | 'bridge';
      bankPair?: { hexASide: number; hexBSide: number };
    }
  ) => {
    if (!selectedTransporterId) {
      showToast('Please select a builder transporter first');
      return;
    }

    const transporter = gameState?.transporters[selectedTransporterId];
    if (!transporter || !gameState) return;

    const coordA = parseHexKey(hexA);
    const coordB = parseHexKey(hexB);
    const edgeKey = getEdgeKey(coordA.q, coordA.r, coordB.q, coordB.r);
    const edge = gameState.edges[edgeKey];
    const isBridge =
      options?.buildType !== undefined
        ? options.buildType === 'bridge'
        : Boolean(edge?.isRiver);
    // Official rules: Both Land Roads and River Bridges require strictly 1 Stone
    const material: 'boards' | 'stone' = options?.material || 'stone';

    const success = await sendGameAction({
      type: 'BUILD_ROAD',
      hexA,
      hexB,
      material,
      transporterId: selectedTransporterId,
      buildType: isBridge ? 'bridge' : 'road',
      bankPair: options?.bankPair,
    });

    if (success) {
      sounds.playBuild();
      setBuildMode('none');
      showToast(
        isBridge
          ? 'Bridge constructed (1 Stone)!'
          : edge?.isRiver
          ? 'Road paved alongside river (1 Stone)!'
          : 'Road paved (1 Stone)!'
      );
    }
  };

  const handleBuildFactory = async (
    hexId: string,
    buildingType: BuildingType,
    transporterId: string,
    options?: BuildFactoryOptions
  ) => {
    const success = await sendGameAction({
      type: 'BUILD_FACTORY',
      hexId,
      buildingType,
      transporterId,
      ...(options?.mineVariant ? { mineVariant: options.mineVariant } : {}),
      ...(options?.mineSpecialization ? { mineSpecialization: options.mineSpecialization } : {}),
    });

    if (success) {
      sounds.playBuild();
      const label =
        buildingType === 'mine' && options?.mineVariant === 'enlarged'
          ? 'Enlarged Mine (5 Gold + 5 Iron)'
          : buildingType === 'mine' && options?.mineVariant === 'specialized'
          ? options.mineSpecialization === 'iron'
            ? 'Specialized Iron Mine (4 Iron)'
            : 'Specialized Gold Mine (4 Gold)'
          : buildingType === 'mine' && options?.mineVariant === 'default'
          ? 'Standard Mine (3 Gold + 3 Iron)'
          : 'Factory';
      showToast(`${label} constructed on hex (${hexId})`);
    }
  };

  const handleResearchTech = async (
    hexId: string,
    techId: string,
    transporterId?: string,
    upgrades?: ResearchUpgradeSelection[]
  ) => {
    const success = await sendGameAction({
      type: 'RESEARCH_TECH',
      hexId,
      techId,
      transporterId,
      upgrades,
    });

    if (success) {
      if (sounds.playWonderFanfare) {
        sounds.playWonderFanfare();
      } else {
        sounds.playBuild();
      }
      const upgradeCount = upgrades?.length || 0;
      showToast(
        upgradeCount > 0
          ? `Technological Breakthrough! Applied ${upgradeCount} upgrade${upgradeCount === 1 ? '' : 's'} (2 Geese + 1 Paper consumed).`
          : 'Technological Breakthrough! (2 Geese + 1 Paper consumed)'
      );
    }
    return success;
  };

  const handleReplenishMine = async (hexId: string, transporterId: string) => {
    const success = await sendGameAction({
      type: 'REPLENISH_MINE',
      hexId,
      transporterId,
    });

    if (success) {
      sounds.playBuild();
      showToast(`New Mine Shaft sunk at hex (${hexId}) — ore pool restored!`);
    }
  };

  const handleContributeWonder = async (
    transporterId: string,
    amount: number,
    paymentGoods?: Partial<Record<GoodType, number>>
  ) => {
    const success = await sendGameAction({
      type: 'BUILD_WONDER',
      transporterId,
      amount,
      paymentGoods,
    });

    if (success) {
      sounds.playWonderFanfare();
      showToast(
        amount === 1
          ? 'Brick contributed to the Wonder of the World!'
          : `${amount} bricks contributed to the Wonder of the World!`
      );
    }
  };

  const handleAdvancePhase = async () => {
    if (
      gameState &&
      activePlayerId &&
      !isObservingRef.current &&
      gameState.phase === 'WONDER' &&
      willAdvanceFromWonderRunProduction(gameState)
    ) {
      const candidates = getProductionCargoCandidates(gameState, activePlayerId);
      if (candidates.length > 0) {
        setProductionCargoPrompt(candidates);
        return;
      }
    }

    const success = await sendGameAction({
      type: 'ADVANCE_PHASE',
    });
    if (success) {
      sounds.playPhaseAdvance();
      setBuildMode('none');
    }
  };

  const handleConfirmAdvanceWithProductionCargo = async (
    allowTransporterCargo: boolean | string[]
  ) => {
    setProductionCargoPrompt(null);
    const success = await sendGameAction({
      type: 'ADVANCE_PHASE',
      allowTransporterCargo,
    });
    if (success) {
      sounds.playPhaseAdvance();
      setBuildMode('none');
    }
  };

  const handleUndoMove = async () => {
    const success = await sendGameAction({
      type: 'UNDO_MOVE',
    });
    if (success) {
      sounds.playMove();
      showToast('Reverted 1 move choice');
    }
  };

  const handleRedoMove = async () => {
    const success = await sendGameAction({
      type: 'REDO_MOVE',
    });
    if (success) {
      sounds.playMove();
      showToast('Redid reverted move');
    }
  };

  const handleRevertToHistory = async (targetIndex: number) => {
    const success = await sendGameAction({
      type: 'REVERT_TO_HISTORY',
      targetIndex,
    });
    if (success) {
      sounds.playPhaseAdvance();
      showToast(`Reverted game state back to move #${targetIndex + 1}`);
      setShowHistoryDrawer(false);
    }
  };

  const handleCreateBookmark = async (name?: string, note?: string): Promise<boolean> => {
    const success = await sendGameAction({
      type: 'CREATE_BOOKMARK',
      name,
      note,
    });
    if (success) {
      sounds.playBuild();
      showToast(
        name?.trim()
          ? `Bookmark "${name.trim()}" saved!`
          : 'Solo game state bookmarked!'
      );
    }
    return success;
  };

  const handleRestoreBookmark = async (bookmarkId: string): Promise<boolean> => {
    const targetName = gameState?.bookmarks?.find(b => b.id === bookmarkId)?.name;
    const success = await sendGameAction({
      type: 'RESTORE_BOOKMARK',
      bookmarkId,
    });
    if (success) {
      sounds.playPhaseAdvance();
      setBuildMode('none');
      setProductionCargoPrompt(null);
      setShowBuildModal(false);
      setShowWonderModal(false);
      setShowBookmarksDrawer(false);
      lastResearchPromptKeyRef.current = null;
      lastWonderPromptKeyRef.current = null;
      showToast(
        targetName
          ? `Returned to bookmark "${targetName}" (Ctrl+Z to undo)`
          : 'Returned to bookmarked state (Ctrl+Z to undo)'
      );
    }
    return success;
  };

  const handleRenameBookmark = async (
    bookmarkId: string,
    name: string,
    note?: string
  ): Promise<boolean> => {
    const success = await sendGameAction({
      type: 'RENAME_BOOKMARK',
      bookmarkId,
      name,
      note,
    });
    if (success) {
      showToast(`Bookmark updated to "${name.trim()}"`);
    }
    return success;
  };

  const handleDeleteBookmark = async (bookmarkId: string): Promise<boolean> => {
    const success = await sendGameAction({
      type: 'DELETE_BOOKMARK',
      bookmarkId,
    });
    if (success) {
      showToast('Bookmark deleted');
    }
    return success;
  };

  // Private Map Notes CRUD handlers (never shared with other players)
  const handleCreateMapNote = async (input: {
    x: number;
    y: number;
    text: string;
    color: MapNoteColor;
  }): Promise<boolean> => {
    if (!activeGameId || !activePlayerId || isObservingRef.current) return false;
    try {
      const res = await fetch(`/api/games/${encodeURIComponent(activeGameId)}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: activePlayerId,
          clientId: getClientId(),
          ...input,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Unable to save note');
        return false;
      }
      if (Array.isArray(data.notes)) {
        setMapNotes(data.notes);
        const ownerKey = `${activePlayerId}:${getClientId()}`;
        void saveLocalPrivateNotes(activeGameId, ownerKey, data.notes);
      }
      if (data.note && firebaseUserRef.current?.emailVerified) {
        syncPrivateNoteToFirestore(firebaseUserRef.current.uid, activeGameId, data.note).catch(
          () => {}
        );
      }
      setShowMapNotes(true);
      return true;
    } catch (err) {
      console.error('Failed to create map note:', err);
      showToast('Network error saving map note');
      return false;
    }
  };

  const handleUpdateMapNote = async (
    noteId: string,
    patch: { text?: string; x?: number; y?: number; color?: MapNoteColor }
  ): Promise<boolean> => {
    if (!activeGameId || !activePlayerId || isObservingRef.current) return false;
    // Optimistically reflect drag/edit immediately for smooth responsiveness
    setMapNotes(prev =>
      prev.map(n => (n.id === noteId ? { ...n, ...patch, updatedAt: Date.now() } : n))
    );
    try {
      const res = await fetch(
        `/api/games/${encodeURIComponent(activeGameId)}/notes/${encodeURIComponent(noteId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: activePlayerId,
            clientId: getClientId(),
            ...patch,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Unable to update note');
        return false;
      }
      if (Array.isArray(data.notes)) {
        setMapNotes(data.notes);
        const ownerKey = `${activePlayerId}:${getClientId()}`;
        void saveLocalPrivateNotes(activeGameId, ownerKey, data.notes);
      }
      if (data.note && firebaseUserRef.current?.emailVerified) {
        syncPrivateNoteToFirestore(firebaseUserRef.current.uid, activeGameId, data.note).catch(
          () => {}
        );
      }
      return true;
    } catch (err) {
      console.error('Failed to update map note:', err);
      showToast('Network error updating map note');
      return false;
    }
  };

  const handleDeleteMapNote = async (noteId: string): Promise<boolean> => {
    if (!activeGameId || !activePlayerId || isObservingRef.current) return false;
    try {
      const res = await fetch(
        `/api/games/${encodeURIComponent(activeGameId)}/notes/${encodeURIComponent(noteId)}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: activePlayerId,
            clientId: getClientId(),
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Unable to delete note');
        return false;
      }
      if (Array.isArray(data.notes)) {
        setMapNotes(data.notes);
        const ownerKey = `${activePlayerId}:${getClientId()}`;
        void saveLocalPrivateNotes(activeGameId, ownerKey, data.notes);
      }
      if (firebaseUserRef.current?.emailVerified) {
        deletePrivateNoteFromFirestore(firebaseUserRef.current.uid, noteId).catch(() => {});
      }
      showToast('Map note deleted');
      return true;
    } catch (err) {
      console.error('Failed to delete map note:', err);
      showToast('Network error deleting map note');
      return false;
    }
  };

  // Global keyboard shortcuts: Ctrl+Z (Undo) and Ctrl+Y (Redo)
  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;

      if (cmdOrCtrl && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedoMove();
        } else {
          handleUndoMove();
        }
      } else if (cmdOrCtrl && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        handleRedoMove();
      }
    };

    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  }, [gameState, activeGameId]);

  // Lobby actions
  const handleJoinGame = async (gameId: string, playerName: string) => {
    const cleanCode = gameId.trim();
    if (!cleanCode) {
      showToast('Please enter a valid 8-digit hex game code');
      return;
    }

    try {
      const clientId = getClientId();
      const savedPlayerId = getSavedPlayerId(cleanCode);
      let res = await fetch(`/api/games/${encodeURIComponent(cleanCode)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName, clientId, playerId: savedPlayerId }),
      });

      if (res.status === 404) {
        const restored = await tryRestoreSingleGameToServer(cleanCode);
        if (restored) {
          res = await fetch(`/api/games/${encodeURIComponent(cleanCode)}/join`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playerName, clientId, playerId: getSavedPlayerId(cleanCode) || savedPlayerId }),
          });
        }
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        showToast(errData.error || 'Match code not found or unable to join');
        return;
      }

      const data = await res.json();
      const joinedId = data.player?.id || data.game.players[0]?.id || '';
      if (joinedId) savePlayerId(data.game.id, joinedId);
      setIsObserving(false);
      setGameState(data.game);
      setActiveGameId(data.game.id);
      setActivePlayerId(joinedId);
      setScreen('game');
      void persistMatchEverywhere(data.game, joinedId, { immediateCloud: true });
      if (data.game?.isSolitaire) {
        showToast(`Resumed solo session as ${data.player?.name || data.game.players[0]?.name || 'Solo Sovereign'}`);
      } else if (data.alreadyResigned) {
        showToast(`You have resigned from this match as ${data.player?.name || playerName} (view-only).`);
      } else if (data.reconnected) {
        showToast(`Reconnected as ${data.player?.name || playerName}`);
      }
    } catch (err) {
      console.error(err);
      showToast('Connection failed');
    }
  };

  const handleObserveGame = async (gameId: string) => {
    const cleanCode = gameId.trim();
    if (!cleanCode) {
      showToast('Please enter a valid 8-digit hex game code');
      return;
    }

    try {
      let res = await fetch(`/api/games/${encodeURIComponent(cleanCode)}?observe=1`);
      if (res.status === 404) {
        const restored = await tryRestoreSingleGameToServer(cleanCode);
        if (restored) {
          res = await fetch(`/api/games/${encodeURIComponent(cleanCode)}?observe=1`);
        }
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        showToast(errData.error || 'Match code not found');
        return;
      }

      const data = await res.json();
      setIsObserving(true);
      setActivePlayerId('');
      setSelectedTransporterId(null);
      setSelectedHexId(null);
      setBuildMode('none');
      setGameState(data.game);
      setActiveGameId(data.game.id);
      setScreen('game');
      showToast(`Observing "${data.game.name}" (read-only)`);
    } catch (err) {
      console.error(err);
      showToast('Failed to observe match');
    }
  };

  const handleCreateGame = async (
    name: string,
    mapName: string,
    hostName: string,
    fillWithBots: boolean,
    botProfileId?: string,
    maxRounds?: number
  ) => {
    try {
      const clientId = getClientId();
      const res = await fetch('/api/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          mapName,
          hostName,
          fillWithBots,
          botProfileId,
          maxRounds,
          creatorClientId: clientId,
        }),
      });

      if (!res.ok) {
        showToast('Failed to create match');
        return;
      }

      const data = await res.json();
      const starterId = data.game.players[0]?.id || '';
      if (starterId) savePlayerId(data.game.id, starterId);
      setIsObserving(false);
      setGameState(data.game);
      setActiveGameId(data.game.id);
      setActivePlayerId(starterId);
      setScreen('game');
      void persistMatchEverywhere(data.game, starterId, { immediateCloud: true });
    } catch (err) {
      console.error(err);
      showToast('Error launching match');
    }
  };

  const handleResignMatch = async () => {
    if (!activeGameId) return;
    try {
      const res = await fetch(`/api/games/${activeGameId}/resign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: activePlayerId,
          clientId: getClientId(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.reason || 'Unable to resign match');
        return;
      }

      if (data.removed) {
        const removedId = activeGameId.toUpperCase();
        deletedGameIdsRef.current.add(removedId);
        clearSavedPlayerId(activeGameId);
        void deleteLocalMatchBackup(removedId);
        void deleteLocalPrivateNotes(removedId);
        if (firebaseUserRef.current?.emailVerified) {
          deleteMatchFromFirestore(removedId, firebaseUserRef.current.uid).catch(() => {});
          deleteAllPrivateNotesForMatchInFirestore(firebaseUserRef.current.uid, removedId).catch(
            () => {}
          );
        }
      } else if (activePlayerId) {
        savePlayerId(activeGameId, activePlayerId);
      }
      if (eventSourceRef.current) eventSourceRef.current.close();
      setActiveGameId(null);
      setGameState(null);
      setActivePlayerId('');
      setSelectedTransporterId(null);
      setSelectedHexId(null);
      setBuildMode('none');
      setScreen('lobby');
      showToast(
        data.removed
          ? 'You resigned. No active players remain — match removed.'
          : 'You resigned from the match.'
      );
    } catch (err) {
      console.error('Failed to resign game:', err);
      showToast('Failed to resign match');
    }
  };

  const handleDeleteGame = async (targetGameId: string): Promise<boolean> => {
    try {
      const normalizedTargetId = targetGameId.toUpperCase();
      const activePlayerName =
        (targetGameId === activeGameId
          ? gameState?.players.find(p => p.id === activePlayerId)?.name
          : undefined) ||
        localStorage.getItem('rb_player_name') ||
        undefined;
      const res = await fetch(`/api/games/${targetGameId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: getClientId(),
          playerId: targetGameId === activeGameId ? activePlayerId : getSavedPlayerId(targetGameId),
          playerName: activePlayerName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Only the player who started this match can delete it.');
        return false;
      }

      deletedGameIdsRef.current.add(normalizedTargetId);
      clearSavedPlayerId(targetGameId);
      void deleteLocalMatchBackup(normalizedTargetId);
      void deleteLocalPrivateNotes(normalizedTargetId);
      if (firebaseUserRef.current?.emailVerified) {
        deleteMatchFromFirestore(normalizedTargetId, firebaseUserRef.current.uid).catch(() => {});
        deleteAllPrivateNotesForMatchInFirestore(
          firebaseUserRef.current.uid,
          normalizedTargetId
        ).catch(() => {});
      }
      if (targetGameId === activeGameId) {
        if (eventSourceRef.current) eventSourceRef.current.close();
        setActiveGameId(null);
        setGameState(null);
        setActivePlayerId('');
        setSelectedTransporterId(null);
        setSelectedHexId(null);
        setBuildMode('none');
        setScreen('lobby');
      }
      showToast('Match deleted permanently.');
      return true;
    } catch (err) {
      console.error('Failed to delete game:', err);
      showToast('Error deleting match');
      return false;
    }
  };

  const handleRenameGame = async (targetGameId: string, newName: string): Promise<boolean> => {
    const trimmed = newName.trim().slice(0, 40);
    if (!trimmed) {
      showToast('Game name cannot be empty.');
      return false;
    }
    try {
      const activePlayerName =
        (targetGameId === activeGameId
          ? gameState?.players.find(p => p.id === activePlayerId)?.name
          : undefined) ||
        localStorage.getItem('rb_player_name') ||
        undefined;
      const res = await fetch(`/api/games/${targetGameId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          clientId: getClientId(),
          playerId: targetGameId === activeGameId ? activePlayerId : getSavedPlayerId(targetGameId),
          playerName: activePlayerName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Unable to rename game');
        return false;
      }
      if (data.game) {
        if (targetGameId === activeGameId) {
          setGameState(data.game);
        }
        void persistMatchEverywhere(data.game, getSavedPlayerId(targetGameId), {
          immediateCloud: true,
        });
      }
      showToast(`Game named "${trimmed}"`);
      return true;
    } catch (err) {
      console.error('Failed to rename game:', err);
      showToast('Error renaming game');
      return false;
    }
  };

  const handleStartTutorial = async () => {
    if (screen === 'lobby' || !gameState) {
      handleCreateGame('Interactive Tutorial Valley', 'tutorial_meadow', 'Apprentice Builder', true);
    }
    setShowTutorial(true);
  };

  const handleLoadTutorialMap = (mapId: string) => {
    if (activeGameId && !originalMatchId) {
      setOriginalMatchId(activeGameId);
    }
    handleCreateGame('Tutorial Practice', mapId, 'Apprentice Builder', true);
    showToast('Loaded Tutorial Practice Board. Use "Return to My Match" anytime to resume your match.');
  };

  const handleReturnToOriginalMatch = async () => {
    if (!originalMatchId) return;
    try {
      const res = await fetch(`/api/games/${originalMatchId}`);
      if (res.ok) {
        const data = await res.json();
        setIsObserving(false);
        setGameState(data.game);
        setActiveGameId(data.game.id);
        setActivePlayerId(getSavedPlayerId(data.game.id) || data.game.players[0]?.id || '');
        setOriginalMatchId(null);
        showToast('Returned to your active game match!');
        return;
      }
      showToast('Could not reload original game match');
    } catch (err) {
      console.error(err);
      showToast('Failed to return to game match');
    }
  };

  const handleStartSolitaireScenario = async (
    scenario: SolitaireScenario,
    customNameOrOptions?:
      | string
      | {
          customName?: string;
          isSolitaire?: boolean;
          fillWithBots?: boolean;
          botProfileId?: string;
        }
  ) => {
    try {
      const playerName = localStorage.getItem('rb_player_name') || 'Solo Sovereign';
      const clientId = getClientId();
      const opts =
        typeof customNameOrOptions === 'string'
          ? { customName: customNameOrOptions }
          : customNameOrOptions || {};
      const isStrictlySolo = Boolean(
        scenario.isSolitaireOnly || scenario.mapPresetId.startsWith('scenario_')
      );
      const isSolitaire =
        typeof opts.isSolitaire === 'boolean' ? opts.isSolitaire : isStrictlySolo;
      const fillWithBots = isSolitaire ? false : Boolean(opts.fillWithBots);
      const gameName = opts.customName?.trim() || scenario.name;
      const res = await fetch('/api/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: gameName,
          mapName: scenario.mapPresetId,
          hostName: playerName,
          isSolitaire,
          scenarioId: scenario.id,
          maxRounds: scenario.maxRounds,
          fillWithBots,
          botProfileId: fillWithBots ? opts.botProfileId : undefined,
          creatorClientId: clientId,
        }),
      });

      if (!res.ok) {
        showToast('Failed to initialize scenario match');
        return;
      }

      const data = await res.json();
      const starterId = data.game.players[0]?.id || '';
      if (starterId) savePlayerId(data.game.id, starterId);
      setIsObserving(false);
      setGameState(data.game);
      setActiveGameId(data.game.id);
      setActivePlayerId(starterId);
      setSelectedTransporterId(null);
      setSelectedHexId(data.game.players[0]?.homeHexId || null);
      setBuildMode('none');
      setShowSolitaireModal(false);
      setScreen('game');
      void persistMatchEverywhere(data.game, starterId, { immediateCloud: true });
      sounds.playPhaseAdvance();
      showToast(`Loaded ${scenario.name} (Turn 1): ${scenario.objective}`);
    } catch (err) {
      console.error(err);
      showToast('Error loading scenario');
    }
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    sounds.enabled = next;
  };

  const selectedTransporter =
    selectedTransporterId && gameState
      ? gameState.transporters[selectedTransporterId] || null
      : null;

  // Clear stale transporter selection when restoring a bookmark or undoing moves
  useEffect(() => {
    if (selectedTransporterId && gameState && !gameState.transporters[selectedTransporterId]) {
      setSelectedTransporterId(null);
    }
  }, [gameState, selectedTransporterId]);

  // Clear transporter selection when a new round starts or when entering MOVEMENT
  // so a unit left selected from the previous round cannot be accidentally moved on first tap.
  const lastSelectionPhaseKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (screen !== 'game' || !gameState) {
      lastSelectionPhaseKeyRef.current = null;
      return;
    }
    const phaseKey = `${gameState.id}:${gameState.round}:${gameState.phase}`;
    if (lastSelectionPhaseKeyRef.current !== phaseKey) {
      const prevKey = lastSelectionPhaseKeyRef.current;
      lastSelectionPhaseKeyRef.current = phaseKey;
      if (
        prevKey !== null &&
        (gameState.phase === 'PRODUCTION' || gameState.phase === 'MOVEMENT')
      ) {
        setSelectedTransporterId(null);
      }
    }
  }, [screen, gameState?.id, gameState?.round, gameState?.phase]);

  // If a player undoes or restores a bookmark back to an earlier round, re-arm future round reminders
  useEffect(() => {
    if (!gameState?.id) return;
    setDismissedRoundReminders(prev => {
      const next = prev.filter(key => {
        const parts = key.split(':');
        if (parts.length < 3 || parts[0] !== gameState.id) return true;
        const storedRound = Number(parts[1]);
        return !Number.isFinite(storedRound) || storedRound <= gameState.round;
      });
      if (next.length !== prev.length) {
        try {
          localStorage.setItem('rb_dismissed_round_reminders', JSON.stringify(next.slice(-60)));
        } catch {
          // ignore storage quota issues
        }
        return next;
      }
      return prev;
    });
  }, [gameState?.id, gameState?.round]);

  const currentRoundReminder =
    screen === 'game' && gameState && gameState.phase === 'PRODUCTION'
      ? getRoundReminder(gameState)
      : null;
  const currentRoundReminderKey =
    currentRoundReminder && gameState
      ? `${gameState.id}:${gameState.round}:${currentRoundReminder.kind}`
      : null;
  const activeRoundReminder =
    currentRoundReminder &&
    currentRoundReminderKey &&
    !dismissedRoundReminders.includes(currentRoundReminderKey)
      ? currentRoundReminder
      : null;

  const dismissRoundReminder = (key: string) => {
    setDismissedRoundReminders(prev => {
      if (prev.includes(key)) return prev;
      const next = [...prev, key].slice(-60);
      try {
        localStorage.setItem('rb_dismissed_round_reminders', JSON.stringify(next));
      } catch {
        // ignore storage quota issues
      }
      return next;
    });
  };

  const activePlayerObj = gameState?.players.find(p => p.id === activePlayerId);
  const hasProductionResearchAvailable = Boolean(
    screen === 'game' &&
      gameState &&
      gameState.phase === 'PRODUCTION' &&
      activePlayerId &&
      !isObserving &&
      !activePlayerObj?.resigned &&
      getEligibleResearchSites(gameState, activePlayerId).length > 0
  );

  // Automatically show the Research & Legal Upgrades dialog whenever a Production Phase starts
  // and the active player meets research conditions (2 Geese + 1 Paper + unresearched tech),
  // waiting if an endgame round reminder modal is currently shown first.
  useEffect(() => {
    if (screen !== 'game' || !gameState || gameState.phase !== 'PRODUCTION') {
      setShowProductionResearchModal(false);
      return;
    }
    if (!hasProductionResearchAvailable) {
      setShowProductionResearchModal(false);
      return;
    }
    if (activeRoundReminder) {
      return;
    }
    const promptKey = `${gameState.id}:${gameState.round}:${activePlayerId}`;
    if (lastResearchPromptKeyRef.current !== promptKey) {
      lastResearchPromptKeyRef.current = promptKey;
      setShowProductionResearchModal(true);
    }
  }, [
    screen,
    gameState?.id,
    gameState?.round,
    gameState?.phase,
    activePlayerId,
    hasProductionResearchAvailable,
    activeRoundReminder,
  ]);

  // Automatically show the Wonder screen when entering the WONDER phase
  useEffect(() => {
    const currentPhase = screen === 'game' && gameState ? gameState.phase : null;
    const prevPhase = previousPhaseRef.current;
    previousPhaseRef.current = currentPhase;

    if (screen !== 'game' || !gameState) {
      lastWonderPromptKeyRef.current = null;
      setShowWonderModal(false);
      return;
    }

    if (currentPhase !== 'WONDER') {
      lastWonderPromptKeyRef.current = null;
      if (prevPhase === 'WONDER' && currentPhase !== 'COMPLETED') {
        setShowWonderModal(false);
      }
      return;
    }

    if (activeRoundReminder || productionCargoPrompt) {
      return;
    }

    const wonderKey = `${gameState.id}:${gameState.round}:${activePlayerId}`;
    if (lastWonderPromptKeyRef.current !== wonderKey) {
      lastWonderPromptKeyRef.current = wonderKey;
      setShowWonderModal(true);
    }
  }, [
    screen,
    gameState?.id,
    gameState?.round,
    gameState?.phase,
    activePlayerId,
    activeRoundReminder,
    productionCargoPrompt,
  ]);

  // Automatically display the Final Results modal once when a match reaches COMPLETED
  useEffect(() => {
    if (screen !== 'game' || !gameState || gameState.phase !== 'COMPLETED') {
      lastGameOverKeyRef.current = null;
      setShowGameOverModal(false);
      return;
    }

    const completedKey = `${gameState.id}:${gameState.round}:COMPLETED`;
    if (lastGameOverKeyRef.current !== completedKey) {
      lastGameOverKeyRef.current = completedKey;
      setShowWonderModal(false);
      setShowProductionResearchModal(false);
      setShowGameOverModal(true);
    }
  }, [screen, gameState?.id, gameState?.round, gameState?.phase]);

  // Render Lobby screen if not in a game
  if (screen === 'lobby' || !gameState) {
    return (
      <>
        <MultiplayerLobby
          clientId={getClientId()}
          onJoinGame={handleJoinGame}
          onObserveGame={handleObserveGame}
          onCreateGame={handleCreateGame}
          onDeleteGame={handleDeleteGame}
          onRenameGame={handleRenameGame}
          onStartTutorial={handleStartTutorial}
          onOpenPlayerAid={() => setShowPlayerAidModal(true)}
          onOpenSolitaire={() => setShowSolitaireModal(true)}
          onOpenGameRules={() => setShowAlmanacModal(true)}
          firebaseUser={firebaseUser}
          isCloudSyncing={isCloudSyncing}
          refreshNonce={lobbyRefreshNonce}
          onCloudSignIn={handleCloudSignIn}
          onCloudSignOut={handleCloudSignOut}
        />
        {toastMessage && (
          <div className="pointer-events-none fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1.5rem)] w-max px-4 sm:px-5 py-2.5 rounded-xl bg-slate-900/95 border border-amber-500/70 text-amber-200 text-xs font-semibold shadow-2xl backdrop-blur-md animate-fade-in flex items-center gap-2 text-center">
            <span className="shrink-0">⚠️</span>
            <span className="leading-snug">{toastMessage}</span>
          </div>
        )}
        {showPlayerAidModal && (
          <PlayerAidModal onClose={() => setShowPlayerAidModal(false)} />
        )}
        {showAlmanacModal && (
          <AlmanacModal onClose={() => setShowAlmanacModal(false)} />
        )}
        <SolitaireModal
          isOpen={showSolitaireModal}
          onClose={() => setShowSolitaireModal(false)}
          onSelectScenario={handleStartSolitaireScenario}
        />
      </>
    );
  }

  const currentPlayerName =
    gameState.players.find(p => p.id === activePlayerId)?.name ||
    localStorage.getItem('rb_player_name') ||
    undefined;
  const canDeleteActiveMatch = canDeleteMatch(gameState, {
    playerId: activePlayerId,
    clientId: getClientId(),
    playerName: currentPlayerName,
  });

  // Active Game Screen
  return (
    <div className="relative w-screen h-dvh overflow-hidden bg-slate-950 font-sans select-none">
      {/* Heads-Up Display Header & Bottom Bar */}
      <GameHUD
        gameState={gameState}
        activePlayerId={activePlayerId}
        isObserving={isObserving}
        selectedTransporter={selectedTransporter}
        selectedHexId={selectedHexId}
        buildMode={buildMode}
        onAdvancePhase={handleAdvancePhase}
        onPickupGoods={handlePickupGoods}
        onDropGoods={handleDropGoods}
        onOpenBuildMenu={() => setShowBuildModal(true)}
        onOpenWonder={() => setShowWonderModal(true)}
        onOpenAlmanac={() => setShowAlmanacModal(true)}
        onOpenTutorial={() => setShowTutorial(true)}
        onOpenPlayerAid={() => setShowPlayerAidModal(true)}
        onOpenSolitaire={() => setShowSolitaireModal(true)}
        onOpenHistory={() => {
          setShowBookmarksDrawer(false);
          setShowHistoryDrawer(true);
        }}
        onOpenBookmarks={
          isSoloGameState(gameState)
            ? () => {
                setShowHistoryDrawer(false);
                setShowBookmarksDrawer(true);
              }
            : undefined
        }
        onOpenGameOver={() => setShowGameOverModal(true)}
        onUndo={handleUndoMove}
        onRedo={handleRedoMove}
        onLeaveMatch={() => {
          if (gameState && !isObservingRef.current) {
            void persistMatchEverywhere(gameState, activePlayerId || undefined, {
              immediateCloud: true,
              fetchFullBookmarks: isSoloGameState(gameState),
            });
          }
          if (eventSourceRef.current) eventSourceRef.current.close();
          setActiveGameId(null);
          setGameState(null);
          setIsObserving(false);
          setShowBookmarksDrawer(false);
          setShowHistoryDrawer(false);
          setNoteMode(false);
          setMapNotes([]);
          setScreen('lobby');
        }}
        onResignMatch={handleResignMatch}
        onDeleteMatch={canDeleteActiveMatch ? () => handleDeleteGame(gameState.id) : undefined}
        onRenameMatch={newName => handleRenameGame(gameState.id, newName)}
        canDeleteMatch={canDeleteActiveMatch}
        onToggleBuildRoad={() => {
          setNoteMode(false);
          setBuildMode(prev => (prev === 'road' ? 'none' : 'road'));
        }}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        hasResearchAvailable={hasProductionResearchAvailable}
        onOpenResearch={() => setShowProductionResearchModal(true)}
        originalMatchId={originalMatchId}
        onReturnToOriginalMatch={handleReturnToOriginalMatch}
        mapNotesCount={mapNotes.length}
        noteMode={noteMode}
        showMapNotes={showMapNotes}
        onToggleNoteMode={() => {
          setBuildMode('none');
          setNoteMode(prev => {
            const next = !prev;
            if (next) setShowMapNotes(true);
            return next;
          });
        }}
        onToggleShowMapNotes={() => setShowMapNotes(prev => !prev)}
      />

      {/* Hexagonal Interactive Board */}
      <HexBoard
        gameState={gameState}
        activePlayerId={activePlayerId}
        selectedTransporterId={selectedTransporterId}
        selectedHexId={selectedHexId}
        buildMode={buildMode}
        mapNotes={mapNotes}
        showMapNotes={showMapNotes}
        noteMode={noteMode}
        isObserving={isObserving}
        onExitNoteMode={() => setNoteMode(false)}
        onCreateMapNote={handleCreateMapNote}
        onUpdateMapNote={handleUpdateMapNote}
        onDeleteMapNote={handleDeleteMapNote}
        onSelectTransporter={tId => {
          setSelectedTransporterId(tId);
          if (tId && gameState.transporters[tId]) {
            setSelectedHexId(gameState.transporters[tId].hexId);
          }
        }}
        onSelectHex={hId => {
          setSelectedHexId(hId);
          if (hId && buildMode !== 'road') {
            const cur = selectedTransporterId ? gameState.transporters[selectedTransporterId] : null;
            const curOnHex =
              cur && cur.ownerId === activePlayerId && cur.hexId === hId ? cur : null;
            const ownedOnHexList = Object.values(gameState.transporters).filter(
              t => t.ownerId === activePlayerId && t.hexId === hId
            );
            if (ownedOnHexList.length > 0) {
              const prefersAvailableMove =
                gameState.phase === 'MOVEMENT' && (!curOnHex || curOnHex.movesLeft <= 0);
              if (!curOnHex || prefersAvailableMove) {
                const bestCandidate =
                  (gameState.phase === 'MOVEMENT'
                    ? ownedOnHexList.find(t => t.movesLeft > 0)
                    : undefined) || ownedOnHexList[0];
                if (bestCandidate && (!curOnHex || bestCandidate.id !== curOnHex.id)) {
                  setSelectedTransporterId(bestCandidate.id);
                }
              }
            }
          }
        }}
        onMoveTransporter={handleMoveTransporter}
        onSelectEdgeForRoad={handleBuildRoadEdge}
      />

      {/* Toast Notification Banner */}
      {toastMessage && (
        <div className="pointer-events-none absolute top-20 sm:top-20 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1.5rem)] w-max px-4 sm:px-5 py-2.5 rounded-xl bg-slate-900/95 border border-amber-500/70 text-amber-200 text-xs font-semibold shadow-2xl backdrop-blur-md animate-fade-in flex items-center gap-2 text-center">
          <span className="shrink-0">⚠️</span>
          <span className="leading-snug">{toastMessage}</span>
        </div>
      )}

      {/* Construction / Build Modal */}
      {showBuildModal && selectedTransporter && (
        <BuildMenuModal
          gameState={gameState}
          activePlayerId={activePlayerId}
          selectedTransporter={selectedTransporter}
          onClose={() => setShowBuildModal(false)}
          onSelectTransporter={tId => setSelectedTransporterId(tId)}
          onBuildFactory={handleBuildFactory}
          onSelectRoadMode={() => setBuildMode('road')}
          onReplenishMine={handleReplenishMine}
        />
      )}

      {/* Penultimate / Final Round Reminder Modal */}
      {activeRoundReminder && currentRoundReminderKey && (
        <RoundReminderModal
          reminder={activeRoundReminder}
          onDismiss={() => dismissRoundReminder(currentRoundReminderKey)}
        />
      )}

      {/* Production Phase Research & Legal Upgrades Modal */}
      {!activeRoundReminder && showProductionResearchModal && hasProductionResearchAvailable && (
        <ProductionResearchModal
          gameState={gameState}
          activePlayerId={activePlayerId}
          onClose={() => setShowProductionResearchModal(false)}
          onConductResearch={handleResearchTech}
        />
      )}

      {/* Wonder Stepped Pyramid Modal */}
      {showWonderModal && (
        <WonderPyramidModal
          gameState={gameState}
          activePlayerId={activePlayerId}
          isReadOnly={Boolean(isObserving || activePlayerObj?.resigned)}
          onClose={() => setShowWonderModal(false)}
          onContributeWonder={handleContributeWonder}
        />
      )}

      {/* Production Input Cargo Prompt Modal */}
      {productionCargoPrompt && (
        <ProductionCargoPromptModal
          gameState={gameState}
          candidates={productionCargoPrompt}
          onCancel={() => setProductionCargoPrompt(null)}
          onConfirm={handleConfirmAdvanceWithProductionCargo}
        />
      )}

      {/* End-of-Game Final Results & VP Breakdown Modal */}
      {showGameOverModal && gameState.phase === 'COMPLETED' && (
        <GameOverModal
          gameState={gameState}
          activePlayerId={activePlayerId}
          onClose={() => setShowGameOverModal(false)}
          onLeaveMatch={() => {
            setShowGameOverModal(false);
            if (eventSourceRef.current) eventSourceRef.current.close();
            setActiveGameId(null);
            setGameState(null);
            setIsObserving(false);
            setShowBookmarksDrawer(false);
            setShowHistoryDrawer(false);
            setNoteMode(false);
            setMapNotes([]);
            setScreen('lobby');
          }}
          onOpenBookmarks={
            isSoloGameState(gameState)
              ? () => {
                  setShowHistoryDrawer(false);
                  setShowBookmarksDrawer(true);
                }
              : undefined
          }
        />
      )}

      {/* Rules Almanac Modal */}
      {showAlmanacModal && (
        <AlmanacModal onClose={() => setShowAlmanacModal(false)} />
      )}

      {/* Player Aid Reference Matrix Modal */}
      {showPlayerAidModal && (
        <PlayerAidModal onClose={() => setShowPlayerAidModal(false)} />
      )}

      {/* Tutorial Drawer */}
      <TutorialDrawer
        isOpen={showTutorial}
        onClose={() => setShowTutorial(false)}
        onLoadTutorialMap={handleLoadTutorialMap}
        originalMatchId={originalMatchId}
        onReturnToOriginalMatch={handleReturnToOriginalMatch}
      />

      {/* Move Memory & Time Travel Revert Drawer */}
      <RevertHistoryDrawer
        isOpen={showHistoryDrawer}
        gameState={gameState}
        onClose={() => setShowHistoryDrawer(false)}
        onUndo={handleUndoMove}
        onRedo={handleRedoMove}
        onRevertToIndex={handleRevertToHistory}
      />

      {/* Solo Game Bookmarks Drawer */}
      {isSoloGameState(gameState) && (
        <SoloBookmarksDrawer
          isOpen={showBookmarksDrawer}
          gameState={gameState}
          isReadOnly={Boolean(isObserving || activePlayerObj?.resigned)}
          onClose={() => setShowBookmarksDrawer(false)}
          onCreateBookmark={handleCreateBookmark}
          onRestoreBookmark={handleRestoreBookmark}
          onRenameBookmark={handleRenameBookmark}
          onDeleteBookmark={handleDeleteBookmark}
        />
      )}

      {/* Pre-Made Scenarios Selection Modal */}
      <SolitaireModal
        isOpen={showSolitaireModal}
        onClose={() => setShowSolitaireModal(false)}
        onSelectScenario={handleStartSolitaireScenario}
      />
    </div>
  );
}
