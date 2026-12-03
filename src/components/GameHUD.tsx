/**
 * Game Heads-Up Display (HUD): Top Navigation, Phase Controls, Scoreboard, and Actions
 */

import React, { useEffect, useRef, useState } from 'react';
import { GameState, GoodType, Phase, Transporter } from '../game/types';
import {
  BUILDING_SPECS,
  GOOD_DETAILS,
  TERRAIN_INFO,
  TRANSPORTER_SPECS,
} from '../game/constants';
import {
  canDropGoods,
  canPickupGoods,
  getAccessibleSidesOnHex,
  getBotProfile,
  getGoodsOnSide,
  getHexSideLayout,
  getInteractableSidesForTransporter,
  getTransporterCargoWeight,
  getTransporterSide,
  isOnlyActivePlayerRemaining,
  isSoloGameState,
  willAdvanceFromWonderRunProduction,
} from '../game/engine';
import { sounds } from '../utils/soundEffects';
import { LearningRefsMenu } from './LearningRefsMenu';

interface GameHUDProps {
  gameState: GameState;
  activePlayerId: string;
  isObserving?: boolean;
  selectedTransporter: Transporter | null;
  selectedHexId: string | null;
  buildMode: 'none' | 'road' | 'factory' | 'wonder';
  onAdvancePhase: () => void;
  onPickupGoods: (transporterId: string, good: GoodType, amount: number, targetSide?: number) => void;
  onDropGoods: (transporterId: string, good: GoodType, amount: number, targetSide?: number) => void;
  onOpenBuildMenu: () => void;
  onOpenWonder: () => void;
  onOpenAlmanac: () => void;
  onOpenTutorial: () => void;
  onOpenPlayerAid: () => void;
  onOpenHistory: () => void;
  onOpenBookmarks?: () => void;
  onOpenGameOver?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onLeaveMatch: () => void;
  onResignMatch: () => Promise<void> | void;
  onDeleteMatch?: () => Promise<boolean | void> | void;
  onRenameMatch?: (newName: string) => Promise<boolean | void> | void;
  canDeleteMatch?: boolean;
  onToggleBuildRoad: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onOpenSolitaire?: () => void;
  hasResearchAvailable?: boolean;
  onOpenResearch?: () => void;
  originalMatchId?: string | null;
  onReturnToOriginalMatch?: () => void;
  mapNotesCount?: number;
  noteMode?: boolean;
  showMapNotes?: boolean;
  onToggleNoteMode?: () => void;
  onToggleShowMapNotes?: () => void;
}

export const GameHUD: React.FC<GameHUDProps> = ({
  gameState,
  activePlayerId,
  isObserving = false,
  selectedTransporter,
  selectedHexId,
  buildMode,
  onAdvancePhase,
  onPickupGoods,
  onDropGoods,
  onOpenBuildMenu,
  onOpenWonder,
  onOpenAlmanac,
  onOpenTutorial,
  onOpenPlayerAid,
  onOpenHistory,
  onOpenBookmarks,
  onOpenGameOver,
  onUndo,
  onRedo,
  onLeaveMatch,
  onResignMatch,
  onDeleteMatch,
  onRenameMatch,
  canDeleteMatch = false,
  onToggleBuildRoad,
  soundEnabled,
  onToggleSound,
  onOpenSolitaire,
  hasResearchAvailable = false,
  onOpenResearch,
  originalMatchId,
  onReturnToOriginalMatch,
  mapNotesCount = 0,
  noteMode = false,
  showMapNotes = true,
  onToggleNoteMode,
  onToggleShowMapNotes,
}) => {
  const [confirmAction, setConfirmAction] = useState<'resign' | 'delete' | null>(null);
  const [isSubmittingMatchAction, setIsSubmittingMatchAction] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [editedName, setEditedName] = useState('');
  const [isSavingName, setIsSavingName] = useState(false);
  const [showMobileScores, setShowMobileScores] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [selectedCargoSide, setSelectedCargoSide] = useState<number>(0);
  const [isUnitLegendCollapsed, setIsUnitLegendCollapsed] = useState(false);

  useEffect(() => {
    if (!showMobileMenu) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setShowMobileMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMobileMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showMobileMenu]);

  const handleCopyGameCode = async () => {
    try {
      await navigator.clipboard?.writeText(gameState.id);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard unsupported in context
    }
  };

  const activePlayer = gameState.players.find(p => p.id === activePlayerId);
  const isReadOnly = Boolean(isObserving || activePlayer?.resigned);
  const willResignRemoveMatch = isOnlyActivePlayerRemaining(gameState, activePlayerId);
  const isSoloGame = isSoloGameState(gameState);
  const historyCount = gameState.history?.length || 0;
  const redoCount = gameState.redoStack?.length || 0;
  const bookmarkCount = gameState.bookmarks?.length || 0;

  // Selected Tile & Selected Transporter Map-Edge Legend Data
  const selectedHex = selectedHexId ? gameState.hexes[selectedHexId] || null : null;
  const selectedTerrain = selectedHex ? TERRAIN_INFO[selectedHex.terrain] || TERRAIN_INFO.pasture : null;
  const selectedBuildingSpec = selectedHex?.building
    ? BUILDING_SPECS[selectedHex.building.type]
    : null;
  const selectedBuildingOwner = selectedHex?.building
    ? gameState.players.find(p => p.id === selectedHex.building?.ownerId) || null
    : null;

  const tileResourceItems: Array<{
    good: GoodType;
    ground: number;
    carried: number;
    total: number;
  }> = [];

  if (selectedHex) {
    const groundMap: Partial<Record<GoodType, number>> = {};
    if (selectedHex.goodsBySide && Object.keys(selectedHex.goodsBySide).length > 0) {
      Object.values(selectedHex.goodsBySide).forEach(sideGoods => {
        Object.entries(sideGoods || {}).forEach(([good, qty]) => {
          if (qty && qty > 0) {
            const g = good as GoodType;
            groundMap[g] = (groundMap[g] || 0) + qty;
          }
        });
      });
    } else {
      Object.entries(selectedHex.goods || {}).forEach(([good, qty]) => {
        if (qty && qty > 0) {
          groundMap[good as GoodType] = qty;
        }
      });
    }

    const carriedMap: Partial<Record<GoodType, number>> = {};
    Object.values(gameState.transporters).forEach(t => {
      if (t.hexId !== selectedHex.id) return;
      Object.entries(t.cargo || {}).forEach(([good, qty]) => {
        if (qty && qty > 0) {
          const g = good as GoodType;
          carriedMap[g] = (carriedMap[g] || 0) + qty;
        }
      });
    });

    (Object.keys(GOOD_DETAILS) as GoodType[]).forEach(g => {
      const ground = groundMap[g] || 0;
      const carried = carriedMap[g] || 0;
      const total = ground + carried;
      if (total > 0) {
        tileResourceItems.push({ good: g, ground, carried, total });
      }
    });
  }

  const selectedTransporterSpec = selectedTransporter
    ? TRANSPORTER_SPECS[selectedTransporter.type]
    : null;
  const selectedTransporterOwner = selectedTransporter
    ? gameState.players.find(p => p.id === selectedTransporter.ownerId) || null
    : null;
  const selectedTransporterUsedSpace = selectedTransporter
    ? getTransporterCargoWeight(selectedTransporter)
    : 0;
  const selectedTransporterAvailableSpace = selectedTransporter
    ? Math.max(0, selectedTransporter.capacity - selectedTransporterUsedSpace)
    : 0;
  const selectedTransporterCargoItems: Array<{ good: GoodType; qty: number }> = [];
  if (selectedTransporter) {
    (Object.keys(GOOD_DETAILS) as GoodType[]).forEach(g => {
      const qty = selectedTransporter.cargo?.[g] || 0;
      if (qty > 0) {
        selectedTransporterCargoItems.push({ good: g, qty });
      }
    });
  }

  // Inline Cargo Load/Unload computation for Selected Transporter Legend
  const transporterHex = selectedTransporter
    ? gameState.hexes[selectedTransporter.hexId] || null
    : null;
  const transporterLayout = transporterHex
    ? getHexSideLayout(gameState, transporterHex.id)
    : null;
  const transporterSide = selectedTransporter
    ? getTransporterSide(gameState, selectedTransporter)
    : 0;
  const transporterInteractableSides =
    selectedTransporter && transporterHex && selectedTransporterSpec
      ? selectedTransporterSpec.waterOnly
        ? getInteractableSidesForTransporter(gameState, selectedTransporter)
        : Array.from(getAccessibleSidesOnHex(gameState, transporterHex.id, transporterSide))
      : [0];

  useEffect(() => {
    setSelectedCargoSide(transporterSide);
  }, [selectedTransporter?.id, selectedTransporter?.hexId, transporterSide]);

  const activeCargoSide = transporterInteractableSides.includes(selectedCargoSide)
    ? selectedCargoSide
    : transporterInteractableSides[0] ?? 0;

  const canManageCargoInline = Boolean(
    !isReadOnly &&
      selectedTransporter &&
      selectedTransporter.ownerId === activePlayerId &&
      gameState.phase === 'MOVEMENT' &&
      transporterHex
  );

  const transporterCargoRows: Array<{
    good: GoodType;
    loadedQty: number;
    groundQty: number;
    canLoad: boolean;
    loadReason?: string;
    canUnload: boolean;
    unloadReason?: string;
  }> = [];

  if (canManageCargoInline && selectedTransporter && transporterHex) {
    const bankGoods = getGoodsOnSide(gameState, transporterHex.id, activeCargoSide);
    const targetSideArg = transporterLayout?.isSplit ? activeCargoSide : undefined;
    (Object.keys(GOOD_DETAILS) as GoodType[]).forEach(g => {
      const loadedQty = selectedTransporter.cargo?.[g] || 0;
      const groundQty = bankGoods[g] || 0;
      if (loadedQty > 0 || groundQty > 0) {
        const pickCheck = canPickupGoods(
          gameState,
          selectedTransporter.id,
          g,
          1,
          activePlayerId,
          targetSideArg
        );
        const dropCheck = canDropGoods(
          gameState,
          selectedTransporter.id,
          g,
          1,
          activePlayerId,
          targetSideArg
        );
        transporterCargoRows.push({
          good: g,
          loadedQty,
          groundQty,
          canLoad: pickCheck.valid,
          loadReason: pickCheck.reason,
          canUnload: dropCheck.valid,
          unloadReason: dropCheck.reason,
        });
      }
    });
  }
  const hasInteractiveCargoRows = canManageCargoInline && transporterCargoRows.length > 0;

  const handleConfirmMatchAction = async () => {
    if (!confirmAction || isSubmittingMatchAction) return;
    setIsSubmittingMatchAction(true);
    try {
      if (confirmAction === 'resign') {
        await onResignMatch();
      } else if (confirmAction === 'delete' && onDeleteMatch) {
        await onDeleteMatch();
      }
      setConfirmAction(null);
    } finally {
      setIsSubmittingMatchAction(false);
    }
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRenameMatch || isSavingName) return;
    const trimmed = editedName.trim();
    if (!trimmed || trimmed === gameState.name) {
      setIsEditingName(false);
      return;
    }
    setIsSavingName(true);
    try {
      const ok = await onRenameMatch(trimmed);
      if (ok !== false) {
        setIsEditingName(false);
      }
    } finally {
      setIsSavingName(false);
    }
  };

  const willEndGameOnAdvance =
    gameState.phase === 'WONDER' && !willAdvanceFromWonderRunProduction(gameState);

  const getNextPhaseActionLabel = (phase: Phase) => {
    switch (phase) {
      case 'PRODUCTION':
        return 'Start Movement Phase →';
      case 'MOVEMENT':
        return 'Finish Moves & Enter Building →';
      case 'BUILDING':
        return 'Proceed to Wonder Phase →';
      case 'WONDER':
        return willEndGameOnAdvance
          ? 'Finish Game & Final Score →'
          : 'Complete Round & Produce →';
      case 'COMPLETED':
        return 'Game Over';
    }
  };

  return (
    <>
      {/* 1 & 2. Top HUD Bar + Dynamic Below-Header Overlays (Scoreboard & Road Mode Banner) */}
      <div className="absolute top-0 left-0 right-0 z-30 pointer-events-none flex flex-col">
        <header className="pointer-events-auto bg-slate-950/92 backdrop-blur-md border-b border-slate-800 shadow-md">
          {/* Compact Mobile & Tablet Header (< lg): 2 slim non-wrapping rows + Game Menu */}
          <div className="lg:hidden px-2 py-1 flex flex-col gap-1">
            {/* Row 1: Back, Match Name/Round/Phase, Score Toggle & Menu */}
            <div className="flex items-center justify-between gap-1.5 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <button
                  onClick={onLeaveMatch}
                  aria-label="Return to Lobby"
                  title="Return to Lobby"
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-900 border border-slate-800 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  ← <span className="hidden sm:inline">Lobby</span>
                </button>

                {isEditingName ? (
                  <form onSubmit={handleSaveRename} className="flex items-center gap-1 min-w-0 flex-1">
                    <input
                      type="text"
                      value={editedName}
                      onChange={e => setEditedName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Escape') setIsEditingName(false);
                      }}
                      maxLength={40}
                      autoFocus
                      disabled={isSavingName}
                      className="px-2 py-0.5 text-xs font-bold text-white bg-slate-900 border border-amber-400 rounded-md focus:outline-none min-w-0 flex-1 max-w-[160px]"
                      placeholder="Game name"
                    />
                    <button
                      type="submit"
                      disabled={isSavingName || !editedName.trim()}
                      className="px-1.5 py-0.5 text-[10px] font-bold text-slate-950 bg-amber-400 rounded disabled:opacity-50 shrink-0"
                      title="Save game name"
                    >
                      ✓
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingName(false)}
                      disabled={isSavingName}
                      className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-300 bg-slate-800 rounded shrink-0"
                      title="Cancel rename"
                    >
                      ✕
                    </button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 min-w-0">
                      <h1 className="text-xs font-bold font-serif-title text-white tracking-wide truncate">
                        {gameState.name}
                      </h1>
                      {gameState.isSolitaire && (
                        <span className="text-[9px] font-semibold text-amber-300 bg-amber-950/70 border border-amber-600/60 px-1 rounded shrink-0">
                          Solo
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-slate-400 font-mono-numbers leading-tight">
                      <span>R{gameState.round}/{gameState.maxRounds}</span>
                      <span className="px-1 rounded bg-amber-400 text-slate-950 font-sans font-extrabold text-[8.5px] tracking-wide">
                        {gameState.phase}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {originalMatchId && onReturnToOriginalMatch && (
                  <button
                    onClick={onReturnToOriginalMatch}
                    className="px-2 py-1 rounded-lg text-[10px] font-bold text-amber-300 bg-amber-950/90 border border-amber-600 animate-pulse whitespace-nowrap"
                    title="Return to your main game match"
                  >
                    ↩️ Match
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowMobileScores(prev => !prev)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-colors flex items-center gap-1 whitespace-nowrap ${
                    showMobileScores
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-slate-900 text-amber-300 border-slate-700 hover:bg-slate-800'
                  }`}
                  title="Show Leaderboard & Player VP"
                >
                  <span>🏆</span>
                  <span>{activePlayer ? `${activePlayer.score}` : 'VP'}</span>
                </button>

                <div ref={mobileMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setShowMobileMenu(prev => !prev)}
                    aria-haspopup="menu"
                    aria-expanded={showMobileMenu}
                    aria-label="Open Game Menu"
                    className={`px-2 py-1 rounded-lg text-xs font-bold border transition-colors flex items-center gap-1 whitespace-nowrap ${
                      showMobileMenu
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-slate-900 text-slate-200 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    <span>☰</span>
                    <span className="hidden sm:inline text-[11px]">Menu</span>
                  </button>

                  {showMobileMenu && (
                    <div
                      role="menu"
                      aria-label="Game Menu"
                      className="absolute right-0 top-full mt-1.5 z-50 w-64 max-w-[calc(100vw-1rem)] py-1.5 rounded-xl bg-slate-900/98 backdrop-blur-md border border-slate-700 shadow-2xl divide-y divide-slate-800/80"
                    >
                      {/* Match Info & Rename */}
                      <div className="px-3 py-1.5 flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-slate-400 font-mono">
                            Code: <strong className="text-amber-200">{gameState.id}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={handleCopyGameCode}
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-amber-200 border border-slate-700"
                          >
                            {copiedCode ? 'Copied ✓' : '📋 Copy'}
                          </button>
                        </div>
                        {!isReadOnly && onRenameMatch && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowMobileMenu(false);
                              setEditedName(gameState.name);
                              setIsEditingName(true);
                            }}
                            className="w-full py-1.5 text-left text-xs font-semibold text-slate-200 hover:text-white flex items-center gap-2"
                          >
                            <span>✏️</span>
                            <span>Rename Match</span>
                          </button>
                        )}
                      </div>

                      {/* Navigation & References */}
                      <div className="py-1">
                        {onOpenSolitaire && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowMobileMenu(false);
                              onOpenSolitaire();
                            }}
                            className="w-full px-3 py-1.5 text-left text-xs font-bold text-amber-300 hover:bg-slate-800 flex items-center gap-2"
                          >
                            <span>🗺️</span>
                            <span>Scenarios &amp; Maps</span>
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMobileMenu(false);
                            onOpenPlayerAid();
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs font-semibold text-amber-200 hover:bg-slate-800 flex items-center gap-2"
                        >
                          <span>📋</span>
                          <span>Player Aid (Tech &amp; Builds)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMobileMenu(false);
                            onOpenTutorial();
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs font-semibold text-amber-200 hover:bg-slate-800 flex items-center gap-2"
                        >
                          <span>🎓</span>
                          <span>Interactive Tutorial</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMobileMenu(false);
                            onOpenAlmanac();
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-2"
                        >
                          <span>📖</span>
                          <span>Game Rules &amp; Almanac</span>
                        </button>
                      </div>

                      {/* Audio & Match State */}
                      <div className="py-1">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onToggleSound();
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center justify-between"
                        >
                          <span className="flex items-center gap-2">
                            <span>{soundEnabled ? '🔔' : '🔕'}</span>
                            <span>Sound Effects</span>
                          </span>
                          <span className="text-[10px] font-bold text-amber-300">
                            {soundEnabled ? 'ON' : 'OFF'}
                          </span>
                        </button>

                        {isObserving ? (
                          <div className="px-3 py-1.5 text-xs font-semibold text-sky-300 flex items-center gap-2">
                            <span>👁️</span>
                            <span>Observing (Read-Only)</span>
                          </div>
                        ) : activePlayer?.resigned ? (
                          <div className="px-3 py-1.5 text-xs font-semibold text-rose-300 flex items-center gap-2">
                            <span>🏳️</span>
                            <span>Resigned (View-Only)</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowMobileMenu(false);
                              setConfirmAction('resign');
                            }}
                            className="w-full px-3 py-1.5 text-left text-xs font-semibold text-rose-300 hover:bg-rose-950/50 flex items-center gap-2"
                          >
                            <span>🏳️</span>
                            <span>Resign Match</span>
                          </button>
                        )}

                        {canDeleteMatch && onDeleteMatch && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowMobileMenu(false);
                              setConfirmAction('delete');
                            }}
                            className="w-full px-3 py-1.5 text-left text-xs font-semibold text-red-300 hover:bg-red-950/50 flex items-center gap-2"
                          >
                            <span>🗑️</span>
                            <span>Delete Match</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Row 2: High-Frequency Quick Board Tools (single non-wrapping row) */}
            <div className="flex items-center justify-between gap-1 overflow-x-auto no-scrollbar pt-1 border-t border-slate-800/80">
              <div className="flex items-center gap-1 shrink-0">
                <button
                  disabled={isReadOnly || historyCount === 0}
                  onClick={onUndo}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors flex items-center gap-1 border whitespace-nowrap ${
                    !isReadOnly && historyCount > 0
                      ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 border-amber-300'
                      : 'bg-slate-900 text-slate-600 border-slate-800 cursor-not-allowed'
                  }`}
                  title={isReadOnly ? 'Read-only mode' : 'Undo Last Move'}
                >
                  <span>⤺</span>
                  <span className="hidden sm:inline">Undo</span>
                  {historyCount > 0 && (
                    <span className="text-[9px] font-mono font-extrabold bg-slate-950 text-amber-300 px-1 rounded-full">
                      {historyCount}
                    </span>
                  )}
                </button>

                <button
                  disabled={isReadOnly || redoCount === 0}
                  onClick={onRedo}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors flex items-center gap-1 border whitespace-nowrap ${
                    !isReadOnly && redoCount > 0
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                      : 'bg-slate-900 text-slate-600 border-slate-800 cursor-not-allowed'
                  }`}
                  title={isReadOnly ? 'Read-only mode' : 'Redo Reverted Move'}
                >
                  <span>⤻</span>
                  <span className="hidden sm:inline">Redo</span>
                </button>

                <button
                  onClick={onOpenHistory}
                  className="px-2 py-1 rounded-md text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-900 border border-slate-800 hover:bg-slate-800 transition-colors flex items-center gap-1 whitespace-nowrap"
                  title="Move Memory & Log"
                >
                  <span>⏳</span>
                  <span className="hidden sm:inline">Memory</span>
                </button>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {!isObserving && activePlayerId && onToggleNoteMode && (
                  <div className="inline-flex items-center rounded-md overflow-hidden border border-slate-700/80 shrink-0">
                    <button
                      type="button"
                      onClick={onToggleNoteMode}
                      className={`px-2 py-1 text-[11px] font-bold transition-colors flex items-center gap-1 whitespace-nowrap ${
                        noteMode
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-slate-900 text-amber-200 hover:bg-slate-800'
                      }`}
                      title="Private Map Planning Notes"
                    >
                      <span>📝</span>
                      <span className="hidden sm:inline">Notes</span>
                      {mapNotesCount > 0 && (
                        <span
                          className={`text-[9px] font-mono font-extrabold px-1 rounded-full ${
                            noteMode ? 'bg-slate-950 text-amber-300' : 'bg-amber-400 text-slate-950'
                          }`}
                        >
                          {mapNotesCount}
                        </span>
                      )}
                    </button>
                    {mapNotesCount > 0 && onToggleShowMapNotes && (
                      <button
                        type="button"
                        onClick={onToggleShowMapNotes}
                        className={`px-1.5 py-1 text-[10px] border-l border-slate-700/80 transition-colors ${
                          showMapNotes
                            ? 'bg-slate-900 text-slate-300 hover:text-white'
                            : 'bg-slate-950 text-slate-500 hover:text-amber-300'
                        }`}
                        title={showMapNotes ? 'Hide map notes' : 'Show map notes'}
                        aria-label={showMapNotes ? 'Hide map notes' : 'Show map notes'}
                      >
                        {showMapNotes ? '👁️' : '🙈'}
                      </button>
                    )}
                  </div>
                )}

                {isSoloGame && onOpenBookmarks && (
                  <button
                    onClick={onOpenBookmarks}
                    className="px-2 py-1 rounded-md text-[11px] font-bold text-amber-200 hover:text-white bg-amber-950/50 border border-amber-600/70 hover:bg-amber-900/60 transition-colors flex items-center gap-1 whitespace-nowrap"
                    title="Solo Game Bookmarks"
                  >
                    <span>🔖</span>
                    <span className="hidden sm:inline">Bookmarks</span>
                    {bookmarkCount > 0 && (
                      <span className="text-[9px] font-mono font-extrabold bg-amber-400 text-slate-950 px-1 rounded-full">
                        {bookmarkCount}
                      </span>
                    )}
                  </button>
                )}

                <button
                  onClick={onOpenWonder}
                  className="px-2 py-1 rounded-md text-[11px] font-bold text-amber-300 hover:text-amber-200 bg-amber-950/40 border border-amber-700/60 hover:bg-amber-900/40 transition-colors flex items-center gap-1 whitespace-nowrap"
                  title="Wonder Stepped Pyramid"
                >
                  <span>🏛️</span>
                  <span className="hidden sm:inline">Wonder</span>
                </button>
              </div>
            </div>
          </div>

          {/* Full Desktop Header (>= lg) */}
          <div className="hidden lg:flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-5 py-2">
            {/* Left: Back, Match Controls & Game Info */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                onClick={onLeaveMatch}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 border border-slate-800 hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                ← Lobby
              </button>
              {isObserving ? (
                <span className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-sky-300 bg-sky-950/50 border border-sky-700/70 whitespace-nowrap">
                  <span>👁️</span>
                  <span>Observing</span>
                </span>
              ) : activePlayer?.resigned ? (
                <span className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-rose-300 bg-rose-950/50 border border-rose-800/70 whitespace-nowrap">
                  <span>🏳️</span>
                  <span>Resigned</span>
                </span>
              ) : (
                <button
                  onClick={() => setConfirmAction('resign')}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-rose-300 hover:text-white bg-rose-950/50 border border-rose-800/70 hover:bg-rose-900/70 transition-colors whitespace-nowrap"
                  title={
                    willResignRemoveMatch
                      ? 'Resign and remove match (you are the only active player)'
                      : 'Resign from this match'
                  }
                >
                  <span>🏳️</span>
                  <span>Resign</span>
                </button>
              )}
              {canDeleteMatch && onDeleteMatch && (
                <button
                  onClick={() => setConfirmAction('delete')}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-red-300 hover:text-white bg-red-950/50 border border-red-800/70 hover:bg-red-900/70 transition-colors whitespace-nowrap"
                  title="Delete this match permanently (Match Starter only)"
                >
                  <span>🗑️</span>
                  <span>Delete</span>
                </button>
              )}
              {originalMatchId && onReturnToOriginalMatch && (
                <button
                  onClick={onReturnToOriginalMatch}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-amber-300 hover:text-white bg-amber-950/90 border border-amber-600 hover:bg-amber-900 transition-all shadow-md animate-pulse whitespace-nowrap"
                  title="Return to your main game match"
                >
                  <span>↩️</span>
                  <span>Return to Match</span>
                </button>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  {isEditingName ? (
                    <form onSubmit={handleSaveRename} className="flex items-center gap-1">
                      <input
                        type="text"
                        value={editedName}
                        onChange={e => setEditedName(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Escape') {
                            setIsEditingName(false);
                          }
                        }}
                        maxLength={40}
                        autoFocus
                        disabled={isSavingName}
                        className="px-2 py-0.5 text-xs font-bold text-white bg-slate-900 border border-amber-400 rounded-md focus:outline-none w-44"
                        placeholder="Game name"
                      />
                      <button
                        type="submit"
                        disabled={isSavingName || !editedName.trim()}
                        className="px-1.5 py-0.5 text-[10px] font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded disabled:opacity-50"
                        title="Save game name"
                      >
                        ✓
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingName(false)}
                        disabled={isSavingName}
                        className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-300 hover:text-white bg-slate-800 rounded"
                        title="Cancel rename"
                      >
                        ✕
                      </button>
                    </form>
                  ) : (
                    <>
                      <h1 className="text-sm font-bold font-serif-title text-white tracking-wide truncate max-w-[200px]">
                        {gameState.name}
                      </h1>
                      {!isReadOnly && onRenameMatch && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditedName(gameState.name);
                            setIsEditingName(true);
                          }}
                          className="text-[11px] text-slate-400 hover:text-amber-300 transition-colors px-0.5"
                          title="Name / rename this game"
                        >
                          ✏️
                        </button>
                      )}
                    </>
                  )}
                  {gameState.isSolitaire && (
                    <span
                      className="text-[10px] font-semibold text-amber-300 bg-amber-950/70 border border-amber-600/60 px-1.5 rounded shrink-0"
                      title="Solo game: strictly 1 human player only (zero bots)"
                    >
                      Solo
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-mono-numbers">
                  <span>R{gameState.round}/{gameState.maxRounds}</span>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={handleCopyGameCode}
                    className="inline-flex items-center gap-1 px-1.5 rounded bg-slate-900 border border-slate-700 hover:border-amber-400/70 text-amber-200 font-mono text-[10px] transition-colors"
                    title="Copy 8-digit hex Game Code to share"
                  >
                    <span className="text-slate-400">Code:</span>
                    <span className="font-bold tracking-wider">{gameState.id}</span>
                    <span>{copiedCode ? '✓' : '📋'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Center: Phase Tracker */}
            <div className="flex items-center gap-1 p-0.5 bg-slate-900/90 border border-slate-800 rounded-xl shrink-0">
              {(['PRODUCTION', 'MOVEMENT', 'BUILDING', 'WONDER'] as Phase[]).map((p, idx) => {
                const isActive = gameState.phase === p;
                return (
                  <span
                    key={p}
                    className={`px-2.5 py-1 text-[10px] font-bold rounded-lg transition-all whitespace-nowrap ${
                      isActive
                        ? 'bg-amber-400 text-slate-950 shadow'
                        : 'text-slate-400 bg-transparent'
                    }`}
                  >
                    {idx + 1}. {p}
                  </span>
                );
              })}
              {gameState.phase === 'COMPLETED' && (
                <span className="px-2.5 py-1 text-[10px] font-extrabold rounded-lg bg-emerald-400 text-slate-950 shadow whitespace-nowrap">
                  🏆 COMPLETED
                </span>
              )}
            </div>

            {/* Right: Menu Buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                disabled={isReadOnly || historyCount === 0}
                onClick={onUndo}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 border whitespace-nowrap ${
                  !isReadOnly && historyCount > 0
                    ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 border-amber-300 shadow'
                    : 'bg-slate-900 text-slate-600 border-slate-800 cursor-not-allowed'
                }`}
                title={isReadOnly ? 'Read-only mode' : 'Undo Last Move (Ctrl+Z)'}
              >
                <span>⤺</span>
                <span>Undo</span>
                {historyCount > 0 && (
                  <span className="text-[9px] font-mono font-extrabold bg-slate-950 text-amber-300 px-1 rounded-full">
                    {historyCount}
                  </span>
                )}
              </button>

              <button
                disabled={isReadOnly || redoCount === 0}
                onClick={onRedo}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 border whitespace-nowrap ${
                  !isReadOnly && redoCount > 0
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700 shadow'
                    : 'bg-slate-900 text-slate-600 border-slate-800 cursor-not-allowed'
                }`}
                title={isReadOnly ? 'Read-only mode' : 'Redo Reverted Move (Ctrl+Y)'}
              >
                <span>Redo</span>
                <span>⤻</span>
              </button>

              <button
                onClick={onOpenHistory}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 border border-slate-800 hover:bg-slate-800 transition-colors flex items-center gap-1 whitespace-nowrap"
                title="Open Full Move Memory & Time Machine Drawer"
              >
                <span>⏳</span>
                <span>Memory</span>
              </button>

              {isSoloGame && onOpenBookmarks && (
                <button
                  onClick={onOpenBookmarks}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-amber-200 hover:text-white bg-amber-950/50 border border-amber-600/70 hover:bg-amber-900/60 transition-colors flex items-center gap-1 whitespace-nowrap shadow-sm"
                  title="Save exact solo game states as bookmarks and return anytime"
                >
                  <span>🔖</span>
                  <span>Bookmarks</span>
                  {bookmarkCount > 0 && (
                    <span className="text-[9px] font-mono font-extrabold bg-amber-400 text-slate-950 px-1 rounded-full">
                      {bookmarkCount}
                    </span>
                  )}
                </button>
              )}

              {!isObserving && activePlayerId && onToggleNoteMode && (
                <div className="inline-flex items-center rounded-lg overflow-hidden border border-slate-700/80 shadow-sm shrink-0">
                  <button
                    type="button"
                    onClick={onToggleNoteMode}
                    className={`px-2.5 py-1.5 text-xs font-bold transition-colors flex items-center gap-1 whitespace-nowrap ${
                      noteMode
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-900 text-amber-200 hover:text-white hover:bg-slate-800'
                    }`}
                    title="Add private planning notes anywhere on the map (hidden from other players)"
                  >
                    <span>📝</span>
                    <span>Notes</span>
                    {mapNotesCount > 0 && (
                      <span
                        className={`text-[9px] font-mono font-extrabold px-1 rounded-full ${
                          noteMode
                            ? 'bg-slate-950 text-amber-300'
                            : 'bg-amber-400 text-slate-950'
                        }`}
                      >
                        {mapNotesCount}
                      </span>
                    )}
                  </button>
                  {mapNotesCount > 0 && onToggleShowMapNotes && (
                    <button
                      type="button"
                      onClick={onToggleShowMapNotes}
                      className={`px-1.5 py-1.5 text-[11px] border-l border-slate-700/80 transition-colors ${
                        showMapNotes
                          ? 'bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800'
                          : 'bg-slate-950 text-slate-500 hover:text-amber-300 hover:bg-slate-800'
                      }`}
                      title={showMapNotes ? 'Hide map notes' : 'Show map notes'}
                      aria-label={showMapNotes ? 'Hide map notes' : 'Show map notes'}
                    >
                      {showMapNotes ? '👁️' : '🙈'}
                    </button>
                  )}
                </div>
              )}

              {onOpenSolitaire && (
                <button
                  onClick={onOpenSolitaire}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-amber-300 hover:text-white bg-amber-950/40 border border-amber-600/70 hover:bg-amber-900/60 transition-colors flex items-center gap-1 whitespace-nowrap shadow-sm"
                  title="Scenarios: 1-Player Solo, Splotter Scenario Book PDF, 1–2 Player Maps & Multiplayer"
                >
                  <span>🗺️</span>
                  <span>Scenarios</span>
                </button>
              )}

              <LearningRefsMenu
                variant="hud"
                onOpenPlayerAid={onOpenPlayerAid}
                onOpenTutorial={onOpenTutorial}
                onOpenGameRules={onOpenAlmanac}
              />

              <button
                onClick={onOpenWonder}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-amber-400 hover:text-amber-300 bg-amber-950/40 border border-amber-900/50 hover:bg-amber-900/40 transition-colors flex items-center gap-1 whitespace-nowrap"
                title="Wonder Stepped Pyramid"
              >
                <span>🏛️</span>
                <span>Wonder</span>
              </button>

              <button
                onClick={onToggleSound}
                className="w-8 h-8 rounded-lg text-slate-300 hover:text-white bg-slate-900 border border-slate-800 flex items-center justify-center text-xs shrink-0"
                title={soundEnabled ? 'Mute Audio' : 'Unmute Audio'}
              >
                {soundEnabled ? '🔔' : '🔕'}
              </button>
            </div>
          </div>
        </header>

        {/* Below-Header Floating Row: Scoreboard (Left) & Road Building Banner (Center) */}
        <div className="relative px-2 sm:px-4 pt-2 flex flex-col sm:flex-row items-start gap-2 pointer-events-none">
          {/* 2. Left Overlay: Scoreboard (Desktop fixed; Mobile collapsible) */}
          <div
            className={`pointer-events-auto ${
              showMobileScores ? 'flex' : 'hidden lg:flex'
            } flex-col gap-2 p-2.5 sm:p-3 bg-slate-950/92 backdrop-blur-md border border-slate-800 rounded-2xl shadow-xl w-full sm:w-64 lg:w-60 max-h-[42dvh] overflow-y-auto shrink-0`}
          >
            <div className="flex items-center justify-between px-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {gameState.isSolitaire ? 'Solo Score · 1 Player' : 'Leaderboard & VP'}
              </p>
              <button
                type="button"
                onClick={() => setShowMobileScores(false)}
                className="lg:hidden w-6 h-6 rounded text-slate-400 hover:text-white hover:bg-slate-800 flex items-center justify-center text-xs"
                aria-label="Close Scores"
              >
                ✕
              </button>
            </div>
            <div className="flex flex-col gap-1.5">
              {(gameState.isSolitaire ? gameState.players.slice(0, 1) : gameState.players).map(p => {
                const isMe = p.id === activePlayerId;
                return (
                  <div
                    key={p.id}
                    className={`p-2 rounded-xl flex items-center justify-between border transition-all ${
                      p.resigned
                        ? 'bg-slate-950/40 border-slate-800/40 opacity-55'
                        : isMe
                        ? 'bg-slate-900/90 border-amber-500/50 shadow'
                        : 'bg-slate-950/50 border-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      <div className="truncate">
                        <p className="text-xs font-bold text-white truncate">
                          {p.name} {isMe && '(You)'}
                        </p>
                        {p.resigned ? (
                          <p className="text-[9px] text-rose-400 font-mono">Resigned</p>
                        ) : (
                          p.isAI && (
                            <p className="text-[9px] text-emerald-400/80 font-mono">
                              {getBotProfile(p.aiProfileId).difficulty} AI · {getBotProfile(p.aiProfileId).focus}
                            </p>
                          )
                        )}
                      </div>
                    </div>
                    <span className="text-sm font-extrabold font-mono text-amber-400 shrink-0 ml-2">
                      {p.score} VP
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Road & Bridge Building Mode Banner (automatically clears multi-row header) */}
          {buildMode === 'road' && (
            <div className="pointer-events-auto mx-auto max-w-full px-3 sm:px-4 py-2 bg-slate-900/95 border border-amber-400/80 rounded-xl shadow-2xl backdrop-blur-md flex items-center gap-2.5">
              <span className="text-xl sm:text-2xl animate-pulse shrink-0">🛣️</span>
              <div className="text-xs min-w-0">
                <p className="font-bold text-amber-300">Road &amp; Bridge Building Mode</p>
                <p className="text-slate-300 leading-snug">
                  Tap 🛣️ Road (1 Stone — land border or riverbank) or 🌉 Bridge (1 Stone — cross river)
                </p>
              </div>
            </div>
          )}

          {/* Private Map Notes Placement Mode Banner */}
          {noteMode && !isObserving && onToggleNoteMode && (
            <div className="pointer-events-auto mx-auto max-w-full px-3 sm:px-4 py-2 bg-slate-900/95 border border-amber-400/80 rounded-xl shadow-2xl backdrop-blur-md flex flex-wrap items-center gap-2.5">
              <span className="text-lg sm:text-xl shrink-0">📝</span>
              <div className="text-xs min-w-0">
                <p className="font-bold text-amber-300 flex items-center gap-1.5">
                  <span>Private Map Notes</span>
                  <span className="text-[9px] font-semibold px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 border border-slate-700">
                    🔒 Hidden from other players
                  </span>
                </p>
                <p className="text-slate-300 leading-snug">
                  Tap anywhere on the map to add a note · Click any note to edit/delete, or drag to move
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleNoteMode}
                className="ml-auto px-2.5 py-1 rounded-lg text-[11px] font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 transition-colors shrink-0"
              >
                Done
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 3 & 4. Lower-Left Tile Legend, Lower-Right Transporter Legend, and Bottom Action Buttons */}
      <div className="absolute inset-x-0 bottom-0 z-30 pointer-events-none flex flex-col gap-1 p-1.5 sm:p-2.5 lg:block lg:p-0">
        {/* Lower Corner Legends Row (stacked directly above action buttons below lg; true bottom corners on lg+) */}
        <div className="flex items-end justify-between gap-1.5 w-full lg:block">
          {/* Selected Tile Legend — Lower Left */}
          <section
            aria-label="Selected Tile Legend"
            className={`pointer-events-auto lg:absolute lg:bottom-2.5 lg:left-2.5 min-w-[92px] ${
              hasInteractiveCargoRows && !isUnitLegendCollapsed
                ? 'max-w-[43%] sm:max-w-[180px]'
                : 'max-w-[46%] lg:max-w-[180px]'
            } px-1.5 py-1 sm:px-2 sm:py-1.5 bg-slate-950/84 backdrop-blur-sm border border-slate-800/85 rounded-lg shadow-lg text-slate-200 leading-tight`}
          >
            <div className="flex items-center justify-between gap-1 pb-0.5 border-b border-slate-800/80">
              <span className="text-[8.5px] sm:text-[9px] font-bold uppercase tracking-wider text-slate-400 shrink-0">
                Tile
              </span>
              {selectedHex && selectedTerrain ? (
                <span className="text-[9.5px] sm:text-[10px] font-semibold text-sky-300 flex items-center gap-0.5 truncate">
                  <span className="shrink-0">{selectedTerrain.icon}</span>
                  <span className="truncate">{selectedTerrain.name}</span>
                </span>
              ) : (
                <span className="text-[9.5px] sm:text-[10px] text-slate-500 truncate">None</span>
              )}
            </div>

            {selectedHex && selectedTerrain && (
              <div className="mt-0.5 sm:mt-1 space-y-0.5 text-[9.5px] sm:text-[10px]">
                {/* Building */}
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[8.5px] sm:text-[9px] text-slate-400 shrink-0">Bldg</span>
                  {selectedHex.building && selectedBuildingSpec ? (
                    <span className="font-semibold text-white flex items-center gap-0.5 truncate">
                      {selectedBuildingOwner && (
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: selectedBuildingOwner.color }}
                        />
                      )}
                      <span className="shrink-0">{selectedBuildingSpec.icon}</span>
                      <span className="truncate">{selectedBuildingSpec.name}</span>
                    </span>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </div>

                {selectedHex.building?.type === 'mine' && selectedHex.building.minePool && (
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[8.5px] sm:text-[9px] text-slate-400 shrink-0">
                      {selectedHex.building.mineVariant === 'enlarged'
                        ? 'Enl'
                        : selectedHex.building.mineVariant === 'specialized'
                        ? 'Spec'
                        : 'Pool'}
                    </span>
                    <span className="font-mono text-[9px] text-amber-300 truncate">
                      ✨{selectedHex.building.minePool.gold || 0} · ⚙️{selectedHex.building.minePool.iron || 0}
                    </span>
                  </div>
                )}

                {/* Itemized Resources on Tile (Ground + On Transporters) */}
                <div className="pt-0.5 border-t border-slate-800/70">
                  {tileResourceItems.length === 0 ? (
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[8.5px] sm:text-[9px] text-slate-400">Res</span>
                      <span className="text-slate-500">None</span>
                    </div>
                  ) : (
                    <ul className="space-y-0.5 max-h-[60px] sm:max-h-24 overflow-y-auto pr-0.5">
                      {tileResourceItems.map(item => {
                        const detail = GOOD_DETAILS[item.good];
                        const tag =
                          item.ground > 0 && item.carried > 0
                            ? `${item.ground}+${item.carried}c`
                            : item.carried > 0
                            ? 'c'
                            : '';
                        return (
                          <li
                            key={item.good}
                            className="flex items-center justify-between gap-1 text-[9.5px] sm:text-[10px]"
                          >
                            <span className="flex items-center gap-0.5 min-w-0 truncate text-slate-200">
                              <span className="shrink-0">{detail.icon}</span>
                              <span className="truncate">{detail.name}</span>
                            </span>
                            <span className="flex items-center gap-1 shrink-0 font-mono">
                              {tag && <span className="text-[8px] text-slate-400">({tag})</span>}
                              <span className="font-bold text-amber-300">{item.total}</span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Selected Transporter Legend — Lower Right (compact on mobile with collapse toggle) */}
          <section
            aria-label="Selected Transporter Legend"
            className={`pointer-events-auto lg:absolute lg:bottom-2.5 lg:right-2.5 min-w-[100px] ${
              !isUnitLegendCollapsed && hasInteractiveCargoRows
                ? 'max-w-[54%] sm:max-w-[218px] lg:max-w-[236px]'
                : 'max-w-[48%] sm:max-w-[184px] lg:max-w-[184px]'
            } px-1.5 py-1 sm:px-2 sm:py-1.5 bg-slate-950/86 backdrop-blur-sm border border-slate-800/85 rounded-lg shadow-lg text-slate-200 leading-tight`}
          >
            <div
              className={`flex items-center justify-between gap-1 ${
                !isUnitLegendCollapsed && selectedTransporter ? 'pb-0.5 border-b border-slate-800/80' : ''
              }`}
            >
              <span className="text-[8.5px] sm:text-[9px] font-bold uppercase tracking-wider text-slate-400 shrink-0">
                Unit
              </span>
              {selectedTransporter && selectedTransporterSpec ? (
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[9.5px] sm:text-[10px] font-semibold text-amber-300 flex items-center gap-0.5 truncate">
                    {selectedTransporterOwner && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: selectedTransporterOwner.color }}
                      />
                    )}
                    <span className="shrink-0">{selectedTransporterSpec.icon}</span>
                    <span className="truncate">{selectedTransporterSpec.name}</span>
                  </span>
                  {isUnitLegendCollapsed && (
                    <span className="text-[8.5px] font-mono tabular-nums text-sky-300 shrink-0">
                      M{selectedTransporter.movesLeft}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsUnitLegendCollapsed(prev => !prev)}
                    aria-label={isUnitLegendCollapsed ? 'Expand unit legend' : 'Collapse unit legend'}
                    title={isUnitLegendCollapsed ? 'Expand unit panel' : 'Compact unit panel'}
                    className="w-4 h-4 rounded text-[9px] leading-none flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
                  >
                    {isUnitLegendCollapsed ? '▴' : '▾'}
                  </button>
                </div>
              ) : (
                <span className="text-[9.5px] sm:text-[10px] text-slate-500 truncate">None</span>
              )}
            </div>

            {!isUnitLegendCollapsed && selectedTransporter && selectedTransporterSpec && (
              <div className="mt-0.5 sm:mt-1 space-y-0.5 sm:space-y-1 text-[9.5px] sm:text-[10px]">
                {/* Available Space & Moves Left */}
                <div className="flex items-center justify-between gap-1.5 font-mono tabular-nums text-[9px] sm:text-[10px]">
                  <span className="text-slate-400 whitespace-nowrap">
                    Spc{' '}
                    <strong className="text-emerald-300">{selectedTransporterAvailableSpace}</strong>
                    <span className="text-slate-500">/{selectedTransporter.capacity}</span>
                  </span>
                  <span className="text-slate-400 whitespace-nowrap">
                    Mov{' '}
                    <strong
                      className={
                        selectedTransporter.movesLeft <= 0 && gameState.phase === 'MOVEMENT'
                          ? 'text-rose-400'
                          : 'text-sky-300'
                      }
                    >
                      {selectedTransporter.movesLeft}
                    </strong>
                    <span className="text-slate-500">/{selectedTransporter.maxMoves}</span>
                  </span>
                </div>

                {/* Split-River Bank Switcher (only when unit can access >1 bank during Movement) */}
                {canManageCargoInline &&
                  transporterLayout?.isSplit &&
                  transporterInteractableSides.length > 1 && (
                    <div className="flex flex-wrap items-center gap-0.5 pt-0.5 border-t border-slate-800/70">
                      <span className="text-[8.5px] text-slate-400 mr-0.5">Bank</span>
                      {transporterInteractableSides.map(s => {
                        const reg = transporterLayout.sides[s];
                        const shortLabel = reg?.compassLabel?.replace(' Bank', '') || `S${s + 1}`;
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setSelectedCargoSide(s);
                            }}
                            className={`px-1 py-0.5 rounded text-[8.5px] font-semibold border transition-colors ${
                              activeCargoSide === s
                                ? 'bg-sky-400 text-slate-950 border-sky-300'
                                : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                            }`}
                          >
                            {shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}

                {/* Itemized Cargo & Inline Load/Unload Controls */}
                <div className="pt-0.5 border-t border-slate-800/70">
                  {hasInteractiveCargoRows ? (
                    <div className="space-y-0.5">
                      <div className="hidden sm:flex items-center justify-between gap-1 text-[8px] text-slate-500 pb-0.5">
                        <span>Item</span>
                        <span className="flex items-center gap-2 shrink-0">
                          <span className="font-mono">On/Tile</span>
                          <span className="w-[44px] text-center">−/+</span>
                        </span>
                      </div>
                      <ul className="space-y-0.5 max-h-[68px] sm:max-h-28 overflow-y-auto pr-0.5">
                        {transporterCargoRows.map(row => {
                          const detail = GOOD_DETAILS[row.good];
                          const targetSideArg = transporterLayout?.isSplit
                            ? activeCargoSide
                            : undefined;
                          return (
                            <li
                              key={row.good}
                              className="flex items-center justify-between gap-1 text-[9.5px] sm:text-[10px]"
                            >
                              <span
                                className="flex items-center gap-0.5 min-w-0 truncate text-slate-200"
                                title={
                                  row.good === 'goose'
                                    ? `${detail.name} (0 capacity)`
                                    : detail.name
                                }
                              >
                                <span className="shrink-0">{detail.icon}</span>
                                <span className="truncate">{detail.name}</span>
                              </span>
                              <span className="flex items-center gap-1 shrink-0">
                                <span className="font-mono tabular-nums text-[9px] sm:text-[10px] whitespace-nowrap">
                                  <span
                                    className={
                                      row.loadedQty > 0
                                        ? 'font-bold text-amber-300'
                                        : 'text-slate-500'
                                    }
                                    title={`${row.loadedQty} on unit`}
                                  >
                                    {row.loadedQty}
                                  </span>
                                  <span className="text-slate-600">/</span>
                                  <span
                                    className={
                                      row.groundQty > 0
                                        ? 'text-emerald-300'
                                        : 'text-slate-600'
                                    }
                                    title={`${row.groundQty} on tile`}
                                  >
                                    {row.groundQty}
                                  </span>
                                </span>
                                <span className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={!row.canUnload}
                                    aria-label={`Unload 1 ${detail.name}`}
                                    title={
                                      row.canUnload
                                        ? `Unload 1 ${detail.name} to tile`
                                        : row.unloadReason || 'Cannot unload'
                                    }
                                    onClick={e => {
                                      e.stopPropagation();
                                      onDropGoods(
                                        selectedTransporter.id,
                                        row.good,
                                        1,
                                        targetSideArg
                                      );
                                    }}
                                    className={`w-5 h-5 rounded flex items-center justify-center text-[11px] font-bold leading-none border transition-colors ${
                                      row.canUnload
                                        ? 'bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border-amber-500/50 active:scale-95'
                                        : 'bg-slate-900/60 text-slate-600 border-slate-800 cursor-not-allowed'
                                    }`}
                                  >
                                    −
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!row.canLoad}
                                    aria-label={`Load 1 ${detail.name}`}
                                    title={
                                      row.canLoad
                                        ? `Load 1 ${detail.name} onto unit`
                                        : row.loadReason || 'Cannot load'
                                    }
                                    onClick={e => {
                                      e.stopPropagation();
                                      onPickupGoods(
                                        selectedTransporter.id,
                                        row.good,
                                        1,
                                        targetSideArg
                                      );
                                    }}
                                    className={`w-5 h-5 rounded flex items-center justify-center text-[11px] font-bold leading-none border transition-colors ${
                                      row.canLoad
                                        ? 'bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border-emerald-500/50 active:scale-95'
                                        : 'bg-slate-900/60 text-slate-600 border-slate-800 cursor-not-allowed'
                                    }`}
                                  >
                                    +
                                  </button>
                                </span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : selectedTransporterCargoItems.length === 0 ? (
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[8.5px] sm:text-[9px] text-slate-400">Cargo</span>
                      <span className="text-slate-500">Empty</span>
                    </div>
                  ) : (
                    <ul className="space-y-0.5 max-h-[60px] sm:max-h-24 overflow-y-auto pr-0.5">
                      {selectedTransporterCargoItems.map(item => {
                        const detail = GOOD_DETAILS[item.good];
                        return (
                          <li
                            key={item.good}
                            className="flex items-center justify-between gap-1 text-[9.5px] sm:text-[10px]"
                          >
                            <span className="flex items-center gap-0.5 min-w-0 truncate text-slate-200">
                              <span className="shrink-0">{detail.icon}</span>
                              <span className="truncate">{detail.name}</span>
                            </span>
                            <span className="font-bold font-mono tabular-nums text-amber-300 shrink-0">
                              {item.qty}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Bottom Floating Stage Advancement & Action Buttons */}
        <div className="relative z-30 lg:absolute lg:bottom-3 lg:left-1/2 lg:-translate-x-1/2 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 w-full lg:w-auto lg:max-w-[calc(100vw-30rem)]">

          {!isReadOnly && gameState.phase === 'PRODUCTION' && hasResearchAvailable && onOpenResearch && (
            <button
              onClick={onOpenResearch}
              className="pointer-events-auto px-3 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs font-extrabold text-slate-950 bg-sky-400 hover:bg-sky-300 border border-sky-300 rounded-xl transition-colors shadow-lg whitespace-nowrap animate-pulse"
            >
              🧪 Research &amp; Upgrades
            </button>
          )}

          {!isReadOnly && gameState.phase === 'BUILDING' && selectedTransporter && (
            <>
              <button
                onClick={onOpenBuildMenu}
                className="pointer-events-auto px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl transition-colors shadow-lg whitespace-nowrap"
              >
                🏗️ Build Workshop
              </button>
              <button
                onClick={onToggleBuildRoad}
                className={`pointer-events-auto px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold rounded-xl transition-colors border shadow-lg whitespace-nowrap ${
                  buildMode === 'road'
                    ? 'bg-amber-500 text-slate-950 border-amber-300 animate-pulse'
                    : 'bg-slate-900/95 text-slate-100 border-slate-700 hover:bg-slate-800'
                }`}
              >
                🛣️ Pave Road/Bridge
              </button>
            </>
          )}

          {!isReadOnly && gameState.phase === 'WONDER' && (
            <button
              onClick={onOpenWonder}
              className="pointer-events-auto px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold text-amber-200 hover:text-slate-950 bg-amber-950/90 hover:bg-amber-400 border border-amber-500/80 rounded-xl transition-colors shadow-lg whitespace-nowrap"
            >
              🏛️ Open Wonder
            </button>
          )}

          {gameState.phase === 'COMPLETED' && onOpenGameOver && (
            <button
              onClick={onOpenGameOver}
              className="pointer-events-auto min-h-[36px] sm:min-h-[40px] px-3.5 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-xs font-extrabold text-slate-950 bg-emerald-400 hover:bg-emerald-300 border border-emerald-300 rounded-xl transition-all shadow-xl whitespace-nowrap"
            >
              🏆 Final Results
            </button>
          )}

          {!isReadOnly && isSoloGame && gameState.phase === 'COMPLETED' && bookmarkCount > 0 && onOpenBookmarks && (
            <button
              onClick={onOpenBookmarks}
              className="pointer-events-auto min-h-[36px] sm:min-h-[40px] px-3.5 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-xs font-extrabold text-amber-200 hover:text-slate-950 bg-amber-950/90 hover:bg-amber-400 border border-amber-500/80 rounded-xl transition-all shadow-xl whitespace-nowrap"
            >
              🔖 Return to Bookmark ({bookmarkCount})
            </button>
          )}

          <button
            onClick={e => {
              e.stopPropagation();
              onAdvancePhase();
            }}
            disabled={isReadOnly || gameState.phase === 'COMPLETED'}
            className="pointer-events-auto min-h-[36px] sm:min-h-[40px] px-3.5 sm:px-5 py-1.5 sm:py-2.5 text-[11px] sm:text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl transition-all shadow-xl hover:shadow-amber-400/20 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {isObserving
              ? 'Observing (Read-Only)'
              : activePlayer?.resigned
              ? 'Resigned (View Only)'
              : getNextPhaseActionLabel(gameState.phase)}
          </button>
        </div>
      </div>

      {/* Resign / Delete Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-800 border-b border-slate-700 flex items-center justify-between gap-2 shrink-0">
              <h3 className="text-base font-bold text-white font-serif-title flex items-center gap-2 min-w-0">
                <span className="shrink-0">{confirmAction === 'resign' ? '🏳️' : '🗑️'}</span>
                <span className="truncate">{confirmAction === 'resign' ? 'Resign Match?' : 'Delete Match?'}</span>
              </h3>
              <button
                onClick={() => setConfirmAction(null)}
                disabled={isSubmittingMatchAction}
                aria-label="Close Confirmation"
                className="w-9 h-9 rounded-lg text-slate-300 hover:text-white hover:bg-slate-700 flex items-center justify-center shrink-0"
              >
                ✕
              </button>
            </div>
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">
              {confirmAction === 'resign' ? (
                <p className="text-sm text-slate-300 leading-relaxed">
                  {willResignRemoveMatch
                    ? 'You are the only active player remaining in this match. Resigning will end the game and permanently remove the match.'
                    : 'Are you sure you want to resign? Other active players will continue the match without you.'}
                </p>
              ) : (
                <p className="text-sm text-slate-300 leading-relaxed">
                  {activePlayer?.isHost
                    ? <>As the player who started <strong className="text-white">{gameState.name}</strong>, deleting this game will permanently remove it for all players.</>
                    : <>Using elevated privileges (<strong className="text-amber-300">John Burt</strong>), deleting <strong className="text-white">{gameState.name}</strong> will permanently remove it for all players.</>}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2.5 sm:gap-3 pt-2">
                <button
                  onClick={() => setConfirmAction(null)}
                  disabled={isSubmittingMatchAction}
                  className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmMatchAction}
                  disabled={isSubmittingMatchAction}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 rounded-xl transition-colors shadow disabled:opacity-60"
                >
                  {isSubmittingMatchAction
                    ? 'Processing...'
                    : confirmAction === 'resign'
                    ? willResignRemoveMatch
                      ? 'Resign & Remove Match'
                      : 'Confirm Resign'
                    : 'Delete Match'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
