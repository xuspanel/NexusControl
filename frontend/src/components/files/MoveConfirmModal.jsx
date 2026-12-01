import React, { useState } from 'react';
import { FolderInput, AlertTriangle, X, Check, ArrowRight } from 'lucide-react';

export default function MoveConfirmModal({
  sources = [],
  destination = '',
  conflicts = [],
  onConfirm,
  onClose
}) {
  const [strategy, setStrategy] = useState('overwrite'); // 'overwrite' | 'skip' | 'rename'
  const hasConflicts = conflicts && conflicts.length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 select-none animate-in fade-in duration-100">
      <div className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl max-w-lg w-full p-5 shadow-2xl space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
            <FolderInput className="w-5 h-5" />
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Confirm Move
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Destination Info */}
        <div className="text-xs space-y-1.5">
          <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
            <span>Target Folder:</span>
            <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded truncate max-w-xs">
              {destination}
            </span>
          </div>
          <div className="text-zinc-600 dark:text-zinc-300">
            Moving <span className="font-semibold text-zinc-900 dark:text-zinc-100">{sources.length}</span> item{sources.length > 1 ? 's' : ''}:
          </div>
        </div>

        {/* Source items preview */}
        <div className="max-h-28 overflow-y-auto bg-zinc-50 dark:bg-zinc-900/40 p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] font-mono divide-y divide-zinc-200 dark:divide-zinc-800/50">
          {sources.map((src, idx) => (
            <div key={idx} className="py-1 px-1 truncate text-zinc-700 dark:text-zinc-300">
              {src.split('/').pop()}
            </div>
          ))}
        </div>

        {/* Conflicts Warning & Strategy Selector */}
        {hasConflicts ? (
          <div className="space-y-3 pt-1">
            <div className="flex items-start gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-semibold">
                  File Conflicts Detected ({conflicts.length})
                </p>
                <p className="text-amber-700/80 dark:text-amber-400/80 text-[11px] leading-relaxed">
                  The destination already contains items with colliding names:
                </p>
                <div className="max-h-20 overflow-y-auto font-mono text-[10px] space-y-0.5 pt-1">
                  {conflicts.map((c, i) => (
                    <div key={i} className="truncate">• {c}</div>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Choose Conflict Resolution:
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setStrategy('overwrite')}
                  className={`flex flex-col items-center justify-center p-2 rounded-lg border text-xs transition-colors ${
                    strategy === 'overwrite'
                      ? 'bg-red-500/15 border-red-500/50 text-red-700 dark:text-red-400 ring-1 ring-red-500/40'
                      : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  <span className="font-semibold">Overwrite</span>
                  <span className="text-[10px] opacity-75 mt-0.5">Replace existing</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStrategy('skip')}
                  className={`flex flex-col items-center justify-center p-2 rounded-lg border text-xs transition-colors ${
                    strategy === 'skip'
                      ? 'bg-blue-500/15 border-blue-500/50 text-blue-700 dark:text-blue-400 ring-1 ring-blue-500/40'
                      : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  <span className="font-semibold">Skip</span>
                  <span className="text-[10px] opacity-75 mt-0.5">Keep existing</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStrategy('rename')}
                  className={`flex flex-col items-center justify-center p-2 rounded-lg border text-xs transition-colors ${
                    strategy === 'rename'
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-400 ring-1 ring-emerald-500/40'
                      : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  <span className="font-semibold">Keep Both</span>
                  <span className="text-[10px] opacity-75 mt-0.5">Auto-rename (1)</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(strategy)}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm flex items-center gap-1.5 transition-colors"
          >
            <span>Confirm Move</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
