import React from 'react';
import {
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ClipboardPaste,
  CornerDownLeft
} from 'lucide-react';

export default function VirtualTouchBar({
  onSendInput,
  onFocusTerminal,
  onPasteClipboard,
  ctrlActive = false,
  altActive = false,
  onToggleCtrl,
  onToggleAlt
}) {
  const triggerHaptic = () => {
    if (typeof window !== 'undefined' && window.navigator?.vibrate) {
      window.navigator.vibrate(10);
    }
  };

  // Keep Xterm's helper textarea focused so tapping virtual keys never dismisses the soft keyboard
  const preserveFocus = (e) => {
    e.preventDefault();
  };

  const handleKey = (data) => {
    triggerHaptic();
    onSendInput?.(data);
    onFocusTerminal?.();
  };

  const handleToggleCtrl = () => {
    triggerHaptic();
    onToggleCtrl?.();
    onFocusTerminal?.();
  };

  const handleToggleAlt = () => {
    triggerHaptic();
    onToggleAlt?.();
    onFocusTerminal?.();
  };

  const handlePaste = () => {
    triggerHaptic();
    onPasteClipboard?.();
    onFocusTerminal?.();
  };

  const buttons = [
    { label: 'ESC', action: () => handleKey('\x1B'), title: 'Escape' },
    { label: 'TAB', action: () => handleKey('\x09'), title: 'Tab' },
    {
      label: 'CTRL',
      action: handleToggleCtrl,
      isActive: ctrlActive,
      isToggle: true,
      title: ctrlActive ? 'Disarm CTRL modifier' : 'Arm one-shot CTRL modifier'
    },
    {
      label: 'ALT',
      action: handleToggleAlt,
      isActive: altActive,
      isToggle: true,
      title: altActive ? 'Disarm ALT modifier' : 'Arm one-shot ALT modifier'
    },
    { label: '', icon: ArrowUp, action: () => handleKey('\x1B[A'), title: 'Arrow Up (History Prev)', ariaLabel: 'Up Arrow' },
    { label: '', icon: ArrowDown, action: () => handleKey('\x1B[B'), title: 'Arrow Down (History Next)', ariaLabel: 'Down Arrow' },
    { label: '', icon: ArrowLeft, action: () => handleKey('\x1B[D'), title: 'Arrow Left', ariaLabel: 'Left Arrow' },
    { label: '', icon: ArrowRight, action: () => handleKey('\x1B[C'), title: 'Arrow Right', ariaLabel: 'Right Arrow' },
    { label: '|', action: () => handleKey('|'), title: 'Pipe' },
    { label: '/', action: () => handleKey('/'), title: 'Slash' },
    { label: '-', action: () => handleKey('-'), title: 'Dash' },
    { label: '~', action: () => handleKey('~'), title: 'Home (~)' },
    { label: '^C', action: () => handleKey('\x03'), title: 'Interrupt (Ctrl+C)', accent: 'amber' },
    { label: '^D', action: () => handleKey('\x04'), title: 'EOF / Exit (Ctrl+D)' },
    { label: '^L', action: () => handleKey('\x0C'), title: 'Clear Screen (Ctrl+L)' },
    { label: '^X', action: () => handleKey('\x18'), title: 'Nano Exit (Ctrl+X)', accent: 'nano' },
    { label: '^O', action: () => handleKey('\x0F'), title: 'Nano WriteOut / Save (Ctrl+O)', accent: 'nano' },
    { label: '^W', action: () => handleKey('\x17'), title: 'Nano Search / Where Is (Ctrl+W)', accent: 'nano' },
    { label: '^K', action: () => handleKey('\x0B'), title: 'Nano Cut Line (Ctrl+K)', accent: 'nano' },
    { label: '^U', action: () => handleKey('\x15'), title: 'Nano Uncut / Paste (Ctrl+U)', accent: 'nano' },
    { label: 'Paste', icon: ClipboardPaste, action: handlePaste, title: 'Paste from clipboard', accent: 'cyan' },
    { label: '', icon: CornerDownLeft, action: () => handleKey('\r'), title: 'Enter / Send', ariaLabel: 'Enter', accent: 'emerald' }
  ];

  return (
    <div
      role="toolbar"
      aria-label="Virtual terminal keys"
      className="w-full shrink-0 bg-zinc-100/95 dark:bg-[#0d1117] border-t border-zinc-200 dark:border-zinc-800/80 px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] flex flex-nowrap items-center gap-1.5 overflow-x-auto select-none no-scrollbar touch-manipulation shadow-inner transition-colors"
    >
      {buttons.map((btn, idx) => {
        const Icon = btn.icon;
        const isToggled = Boolean(btn.isActive);

        let toneClass =
          'bg-white hover:bg-zinc-200 dark:bg-zinc-800/90 dark:hover:bg-zinc-700/90 text-zinc-800 dark:text-zinc-200 border-zinc-300 dark:border-zinc-700/70';

        if (btn.isToggle) {
          toneClass = isToggled
            ? 'bg-emerald-500 text-zinc-950 font-bold border-emerald-400 shadow-[0_0_10px_rgba(16,185,129,0.4)]'
            : 'bg-white hover:bg-zinc-200 dark:bg-zinc-800/90 dark:hover:bg-zinc-700/80 text-zinc-800 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700/70';
        } else if (btn.accent === 'amber') {
          toneClass =
            'bg-white dark:bg-zinc-800/90 border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10';
        } else if (btn.accent === 'nano') {
          toneClass =
            'bg-white dark:bg-zinc-800/90 border-indigo-500/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10';
        } else if (btn.accent === 'cyan') {
          toneClass =
            'bg-white dark:bg-zinc-800/90 border-cyan-500/40 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-500/10';
        } else if (btn.accent === 'emerald') {
          toneClass =
            'bg-emerald-600/15 dark:bg-emerald-600/25 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25';
        }

        return (
          <button
            key={idx}
            type="button"
            tabIndex={-1}
            onMouseDown={preserveFocus}
            onPointerDown={preserveFocus}
            onClick={btn.action}
            title={btn.title || btn.label}
            aria-label={btn.ariaLabel || btn.title || btn.label}
            aria-pressed={btn.isToggle ? isToggled : undefined}
            className={`shrink-0 min-h-[36px] min-w-[36px] px-2.5 py-1 text-xs font-mono rounded-md border flex items-center justify-center gap-1 touch-manipulation select-none transition-all duration-100 active:scale-95 active:bg-emerald-500/20 ${toneClass}`}
          >
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
            {btn.label && <span>{btn.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
