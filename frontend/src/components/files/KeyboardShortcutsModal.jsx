import React, { useEffect } from 'react';
import { Keyboard, X, Compass, Wrench, Search } from 'lucide-react';

const SHORTCUT_GROUPS = [
  {
    title: 'Navigation',
    icon: Compass,
    accent: 'text-emerald-600 dark:text-emerald-400',
    items: [
      { keys: [['Enter']], desc: 'Open Selected Item', detail: 'Enter folder or open file in editor / previewer' },
      { keys: [['Alt', '←']], desc: 'Navigate Back', detail: 'Go to previous directory in history' },
      { keys: [['Alt', '→']], desc: 'Navigate Forward', detail: 'Go to next directory in history' },
      { keys: [['Alt', '↑'], ['Backspace']], desc: 'Parent Directory', detail: 'Navigate one level up to parent folder' },
      { keys: [['P'], ['Alt', 'D']], desc: 'Quick Path Edit', detail: 'Focus and activate breadcrumb path autocomplete' },
      { keys: [['Escape']], desc: 'Close / Exit / Clear', detail: 'Dismiss menu or modal, exit full-screen, or clear selection' }
    ]
  },
  {
    title: 'Actions',
    icon: Wrench,
    accent: 'text-blue-600 dark:text-blue-400',
    items: [
      { keys: [['N']], desc: 'New File', detail: 'Open the Create New File dialog' },
      { keys: [['Shift', 'N']], desc: 'New Folder', detail: 'Open the Create New Directory dialog' },
      { keys: [['Ctrl', 'Click']], desc: 'Multi-Select', detail: 'Toggle selection of individual items' },
      { keys: [['Ctrl', 'A']], desc: 'Select All', detail: 'Select all items in the current directory' },
      { keys: [['Ctrl', 'C']], desc: 'Copy', detail: 'Copy selected items to clipboard' },
      { keys: [['Ctrl', 'X']], desc: 'Cut', detail: 'Cut selected items to clipboard for moving' },
      { keys: [['Ctrl', 'V']], desc: 'Paste', detail: 'Paste clipboard items into active directory' },
      { keys: [['F2']], desc: 'Rename', detail: 'Rename the selected file or folder' },
      { keys: [['Delete']], desc: 'Move to Trash', detail: 'Move selected items to Recycle Bin (.trash)' },
      { keys: [['Shift', 'Delete']], desc: 'Permanent Delete', detail: 'Permanently delete selected items' },
      { keys: [['Ctrl', 'S']], desc: 'Save File', detail: 'Save active buffer inside Monaco Code Editor' }
    ]
  },
  {
    title: 'Search & View',
    icon: Search,
    accent: 'text-purple-600 dark:text-purple-400',
    items: [
      { keys: [['/'], ['Ctrl', 'F']], desc: 'Focus Search Bar', detail: 'Jump directly to the folder filter & search input' },
      { keys: [['Alt', 'R']], desc: 'Toggle Recursive / Grep', detail: 'Switch search mode even while search input is focused' },
      { keys: [['V']], desc: 'Toggle View Mode', detail: 'Switch between List View and Grid View' },
      { keys: [['.'], ['H']], desc: 'Toggle Hidden Files', detail: 'Show or hide dotfiles and hidden directories' },
      { keys: [['F']], desc: 'Full-Screen View', detail: 'Toggle full-viewport File Manager mode (Esc to exit)' },
      { keys: [['?']], desc: 'Shortcuts Guide', detail: 'Toggle this Keyboard Shortcuts reference modal' }
    ]
  }
];

function KeyCombo({ combo }) {
  return (
    <span className="inline-flex items-center gap-1">
      {combo.map((k, idx) => (
        <React.Fragment key={idx}>
          <kbd className="px-1.5 py-0.5 min-w-[22px] text-center bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 text-[11px] rounded shadow-inner font-mono font-semibold leading-tight">
            {k}
          </kbd>
          {idx < combo.length - 1 && (
            <span className="text-zinc-400 dark:text-zinc-600 text-[10px] font-sans">+</span>
          )}
        </React.Fragment>
      ))}
    </span>
  );
}

export default function KeyboardShortcutsModal({ isOpen, onClose }) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-none animate-in fade-in duration-100 font-sans"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl max-w-2xl w-full shadow-2xl flex flex-col max-h-[85vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/40">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Keyboard className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Keyboard Shortcuts Guide
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Power-user shortcuts for navigation, file operations, and search
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 rounded-md transition-colors"
            aria-label="Close shortcuts guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Grouped Shortcuts Body */}
        <div className="overflow-y-auto px-5 py-4 space-y-5">
          {SHORTCUT_GROUPS.map((group) => {
            const GroupIcon = group.icon;
            return (
              <section key={group.title}>
                <div className="flex items-center gap-2 mb-2">
                  <GroupIcon className={`w-3.5 h-3.5 ${group.accent}`} />
                  <h4 className="text-[11px] font-mono font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    {group.title}
                  </h4>
                </div>
                <div className="rounded-lg border border-zinc-200/80 dark:border-zinc-800/80 divide-y divide-zinc-200/80 dark:divide-zinc-800/60 bg-zinc-50/40 dark:bg-zinc-900/30">
                  {group.items.map((sc, idx) => (
                    <div
                      key={idx}
                      className="px-3.5 py-2 flex items-center justify-between gap-4 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/30 transition-colors"
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100 text-xs">
                          {sc.desc}
                        </span>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {sc.detail}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap justify-end">
                        {sc.keys.map((combo, ci) => (
                          <React.Fragment key={ci}>
                            <KeyCombo combo={combo} />
                            {ci < sc.keys.length - 1 && (
                              <span className="text-[10px] text-zinc-400 dark:text-zinc-500 font-sans">
                                or
                              </span>
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 flex items-center justify-between">
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Press <kbd className="px-1.5 py-0.5 bg-zinc-200/80 dark:bg-zinc-800 rounded text-[10px] font-mono">?</kbd> anytime to toggle this guide
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 rounded-md text-xs font-medium transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
