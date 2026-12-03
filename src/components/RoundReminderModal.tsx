/**
 * Strategic Endgame Round Reminder Modal
 * Alerts players at the start of the penultimate round and final round.
 */

import React, { useEffect } from 'react';
import { RoundReminderInfo } from '../game/engine';

interface RoundReminderModalProps {
  reminder: RoundReminderInfo;
  onDismiss: () => void;
}

export const RoundReminderModal: React.FC<RoundReminderModalProps> = ({
  reminder,
  onDismiss,
}) => {
  const isFinal = reminder.kind === 'last';

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onDismiss]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="round-reminder-title"
    >
      <div
        className={`w-full max-w-md bg-slate-900 border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] ${
          isFinal ? 'border-emerald-500/80' : 'border-amber-500/80'
        }`}
      >
        <div
          className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-center justify-between gap-2 shrink-0 ${
            isFinal
              ? 'bg-gradient-to-r from-emerald-950/85 via-slate-900 to-slate-900 border-emerald-900/50'
              : 'bg-gradient-to-r from-amber-950/85 via-slate-900 to-slate-900 border-amber-900/50'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-2xl shrink-0" aria-hidden="true">
              {isFinal ? '🏁' : '⏳'}
            </span>
            <div className="min-w-0">
              <p
                className={`text-[10px] font-bold uppercase tracking-wider ${
                  isFinal ? 'text-emerald-300/90' : 'text-amber-300/90'
                }`}
              >
                {isFinal ? 'Final Turn Advisory' : 'Next-to-Last Turn Advisory'}
              </p>
              <h3
                id="round-reminder-title"
                className="text-base sm:text-lg font-bold font-serif-title text-white truncate"
              >
                {reminder.title}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close reminder"
            className="w-8 h-8 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center transition-colors shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3 overflow-y-auto">
          <div
            className={`p-3.5 rounded-xl border text-sm leading-relaxed font-medium ${
              isFinal
                ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-100'
                : 'bg-amber-950/40 border-amber-700/60 text-amber-100'
            }`}
          >
            {isFinal ? (
              <>
                Any <strong className="text-yellow-300">Gold (10 VP)</strong>,{' '}
                <strong className="text-amber-300">Coins (40 VP)</strong>, and{' '}
                <strong className="text-emerald-300">Stock Certificates (120 VP)</strong> you have
                produced must be{' '}
                <strong className="text-white underline decoration-emerald-400/70 underline-offset-2">
                  loaded onto transporters
                </strong>{' '}
                to be counted for VPs!
              </>
            ) : (
              <>
                The{' '}
                <strong className="text-white underline decoration-amber-400/70 underline-offset-2">
                  next Production Phase (Round {reminder.maxRounds}) will be the last one
                </strong>
                .
              </>
            )}
          </div>

          <p className="text-xs text-slate-300 leading-relaxed">
            {isFinal
              ? 'Wealth goods left sitting on hex tiles or at workshops at the end of the round score 0 VP. Make sure to pick them up during this round’s Movement Phase.'
              : 'Use this round to deliver raw materials to factories, upgrade or research tech, and stage inputs before your final Production Phase runs.'}
          </p>
        </div>

        <div className="px-4 sm:px-5 py-3 bg-slate-950/70 border-t border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            autoFocus
            onClick={onDismiss}
            className={`min-h-[38px] px-5 py-2 text-xs font-extrabold rounded-xl transition-all shadow active:scale-95 ${
              isFinal
                ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
            }`}
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
