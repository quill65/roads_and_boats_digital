/**
 * Monumental Wonder of the World Stepped Pyramid Modal
 */

import React, { useEffect, useMemo, useState } from 'react';
import { GameState, GoodType } from '../game/types';
import { GOOD_DETAILS } from '../game/constants';
import {
  calculateWonderContributionCost,
  canBuildWonder,
  getWonderAccessibleHomeGoods,
  WONDER_SPEND_PRIORITY,
} from '../game/engine';

interface WonderPyramidModalProps {
  gameState: GameState;
  activePlayerId: string;
  isReadOnly?: boolean;
  onClose: () => void;
  onContributeWonder: (
    transporterId: string,
    amount: number,
    paymentGoods?: Partial<Record<GoodType, number>>
  ) => void;
}

function buildDefaultWonderPayment(
  byGood: Partial<Record<GoodType, number>>,
  cost: number
): Partial<Record<GoodType, number>> {
  const result: Partial<Record<GoodType, number>> = {};
  let remaining = Math.max(0, cost);
  for (const good of WONDER_SPEND_PRIORITY) {
    if (remaining <= 0) break;
    const available = byGood[good] || 0;
    if (available > 0) {
      const take = Math.min(available, remaining);
      result[good] = take;
      remaining -= take;
    }
  }
  return result;
}

export const WonderPyramidModal: React.FC<WonderPyramidModalProps> = ({
  gameState,
  activePlayerId,
  isReadOnly = false,
  onClose,
  onContributeWonder,
}) => {
  const activePlayer = gameState.players.find(p => p.id === activePlayerId);
  const homeHexId = activePlayer?.homeHexId;

  const homeTransporters = useMemo(
    () =>
      Object.values(gameState.transporters).filter(
        t => t.ownerId === activePlayerId && Boolean(homeHexId) && t.hexId === homeHexId
      ),
    [gameState.transporters, activePlayerId, homeHexId]
  );

  const bestCandidate = useMemo(() => {
    const candidates = homeTransporters.map(t => ({
      transporterId: t.id,
      check: canBuildWonder(gameState, activePlayerId, t.id, 1),
      goods: getWonderAccessibleHomeGoods(gameState, activePlayerId, t.id),
    }));
    candidates.sort((a, b) => {
      if (a.check.valid !== b.check.valid) return a.check.valid ? -1 : 1;
      return b.goods.total - a.goods.total;
    });
    return candidates[0] || null;
  }, [gameState, activePlayerId, homeTransporters]);

  const primaryAnchorId = bestCandidate?.transporterId || '';
  const homeGoods = useMemo(
    () => getWonderAccessibleHomeGoods(gameState, activePlayerId, primaryAnchorId || undefined),
    [gameState, activePlayerId, primaryAnchorId]
  );

  const groundCount = homeGoods.groundCount;
  const carriedCount = homeGoods.carriedCount;
  const totalHomeGoods = homeGoods.total;

  const totalWonderBricks = gameState.wonder.reduce((s, t) => s + t.bricks.length, 0);
  const openSlotsRemaining = gameState.wonder.reduce(
    (s, t) => s + (t.totalSlots - t.bricks.length),
    0
  );
  const playerBricksThisRound = gameState.wonderBricksThisRoundByPlayer?.[activePlayerId] || 0;

  const [brickAmount, setBrickAmount] = useState<number>(1);
  const effectiveBrickAmount = Math.max(
    1,
    Math.min(brickAmount, Math.max(1, openSlotsRemaining))
  );

  const nextBrickCost = calculateWonderContributionCost(
    totalWonderBricks,
    playerBricksThisRound,
    effectiveBrickAmount
  );

  const availableGoodsList = useMemo(() => {
    const ordered: Array<{ good: GoodType; available: number }> = [];
    for (const good of WONDER_SPEND_PRIORITY) {
      const available = homeGoods.byGood[good] || 0;
      if (available > 0) {
        ordered.push({ good, available });
      }
    }
    return ordered;
  }, [homeGoods.byGood]);

  const inventorySignature = useMemo(
    () => availableGoodsList.map(item => `${item.good}:${item.available}`).join('|'),
    [availableGoodsList]
  );

  const [selectedGoods, setSelectedGoods] = useState<Partial<Record<GoodType, number>>>(() =>
    buildDefaultWonderPayment(homeGoods.byGood, nextBrickCost)
  );

  useEffect(() => {
    setSelectedGoods(buildDefaultWonderPayment(homeGoods.byGood, nextBrickCost));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    totalWonderBricks,
    playerBricksThisRound,
    effectiveBrickAmount,
    primaryAnchorId,
    inventorySignature,
  ]);

  const selectedTotal = useMemo(
    () => Object.values(selectedGoods).reduce((sum, qty) => sum + (qty || 0), 0),
    [selectedGoods]
  );

  const shouldValidatePaymentSelection =
    !isReadOnly &&
    gameState.phase === 'WONDER' &&
    homeTransporters.length > 0 &&
    openSlotsRemaining > 0 &&
    totalHomeGoods >= nextBrickCost;

  const check = canBuildWonder(
    gameState,
    activePlayerId,
    primaryAnchorId,
    effectiveBrickAmount,
    shouldValidatePaymentSelection ? selectedGoods : undefined
  );
  const canLayBricks = !isReadOnly && check.valid;

  const adjustSelectedGood = (good: GoodType, delta: number) => {
    const available = homeGoods.byGood[good] || 0;
    setSelectedGoods(prev => {
      const current = prev[good] || 0;
      const prevTotal = Object.values(prev).reduce((sum, q) => sum + (q || 0), 0);
      if (delta > 0) {
        if (current >= available || prevTotal >= nextBrickCost) return prev;
        return { ...prev, [good]: current + 1 };
      } else {
        if (current <= 0) return prev;
        const nextQty = current - 1;
        const updated = { ...prev };
        if (nextQty <= 0) delete updated[good];
        else updated[good] = nextQty;
        return updated;
      }
    });
  };

  const handleChipTap = (good: GoodType) => {
    const available = homeGoods.byGood[good] || 0;
    if (available < 1) return;
    if (nextBrickCost === 1) {
      setSelectedGoods({ [good]: 1 });
      return;
    }
    const chosen = selectedGoods[good] || 0;
    if (chosen < available && selectedTotal < nextBrickCost) {
      adjustSelectedGood(good, 1);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-1.5 sm:p-4 bg-black/70 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]">
        {/* Header (compact on mobile to maximize Wonder space) */}
        <div className="relative px-3.5 sm:px-6 py-2.5 sm:py-4 bg-gradient-to-r from-amber-950/80 via-slate-900 to-slate-900 border-b border-amber-900/40 shrink-0">
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <span className="text-xl sm:text-3xl shrink-0">🏛️</span>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-xl font-bold font-serif-title text-amber-200 truncate">
                  The Wonder of the World
                </h3>
                <p className="text-[11px] sm:text-xs text-amber-300/75 truncate">
                  10 VP / Row · {totalWonderBricks} / 64 Bricks · Phase: {gameState.phase}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              aria-label="Close Wonder"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center transition-colors shrink-0"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Pyramid Tier Visualization */}
        <div className="flex-1 min-h-[180px] overflow-y-auto px-2.5 py-2.5 sm:p-5 bg-slate-950 flex flex-col items-center gap-2 sm:gap-3.5">
          <div className="w-full max-w-xl px-2.5 py-1.5 rounded-lg bg-amber-950/30 border border-amber-800/40 text-[10px] sm:text-[11px] text-amber-200/90 text-center leading-snug">
            <strong>10 VP/row</strong> split by bricks · +1 good per extra brick/round · +1 base after #17 · Irrigates @ #45
          </div>

          <div className="w-full max-w-xl flex flex-col gap-1.5 sm:gap-2.5">
            {/* Reverse so Tier 3 (Apex) is at the top */}
            {[...gameState.wonder].reverse().map(tier => {
              return (
                <div key={tier.tierIndex} className="flex flex-col items-center gap-0.5 sm:gap-1">
                  <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] sm:text-xs text-amber-300/80 font-medium">
                    <span>{tier.name}</span>
                    <span>·</span>
                    <span className="text-amber-400 font-bold">10 VP / Row</span>
                  </div>

                  {/* Brick Slots Row */}
                  <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 p-1.5 sm:p-2 bg-slate-900/90 border border-slate-800 rounded-xl shadow-inner max-w-full">
                    {Array.from({ length: tier.totalSlots }).map((_, slotIdx) => {
                      const brick = tier.bricks[slotIdx];
                      const isNeutral = brick?.ownerId === 'NEUTRAL';
                      const owner =
                        brick && !isNeutral
                          ? gameState.players.find(p => p.id === brick.ownerId)
                          : null;

                      return (
                        <div
                          key={slotIdx}
                          className={`w-6 h-5 sm:w-9 sm:h-7 rounded border flex items-center justify-center transition-all ${
                            isNeutral
                              ? 'border-slate-500 bg-slate-600/80 shadow'
                              : brick
                              ? 'border-amber-400/80 shadow'
                              : 'border-slate-800 bg-slate-950/80'
                          }`}
                          style={{
                            backgroundColor: isNeutral ? undefined : owner?.color || undefined,
                          }}
                          title={
                            isNeutral
                              ? `Neutral Brick (Round ${brick.round})`
                              : brick
                              ? `Brick by ${owner?.name || brick.ownerId} (Round ${brick.round})`
                              : 'Empty slot'
                          }
                        >
                          {isNeutral ? (
                            <span className="text-[10px] sm:text-xs font-bold text-slate-200 font-mono">
                              N
                            </span>
                          ) : brick ? (
                            <span className="text-[10px] sm:text-xs font-bold text-white font-mono">
                              🧱
                            </span>
                          ) : (
                            <span className="text-[9px] text-slate-700">·</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Compact Action & Reduced Goods Selector Strip */}
        <div className="px-3 sm:px-5 py-2 sm:py-3 bg-slate-900 border-t border-slate-800 flex flex-col gap-1.5 sm:gap-2 shrink-0">
          {/* Home inventory + brick count */}
          <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs">
            {homeHexId ? (
              <span
                className={`truncate ${
                  totalHomeGoods >= nextBrickCost && homeTransporters.length > 0
                    ? 'text-emerald-400'
                    : 'text-amber-300/90'
                }`}
              >
                Home ({homeHexId}): <strong>{totalHomeGoods}</strong> goods
                <span className="hidden sm:inline">
                  {' '}
                  ({groundCount} ground, {carriedCount} carried)
                </span>{' '}
                · <strong>{homeTransporters.length}</strong> unit
                {homeTransporters.length === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="text-slate-400 truncate">
                Bring goods &amp; a transporter to your home tile during Wonder Phase.
              </span>
            )}

            {!isReadOnly && openSlotsRemaining > 1 && gameState.phase === 'WONDER' && (
              <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-700/80 rounded-lg px-1.5 py-0.5 shrink-0">
                <span className="text-[10px] text-slate-300">Bricks:</span>
                <button
                  type="button"
                  disabled={effectiveBrickAmount <= 1}
                  onClick={() => setBrickAmount(a => Math.max(1, a - 1))}
                  className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-bold leading-none"
                  aria-label="Decrease bricks"
                >
                  −
                </button>
                <span className="w-4 text-center font-bold text-amber-300">
                  {effectiveBrickAmount}
                </span>
                <button
                  type="button"
                  disabled={effectiveBrickAmount >= openSlotsRemaining}
                  onClick={() => setBrickAmount(a => Math.min(openSlotsRemaining, a + 1))}
                  className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-bold leading-none"
                  aria-label="Increase bricks"
                >
                  +
                </button>
              </div>
            )}
          </div>

          {/* Reduced horizontal goods selector strip */}
          {!isReadOnly && availableGoodsList.length > 0 && gameState.phase === 'WONDER' && (
            <div className="rounded-lg bg-slate-950/80 border border-slate-800 px-2 py-1.5 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="font-semibold text-slate-300">
                  Pay Goods:{' '}
                  <span
                    className={
                      selectedTotal === nextBrickCost ? 'text-emerald-400' : 'text-amber-300'
                    }
                  >
                    {selectedTotal}/{nextBrickCost}
                  </span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedGoods(buildDefaultWonderPayment(homeGoods.byGood, nextBrickCost))
                    }
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-amber-200 border border-slate-700"
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedGoods({})}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-slate-300 border border-slate-700"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto sm:flex-wrap sm:max-h-20 sm:overflow-y-auto pb-0.5">
                {availableGoodsList.map(({ good, available }) => {
                  const chosen = selectedGoods[good] || 0;
                  const info = GOOD_DETAILS[good];

                  return (
                    <div
                      key={good}
                      onClick={() => handleChipTap(good)}
                      title={`${info.name} (${available} available${
                        info.points > 0 ? `, ${info.points} VP` : ''
                      })`}
                      className={`shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] transition-all cursor-pointer select-none ${
                        chosen > 0
                          ? 'bg-amber-950/70 border-amber-400/80 text-amber-100'
                          : 'bg-slate-900/90 border-slate-700/80 text-slate-300 hover:border-amber-300/60'
                      }`}
                    >
                      <span>{info.icon}</span>
                      <span className="hidden sm:inline font-medium">{info.name}</span>
                      <span className="font-mono text-[10px]">
                        <strong className={chosen > 0 ? 'text-amber-300' : 'text-slate-400'}>
                          {chosen}
                        </strong>
                        <span className="text-slate-500">/{available}</span>
                      </span>
                      {info.points > 0 && (
                        <span className="text-[9px] text-yellow-300/90 font-semibold">
                          {info.points}VP
                        </span>
                      )}

                      <div
                        className="flex items-center gap-0.5 ml-0.5"
                        onClick={e => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={chosen <= 0}
                          onClick={() => adjustSelectedGood(good, -1)}
                          className="w-4 h-4 sm:w-5 sm:h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-100 font-bold leading-none flex items-center justify-center"
                          aria-label={`Remove 1 ${info.name}`}
                        >
                          −
                        </button>
                        <button
                          type="button"
                          disabled={chosen >= available || selectedTotal >= nextBrickCost}
                          onClick={() => adjustSelectedGood(good, 1)}
                          className="w-4 h-4 sm:w-5 sm:h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-100 font-bold leading-none flex items-center justify-center"
                          aria-label={`Add 1 ${info.name}`}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!isReadOnly && !check.valid && check.reason && (
            <p className="text-[10px] sm:text-[11px] text-rose-300/95 leading-snug">
              {check.reason}
            </p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              disabled={!canLayBricks}
              title={isReadOnly ? 'Read-only mode' : check.reason}
              onClick={() =>
                onContributeWonder(primaryAnchorId, effectiveBrickAmount, selectedGoods)
              }
              className={`flex-1 sm:flex-initial px-3 sm:px-5 py-2 text-xs font-bold rounded-xl transition-all shadow whitespace-nowrap ${
                canLayBricks
                  ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                  : 'bg-slate-800 text-slate-600 cursor-not-allowed'
              }`}
            >
              Lay {effectiveBrickAmount} Brick{effectiveBrickAmount === 1 ? '' : 's'} (
              {nextBrickCost} Good{nextBrickCost === 1 ? '' : 's'})
            </button>
            <button
              onClick={onClose}
              className="px-3.5 sm:px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 rounded-xl whitespace-nowrap"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
