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
      className="w-full shrink-0 bg-[#F4F4F5] dark:bg-[#111114] border-t border-[#E4E4E7] dark:border-[#27272A] px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] flex flex-nowrap items-center gap-1.5 overflow-x-auto select-none no-scrollbar touch-manipulation shadow-inner transition-colors"
    >
      {buttons.map((btn, idx) => {
        const Icon = btn.icon;
        const isToggled = Boolean(btn.isActive);

        let toneClass =
          'bg-[#FFFFFF] hover:bg-[#E4E4E7]/70 dark:bg-[#18181B] dark:hover:bg-[#27272A] text-[#09090B] dark:text-[#F4F4F5] border-[#E4E4E7] dark:border-[#27272A]';

        if (btn.isToggle) {
          toneClass = isToggled
            ? 'bg-[#06B6D4] text-[#09090B] font-bold border-[#06B6D4] shadow-[0_0_10px_rgba(6,182,212,0.4)]'
            : 'bg-[#FFFFFF] hover:bg-[#E4E4E7]/70 dark:bg-[#18181B] dark:hover:bg-[#27272A] text-[#09090B] dark:text-[#F4F4F5] border-[#E4E4E7] dark:border-[#27272A]';
        } else if (btn.accent === 'amber') {
          toneClass =
            'bg-[#FFFFFF] dark:bg-[#18181B] border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10';
        } else if (btn.accent === 'nano') {
          toneClass =
            'bg-[#FFFFFF] dark:bg-[#18181B] border-indigo-500/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10';
        } else if (btn.accent === 'cyan') {
          toneClass =
            'bg-[#FFFFFF] dark:bg-[#18181B] border-[#06B6D4]/40 text-[#0284C7] dark:text-[#06B6D4] hover:bg-[#06B6D4]/10';
        } else if (btn.accent === 'emerald') {
          toneClass =
            'bg-[#10B981]/15 dark:bg-[#10B981]/20 border-[#10B981]/40 text-[#059669] dark:text-[#10B981] hover:bg-[#10B981]/25';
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
            className={`shrink-0 min-h-[36px] min-w-[36px] px-2.5 py-1 text-xs font-mono rounded-md border flex items-center justify-center gap-1 touch-manipulation select-none transition-all duration-100 active:scale-95 active:bg-[#06B6D4]/20 ${toneClass}`}
          >
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
            {btn.label && <span>{btn.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
