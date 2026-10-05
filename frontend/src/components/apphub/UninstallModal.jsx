import React, { useState } from 'react';
import { AlertTriangle, Trash2, X, Loader2 } from 'lucide-react';

export default function UninstallModal({ app, isOpen, onClose, onConfirm, isDeleting }) {
  const [confirmText, setConfirmText] = useState('');

  if (!isOpen || !app) return null;

  const isConfirmed = confirmText.trim().toLowerCase() === app.domain.toLowerCase();

  const handleConfirm = () => {
    if (!isConfirmed || isDeleting) return;
    onConfirm(app.id);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white dark:bg-[#151518] border border-rose-200 dark:border-rose-900/40 rounded-3xl max-w-md w-full shadow-2xl overflow-hidden p-6 space-y-5 animate-in zoom-in-95 duration-200">
        {/* Header Icon & Warning */}
        <div className="flex items-start justify-between">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-500 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <button
            onClick={onClose}
            disabled={isDeleting}
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
            Uninstall {app.appName} ({app.domain})?
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
            This will permanently stop & remove the Docker container, delete the Nginx vHost configuration, and drop the associated database ({app.dbName || 'None'}).
          </p>
        </div>

        {/* Confirmation Input Gate */}
        <div className="space-y-2">
          <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
            Type <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">{app.domain}</span> to confirm:
          </label>
          <input
            type="text"
            placeholder={app.domain}
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            disabled={isDeleting}
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-colors"
          />
        </div>

        {/* Buttons */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleConfirm}
            disabled={!isConfirmed || isDeleting}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-white shadow-xs shadow-rose-600/20 transition-all cursor-pointer"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Teardown in progress...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>Uninstall & Teardown</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
