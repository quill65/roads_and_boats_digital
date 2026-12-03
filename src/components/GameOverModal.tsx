/**
 * End-of-Game Final Results & Victory Summary Modal
 */

import React, { useEffect, useMemo } from 'react';
import { GameState } from '../game/types';
import { GOOD_DETAILS } from '../game/constants';
import { isSoloGameState } from '../game/engine';

interface GameOverModalProps {
  gameState: GameState;
  activePlayerId: string;
  onClose: () => void;
  onLeaveMatch: () => void;
  onOpenBookmarks?: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  gameState,
  activePlayerId,
  onClose,
  onLeaveMatch,
  onOpenBookmarks,
}) => {
  const isSolo = isSoloGameState(gameState);
  const bookmarkCount = gameState.bookmarks?.length || 0;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const finishReason = useMemo(() => {
    const completionLog = (gameState.logs || []).find(
      l =>
        l.phase === 'COMPLETED' &&
        (l.message.includes('Game finished') || l.message.includes('WONDER'))
    );
    return (
      completionLog?.message ||
      `Completed after ${gameState.round} of ${gameState.maxRounds} rounds.`
    );
  }, [gameState.logs, gameState.round, gameState.maxRounds]);

  const visiblePlayers = isSolo ? gameState.players.slice(0, 1) : gameState.players;

  const standings = useMemo(() => {
    return [...visiblePlayers]
      .map(player => {
        let goldQty = 0;
        let coinQty = 0;
        let stockQty = 0;
        Object.values(gameState.transporters).forEach(t => {
          if (t.ownerId !== player.id) return;
          goldQty += t.cargo.gold || 0;
          coinQty += t.cargo.coin || 0;
          stockQty += t.cargo.stock || 0;
        });
        const wealthVp =
          goldQty * GOOD_DETAILS.gold.points +
          coinQty * GOOD_DETAILS.coin.points +
          stockQty * GOOD_DETAILS.stock.points;
        const wonderVp = Math.max(0, player.score - wealthVp);
        return {
          player,
          goldQty,
          coinQty,
          stockQty,
          wealthVp,
          wonderVp,
        };
      })
      .sort((a, b) => {
        if (Boolean(a.player.resigned) !== Boolean(b.player.resigned)) {
          return a.player.resigned ? 1 : -1;
        }
        return b.player.score - a.player.score;
      });
  }, [visiblePlayers, gameState.transporters]);

  const topEntry = standings[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-over-title"
    >
      <div className="w-full max-w-lg bg-slate-900 border border-amber-500/70 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-amber-950/90 via-slate-900 to-slate-900 border-b border-amber-800/50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-2xl sm:text-3xl shrink-0" aria-hidden="true">
              🏆
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300/90">
                Game Finished · Round {gameState.round}/{gameState.maxRounds}
              </p>
              <h3
                id="game-over-title"
                className="text-base sm:text-lg font-bold font-serif-title text-white truncate"
              >
                {gameState.name}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Final Results"
            className="w-8 h-8 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center transition-colors shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-950/35 border border-amber-700/50 text-xs text-amber-100 leading-relaxed">
            {finishReason}
          </div>

          {!isSolo && topEntry && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-950/35 border border-emerald-700/50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: topEntry.player.color }}
                />
                <span className="text-xs font-bold text-emerald-200 truncate">
                  Winner: {topEntry.player.name}
                  {topEntry.player.id === activePlayerId ? ' (You)' : ''}
                </span>
              </div>
              <span className="text-sm font-extrabold font-mono text-amber-300 shrink-0">
                {topEntry.player.score} VP
              </span>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {isSolo ? 'Final Solo Score Breakdown' : 'Final Standings'}
            </p>
            {standings.map((entry, idx) => {
              const isMe = entry.player.id === activePlayerId;
              return (
                <div
                  key={entry.player.id}
                  className={`p-3 rounded-xl border ${
                    isMe
                      ? 'bg-slate-950/90 border-amber-500/60'
                      : 'bg-slate-950/60 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {!isSolo && (
                        <span className="text-xs font-extrabold font-mono text-slate-400 w-5 shrink-0">
                          #{idx + 1}
                        </span>
                      )}
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: entry.player.color }}
                      />
                      <span className="text-xs sm:text-sm font-bold text-white truncate">
                        {entry.player.name}
                        {isMe ? ' (You)' : ''}
                        {entry.player.resigned ? ' · Resigned' : ''}
                      </span>
                    </div>
                    <span className="text-base font-extrabold font-mono text-amber-400 shrink-0">
                      {entry.player.score} VP
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
                    <span>🏛️ Wonder: <strong className="text-amber-200">{entry.wonderVp} VP</strong></span>
                    <span>
                      💼 Loaded Wealth:{' '}
                      <strong className="text-emerald-300">{entry.wealthVp} VP</strong>
                    </span>
                    <span className="text-slate-400 font-mono text-[10px]">
                      ({entry.stockQty} Stock · {entry.coinQty} Coin · {entry.goldQty} Gold)
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3 bg-slate-950/70 border-t border-slate-800 flex flex-wrap items-center justify-end gap-2 shrink-0">
          {isSolo && bookmarkCount > 0 && onOpenBookmarks && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenBookmarks();
              }}
              className="px-3.5 py-2 text-xs font-bold text-amber-200 hover:text-slate-950 bg-amber-950/80 hover:bg-amber-400 border border-amber-600/70 rounded-xl transition-colors"
            >
              🔖 Bookmarks ({bookmarkCount})
            </button>
          )}
          <button
            type="button"
            onClick={onLeaveMatch}
            className="px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors"
          >
            ← Back to Lobby
          </button>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="px-4 py-2 text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl transition-colors shadow"
          >
            Review Final Board
          </button>
        </div>
      </div>
    </div>
  );
};
