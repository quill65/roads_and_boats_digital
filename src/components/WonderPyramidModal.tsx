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

  const selectSingleGoodForOneCost = (good: GoodType) => {
    const available = homeGoods.byGood[good] || 0;
    if (nextBrickCost !== 1 || available < 1) return;
    setSelectedGoods({ [good]: 1 });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/70 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        {/* Header */}
        <div className="relative px-4 sm:px-6 py-4 sm:py-5 bg-gradient-to-r from-amber-950/80 via-slate-900 to-slate-900 border-b border-amber-900/40 shrink-0">
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <span className="text-2xl sm:text-3xl shrink-0">🏛️</span>
              <div className="min-w-0">
                <h3 className="text-base sm:text-xl font-bold font-serif-title text-amber-200 truncate">
                  The Wonder of the World
                </h3>
                <p className="text-xs text-amber-300/70 truncate">
                  10 VP per Row (split by bricks) · {totalWonderBricks} / 64 Bricks · Phase: {gameState.phase}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              aria-label="Close Wonder"
              className="w-9 h-9 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center transition-colors shrink-0"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Pyramid Tier Visualization */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 bg-slate-950 flex flex-col items-center gap-4">
          <div className="w-full max-w-xl px-3 py-2 rounded-xl bg-amber-950/30 border border-amber-800/40 text-[11px] text-amber-200/90 text-center">
            Each of the 13 Wonder rows awards <strong>10 VP</strong> divided proportionally among player bricks in that row. Cost starts at 1 good per brick (+1 per extra brick in the same round, and +1 base after brick #17). Desert irrigates at brick #45!
          </div>

          <div className="w-full max-w-xl flex flex-col gap-2.5">
            {/* Reverse so Tier 3 (Apex) is at the top */}
            {[...gameState.wonder].reverse().map(tier => {
              return (
                <div key={tier.tierIndex} className="flex flex-col items-center gap-1">
                  <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 text-xs text-amber-300/80 font-medium">
                    <span>{tier.name}</span>
                    <span>·</span>
                    <span className="text-amber-400 font-bold">10 VP / Row</span>
                  </div>

                  {/* Brick Slots Row */}
                  <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 p-2 bg-slate-900/90 border border-slate-800 rounded-xl shadow-inner max-w-full">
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
                          className={`w-7 h-6 sm:w-9 sm:h-7 rounded-md border flex items-center justify-center transition-all ${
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
                            <span className="text-[11px] sm:text-xs font-bold text-slate-200 font-mono">
                              N
                            </span>
                          ) : brick ? (
                            <span className="text-[11px] sm:text-xs font-bold text-white font-mono">
                              🧱
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-700">·</span>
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

        {/* Action / Good Selection Strip */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 bg-slate-900 border-t border-slate-800 flex flex-col gap-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {homeHexId ? (
              <span
                className={
                  totalHomeGoods >= nextBrickCost && homeTransporters.length > 0
                    ? 'text-emerald-400'
                    : 'text-amber-300/90'
                }
              >
                Goods at home ({homeHexId}): <strong>{totalHomeGoods}</strong> total ({groundCount}{' '}
                ground, {carriedCount} carried) · Transporters at home:{' '}
                <strong>{homeTransporters.length}</strong>.
              </span>
            ) : (
              <span className="text-slate-400">
                Bring goods and at least one transporter to your home (starting) tile during the
                Wonder Phase to contribute Wonder bricks.
              </span>
            )}

            {openSlotsRemaining > 1 && gameState.phase === 'WONDER' && (
              <div className="flex items-center gap-1.5 bg-slate-950/80 border border-slate-700/80 rounded-lg px-2 py-1">
                <span className="text-[11px] text-slate-300">Bricks:</span>
                <button
                  type="button"
                  disabled={effectiveBrickAmount <= 1}
                  onClick={() => setBrickAmount(a => Math.max(1, a - 1))}
                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-bold"
                  aria-label="Decrease bricks"
                >
                  −
                </button>
                <span className="w-5 text-center font-bold text-amber-300">
                  {effectiveBrickAmount}
                </span>
                <button
                  type="button"
                  disabled={effectiveBrickAmount >= openSlotsRemaining}
                  onClick={() => setBrickAmount(a => Math.min(openSlotsRemaining, a + 1))}
                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-bold"
                  aria-label="Increase bricks"
                >
                  +
                </button>
              </div>
            )}
          </div>

          {availableGoodsList.length > 0 && gameState.phase === 'WONDER' && (
            <div className="rounded-xl bg-slate-950/75 border border-slate-800 p-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-200">
                  Choose Goods to Pay:{' '}
                  <span
                    className={
                      selectedTotal === nextBrickCost ? 'text-emerald-400' : 'text-amber-300'
                    }
                  >
                    Selected {selectedTotal} / {nextBrickCost}
                  </span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedGoods(buildDefaultWonderPayment(homeGoods.byGood, nextBrickCost))
                    }
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-amber-200 border border-slate-700"
                  >
                    Auto-pick
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedGoods({})}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-slate-300 border border-slate-700"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {availableGoodsList.map(({ good, available }) => {
                  const chosen = selectedGoods[good] || 0;
                  const info = GOOD_DETAILS[good];
                  const isSingleTapMode = nextBrickCost === 1;

                  return (
                    <div
                      key={good}
                      onClick={() => {
                        if (isSingleTapMode) selectSingleGoodForOneCost(good);
                      }}
                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] transition-all ${
                        chosen > 0
                          ? 'bg-amber-950/60 border-amber-400/80 text-amber-100'
                          : 'bg-slate-900/90 border-slate-700/80 text-slate-300'
                      } ${isSingleTapMode ? 'cursor-pointer hover:border-amber-300/70' : ''}`}
                    >
                      <span>{info.icon}</span>
                      <span className="font-medium">{info.name}</span>
                      <span className="text-[10px] text-slate-400">×{available}</span>
                      {info.points > 0 && (
                        <span
                          className="text-[10px] text-yellow-300/90 font-semibold"
                          title={`Worth ${info.points} VP at end of game`}
                        >
                          ({info.points}VP)
                        </span>
                      )}

                      <div
                        className="flex items-center gap-1 ml-1"
                        onClick={e => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={chosen <= 0}
                          onClick={() => adjustSelectedGood(good, -1)}
                          className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-100 font-bold leading-none"
                          aria-label={`Remove 1 ${info.name}`}
                        >
                          −
                        </button>
                        <span className="w-4 text-center font-bold text-amber-300">{chosen}</span>
                        <button
                          type="button"
                          disabled={chosen >= available || selectedTotal >= nextBrickCost}
                          onClick={() => adjustSelectedGood(good, 1)}
                          className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-100 font-bold leading-none"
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

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-3">
            <div className="text-[11px] min-w-0">
              {!check.valid && check.reason ? (
                <span className="text-rose-300/95">{check.reason}</span>
              ) : check.valid ? (
                <span className="text-emerald-400/90">
                  Ready to lay {effectiveBrickAmount} brick{effectiveBrickAmount === 1 ? '' : 's'}{' '}
                  using {selectedTotal} selected good{selectedTotal === 1 ? '' : 's'}.
                </span>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 sm:gap-3 shrink-0">
              <button
                disabled={!check.valid}
                title={check.reason}
                onClick={() =>
                  onContributeWonder(primaryAnchorId, effectiveBrickAmount, selectedGoods)
                }
                className={`flex-1 sm:flex-initial px-4 sm:px-5 py-2 text-xs font-bold rounded-xl transition-all shadow whitespace-nowrap ${
                  check.valid
                    ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                    : 'bg-slate-800 text-slate-600 cursor-not-allowed'
                }`}
              >
                Lay {effectiveBrickAmount} Wonder Brick{effectiveBrickAmount === 1 ? '' : 's'} (Cost:{' '}
                {nextBrickCost} Good{nextBrickCost === 1 ? '' : 's'})
              </button>
              <button
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 rounded-xl whitespace-nowrap"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
