import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  X,
  Search,
  BookOpen,
  Download,
  Trash2,
  RefreshCw,
  Smartphone,
  ChevronDown,
  ChevronUp,
  CaseSensitive,
  Terminal as TermIcon,
  Copy,
  ClipboardPaste,
  Maximize2,
  Minimize2,
  MoreVertical
} from 'lucide-react';

export default function TerminalActionBar({
  tabs,
  activeTabId,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onRenameTab,
  connectionStatus, // 'connected' | 'connecting' | 'reconnecting' | 'disconnected'
  onOpenPresets,
  onClearTerminal,
  onDownloadLogs,
  onReconnect,
  onCopySelection,
  onPasteClipboard,
  fontSize = 13,
  minFontSize = 11,
  maxFontSize = 20,
  onDecreaseFont,
  onResetFont,
  onIncreaseFont,
  isFullScreen = false,
  onToggleFullScreen,
  touchBarVisible,
  onToggleTouchBar,
  searchVisible,
  searchInputRef,
  onToggleSearch,
  onSearch,
  onCloseSearch
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);

  // Inline tab rename state
  const [editingTabId, setEditingTabId] = useState(null);
  const [editingName, setEditingName] = useState('');

  // Mobile/tablet More dropdown menu state
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenuRef = useRef(null);

  // Focus search input whenever search bar opens
  useEffect(() => {
    if (searchVisible && searchInputRef?.current) {
      searchInputRef.current.focus();
      searchInputRef.current.select();
    }
  }, [searchVisible, searchInputRef]);

  // Close More menu on outside click or Escape
  useEffect(() => {
    if (!moreOpen) return;
    const handleClickOutside = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setMoreOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc, true);
    };
  }, [moreOpen]);

  const handleSearchSubmit = (e) => {
    e?.preventDefault();
    if (onSearch && searchQuery) {
      onSearch(searchQuery, { direction: 'next', caseSensitive });
    }
  };

  const handleQueryChange = (e) => {
    const val = e.target.value;
    setSearchQuery(val);
    if (onSearch) {
      onSearch(val, { direction: 'next', caseSensitive });
    }
  };

  const toggleCase = () => {
    const next = !caseSensitive;
    setCaseSensitive(next);
    if (onSearch && searchQuery) {
      onSearch(searchQuery, { direction: 'next', caseSensitive: next });
    }
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCloseSearch?.();
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      if (onSearch && searchQuery) {
        onSearch(searchQuery, { direction: 'prev', caseSensitive });
      }
    }
  };

  const startRename = (tab) => {
    setEditingTabId(tab.id);
    setEditingName(tab.name || '');
  };

  const commitRename = () => {
    if (editingTabId) {
      const trimmed = editingName.trim();
      if (trimmed && onRenameTab) {
        onRenameTab(editingTabId, trimmed);
      }
      setEditingTabId(null);
      setEditingName('');
    }
  };

  const cancelRename = () => {
    setEditingTabId(null);
    setEditingName('');
  };

  const statusDotColor =
    connectionStatus === 'connected'
      ? 'bg-emerald-500 dark:bg-emerald-400 animate-pulse'
      : connectionStatus === 'connecting' || connectionStatus === 'reconnecting'
      ? 'bg-amber-500 dark:bg-amber-400 animate-pulse'
      : 'bg-rose-500';

  const statusTextColor =
    connectionStatus === 'connected'
      ? 'text-emerald-600 dark:text-emerald-400'
      : connectionStatus === 'connecting' || connectionStatus === 'reconnecting'
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-rose-600 dark:text-rose-400';

  const statusLabel =
    connectionStatus === 'connected'
      ? 'PTY ONLINE'
      : connectionStatus === 'reconnecting'
      ? 'RECONNECTING'
      : connectionStatus === 'connecting'
      ? 'CONNECTING'
      : 'OFFLINE';

  return (
    <div className="bg-white dark:bg-[#0e1217] border-b border-zinc-200 dark:border-zinc-800 flex flex-col select-none transition-colors shrink-0 relative z-30">
      {/* Upper Single-Row Toolbar: Horizontally Scrollable Tab Strip + Compact Controls */}
      <div className="flex items-center justify-between px-1.5 sm:px-2 py-1.5 gap-1.5 sm:gap-2">
        {/* Session Tabs (Horizontally scrollable, never wraps) */}
        <div className="flex-1 min-w-0 flex items-center flex-nowrap gap-1 overflow-x-auto no-scrollbar touch-pan-x">
          {tabs.map((tab, idx) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingTabId === tab.id;
            return (
              <div
                key={tab.id}
                onClick={() => !isEditing && onSelectTab(tab.id)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  startRename(tab);
                }}
                title="Double-click to rename tab"
                className={`group flex items-center gap-1.5 px-2 sm:px-3 py-1 min-h-[36px] md:min-h-[30px] text-xs font-mono rounded-md cursor-pointer transition-all border-b-2 shrink-0 touch-manipulation ${
                  isActive
                    ? 'bg-zinc-100 dark:bg-zinc-800/80 text-emerald-600 dark:text-emerald-400 border-emerald-500 font-semibold shadow-sm'
                    : 'bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900/40 dark:hover:bg-zinc-800/40 text-zinc-600 dark:text-zinc-400 border-transparent hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <TermIcon className="w-3.5 h-3.5 shrink-0" />
                {isEditing ? (
                  <input
                    type="text"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelRename();
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    autoFocus
                    maxLength={32}
                    className="w-24 px-1 py-0 text-xs font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-emerald-500/70 rounded outline-none"
                  />
                ) : (
                  <span className="truncate max-w-[88px] sm:max-w-[120px]">
                    {tab.name || `Session ${idx + 1}`}
                  </span>
                )}
                {tabs.length > 1 && !isEditing && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                    className="p-1 md:p-0.5 rounded text-zinc-400 hover:text-rose-500 dark:text-zinc-500 dark:hover:text-rose-400 hover:bg-zinc-200 dark:hover:bg-zinc-700/50 transition-colors ml-0.5 touch-manipulation"
                    title="Close & terminate session"
                    aria-label={`Close ${tab.name || `Session ${idx + 1}`}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={onNewTab}
            className="min-h-[36px] min-w-[36px] md:min-h-[30px] md:min-w-[30px] p-1.5 flex items-center justify-center rounded-md bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/60 dark:hover:bg-zinc-800 text-zinc-600 hover:text-emerald-600 dark:text-zinc-400 dark:hover:text-emerald-400 transition-colors shrink-0 touch-manipulation"
            title="Open new terminal session"
            aria-label="New terminal tab"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right Side Controls */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Status Indicator: compact dot on mobile/tablet, full pill on lg+ */}
          <div
            title={statusLabel}
            className="flex items-center justify-center gap-1.5 px-2 min-h-[36px] md:min-h-[30px] rounded-md bg-zinc-100 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-[10px] font-mono shrink-0"
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotColor}`} />
            <span className={`hidden lg:inline ${statusTextColor}`}>{statusLabel}</span>
          </div>

          {/* Desktop-only Inline Controls (md+): Font Size, Copy, Paste */}
          <div className="hidden md:flex items-center gap-1">
            <div className="flex items-center bg-zinc-100 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 rounded-md overflow-hidden text-[11px] font-mono min-h-[30px]">
              <button
                type="button"
                onClick={onDecreaseFont}
                disabled={fontSize <= minFontSize}
                title="Decrease font size"
                className="px-1.5 py-1 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-35 transition-colors"
              >
                A-
              </button>
              <button
                type="button"
                onClick={onResetFont}
                title="Reset font size"
                className="px-1.5 py-1 text-[10px] text-zinc-600 dark:text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/70 border-x border-zinc-200 dark:border-zinc-800 transition-colors"
              >
                {fontSize}px
              </button>
              <button
                type="button"
                onClick={onIncreaseFont}
                disabled={fontSize >= maxFontSize}
                title="Increase font size"
                className="px-1.5 py-1 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-35 transition-colors"
              >
                A+
              </button>
            </div>

            <button
              type="button"
              onClick={onCopySelection}
              className="min-h-[30px] min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white border border-zinc-200 dark:border-zinc-800 transition-colors"
              title="Copy selection (Ctrl+Shift+C)"
              aria-label="Copy selection"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onPasteClipboard}
              className="min-h-[30px] min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white border border-zinc-200 dark:border-zinc-800 transition-colors"
              title="Paste from clipboard (Ctrl+Shift+V)"
              aria-label="Paste clipboard"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Always-Visible High-Frequency Controls: Search & Presets */}
          <button
            type="button"
            onClick={onToggleSearch}
            className={`min-h-[36px] min-w-[36px] md:min-h-[30px] md:min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs transition-colors border touch-manipulation ${
              searchVisible
                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'
                : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800'
            }`}
            title="Search buffer (Ctrl+Shift+F)"
            aria-label="Toggle terminal search"
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onOpenPresets}
            className="min-h-[36px] min-w-[36px] md:min-h-[30px] md:min-w-0 flex items-center justify-center gap-1 px-2 py-1 rounded-md text-xs font-mono bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 hover:text-emerald-600 dark:text-zinc-300 dark:hover:text-emerald-400 border border-zinc-200 dark:border-zinc-800 transition-colors touch-manipulation"
            title="Command Presets Library"
            aria-label="Command Presets Library"
          >
            <BookOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="hidden lg:inline">Presets</span>
          </button>

          {/* Desktop-only Inline Controls (md+): Download, Clear, Reconnect, Touch Bar */}
          <div className="hidden md:flex items-center gap-1">
            <button
              type="button"
              onClick={onDownloadLogs}
              className="min-h-[30px] min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs font-mono bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white border border-zinc-200 dark:border-zinc-800 transition-colors"
              title="Export session buffer to .log"
              aria-label="Download terminal log"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onClearTerminal}
              className="min-h-[30px] min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs font-mono bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 hover:text-rose-600 dark:text-zinc-300 dark:hover:text-rose-400 border border-zinc-200 dark:border-zinc-800 transition-colors"
              title="Clear terminal screen"
              aria-label="Clear terminal screen"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onReconnect}
              className="min-h-[30px] min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs font-mono bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white border border-zinc-200 dark:border-zinc-800 transition-colors"
              title="Reconnect WebSocket / Refresh PTY"
              aria-label="Reconnect terminal"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleTouchBar}
              className={`min-h-[30px] min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs font-mono transition-colors border ${
                touchBarVisible
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'
                  : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800'
              }`}
              title="Toggle Mobile Touch Bar"
              aria-label="Toggle mobile touch bar"
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Always-Visible Full-Screen Toggle */}
          {onToggleFullScreen && (
            <button
              type="button"
              onClick={onToggleFullScreen}
              className={`min-h-[36px] min-w-[36px] md:min-h-[30px] md:min-w-[30px] p-1.5 flex items-center justify-center rounded-md text-xs transition-colors border touch-manipulation ${
                isFullScreen
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'
                  : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800'
              }`}
              title={isFullScreen ? 'Exit Full-Screen' : 'Full-Screen Terminal'}
              aria-label={isFullScreen ? 'Exit Full-Screen' : 'Full-Screen Terminal'}
            >
              {isFullScreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          {/* Mobile/Tablet (< md) More Overflow Dropdown */}
          <div ref={moreMenuRef} className="relative md:hidden">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              aria-label="More terminal actions"
              title="More terminal actions"
              className={`min-h-[36px] min-w-[36px] p-1.5 flex items-center justify-center rounded-md text-xs transition-colors border touch-manipulation ${
                moreOpen
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'
                  : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/80 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800'
              }`}
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {moreOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-56 z-50 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl py-1.5 text-xs text-zinc-800 dark:text-zinc-200 animate-in fade-in zoom-in-95 duration-100"
              >
                {/* Status summary header */}
                <div className="px-3 py-1.5 mb-1 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between font-mono text-[10px]">
                  <span className="text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">Terminal</span>
                  <span className={`font-semibold ${statusTextColor}`}>{statusLabel}</span>
                </div>

                {/* Font Size Inline Row */}
                <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-zinc-200/80 dark:border-zinc-800/80">
                  <span className="text-zinc-600 dark:text-zinc-400 font-medium">Font Size</span>
                  <div className="flex items-center bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-md overflow-hidden font-mono">
                    <button
                      type="button"
                      onClick={onDecreaseFont}
                      disabled={fontSize <= minFontSize}
                      className="min-h-[32px] px-2.5 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-35 touch-manipulation"
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      onClick={onResetFont}
                      className="min-h-[32px] px-2 text-[11px] text-zinc-700 dark:text-zinc-300 border-x border-zinc-200 dark:border-zinc-800 touch-manipulation"
                    >
                      {fontSize}px
                    </button>
                    <button
                      type="button"
                      onClick={onIncreaseFont}
                      disabled={fontSize >= maxFontSize}
                      className="min-h-[32px] px-2.5 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-35 touch-manipulation"
                    >
                      A+
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onCopySelection?.();
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-left touch-manipulation"
                >
                  <Copy className="w-4 h-4 text-zinc-400 shrink-0" />
                  <span>Copy Selection</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onPasteClipboard?.();
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-left touch-manipulation"
                >
                  <ClipboardPaste className="w-4 h-4 text-cyan-500 shrink-0" />
                  <span>Paste Clipboard</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onDownloadLogs?.();
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-left touch-manipulation"
                >
                  <Download className="w-4 h-4 text-blue-500 shrink-0" />
                  <span>Download .log</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onClearTerminal?.();
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-left touch-manipulation"
                >
                  <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>Clear Screen</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onReconnect?.();
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-left touch-manipulation"
                >
                  <RefreshCw className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span>Reconnect PTY</span>
                </button>

                <div className="my-1 border-t border-zinc-200 dark:border-zinc-800/80" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onToggleTouchBar?.();
                  }}
                  className="w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-left touch-manipulation"
                >
                  <span className="flex items-center gap-2.5">
                    <Smartphone className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>Touch Bar</span>
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                      touchBarVisible
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-500'
                    }`}
                  >
                    {touchBarVisible ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* In-Terminal Search Bar (When Open) */}
      {searchVisible && (
        <form
          onSubmit={handleSearchSubmit}
          className="px-2 sm:px-3 py-1.5 sm:py-2 bg-zinc-100/90 dark:bg-zinc-950/90 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center gap-1.5 sm:gap-2 text-xs font-mono animate-in slide-in-from-top-1"
        >
          <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            autoFocus
            placeholder="Search output..."
            value={searchQuery}
            onChange={handleQueryChange}
            onKeyDown={handleSearchKeyDown}
            className="flex-1 min-w-0 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 rounded px-2.5 py-1.5 sm:py-1 text-zinc-900 dark:text-zinc-200 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-emerald-500/60"
          />

          <button
            type="button"
            onClick={toggleCase}
            className={`min-h-[34px] min-w-[34px] sm:min-h-0 sm:min-w-0 px-2 py-1 flex items-center justify-center rounded border text-[11px] transition-colors touch-manipulation ${
              caseSensitive
                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/40 font-semibold'
                : 'bg-white dark:bg-zinc-900 text-zinc-500 border-zinc-300 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-300'
            }`}
            title="Match Case"
          >
            <CaseSensitive className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onSearch && searchQuery && onSearch(searchQuery, { direction: 'prev', caseSensitive })}
            className="min-h-[34px] min-w-[34px] sm:min-h-0 sm:min-w-0 p-1.5 sm:p-1 flex items-center justify-center rounded bg-white hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-800 transition-colors touch-manipulation"
            title="Previous Match (Shift+Enter)"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onSearch && searchQuery && onSearch(searchQuery, { direction: 'next', caseSensitive })}
            className="min-h-[34px] min-w-[34px] sm:min-h-0 sm:min-w-0 p-1.5 sm:p-1 flex items-center justify-center rounded bg-white hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-800 transition-colors touch-manipulation"
            title="Next Match (Enter)"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onCloseSearch}
            className="min-h-[34px] min-w-[34px] sm:min-h-0 sm:min-w-0 p-1.5 sm:p-1 flex items-center justify-center rounded text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300 transition-colors touch-manipulation"
            title="Close Search (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}
    </div>
  );
}
