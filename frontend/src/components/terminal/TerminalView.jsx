import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { SerializeAddon } from '@xterm/addon-serialize';
import { ArrowDown } from 'lucide-react';
import '@xterm/xterm/css/xterm.css';

import TerminalActionBar from './TerminalActionBar';
import VirtualTouchBar from './VirtualTouchBar';
import PresetsDropdown from './PresetsDropdown';
import { useTheme } from '../../context/ThemeProvider';

const darkTerminalTheme = {
  background: '#09090b',
  foreground: '#f4f4f5',
  cursor: '#10b981',
  cursorAccent: '#09090b',
  selectionBackground: 'rgba(16, 185, 129, 0.35)',
  black: '#18181b',
  red: '#f87171',
  green: '#34d399',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#f4f4f5',
  brightBlack: '#71717a',
  brightRed: '#ef4444',
  brightGreen: '#10b981',
  brightYellow: '#f59e0b',
  brightBlue: '#3b82f6',
  brightMagenta: '#a855f7',
  brightCyan: '#06b6d4',
  brightWhite: '#ffffff'
};

const lightTerminalTheme = {
  background: '#fafafa',
  foreground: '#18181b',
  cursor: '#059669',
  cursorAccent: '#fafafa',
  selectionBackground: 'rgba(5, 150, 105, 0.25)',
  black: '#18181b',
  red: '#dc2626',
  green: '#16a34a',
  yellow: '#d97706',
  blue: '#2563eb',
  magenta: '#9333ea',
  cyan: '#0891b2',
  white: '#e4e4e7',
  brightBlack: '#71717a',
  brightRed: '#b91c1c',
  brightGreen: '#15803d',
  brightYellow: '#b45309',
  brightBlue: '#1d4ed8',
  brightMagenta: '#7e22ce',
  brightCyan: '#0e7490',
  brightWhite: '#09090b'
};

const STORAGE_TABS_KEY = 'nexus_terminal_tabs';
const STORAGE_ACTIVE_TAB_KEY = 'nexus_terminal_active_tab';
const STORAGE_FONT_SIZE_KEY = 'nexus_terminal_font_size';

const MIN_FONT_SIZE = 11;
const MAX_FONT_SIZE = 20;
const DESKTOP_DEFAULT_FONT_SIZE = 13;
const MOBILE_DEFAULT_FONT_SIZE = 11;

const KEEPALIVE_INTERVAL_MS = 25000;
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 8000];

const SEARCH_DECORATIONS = {
  matchBackground: '#f59e0b',
  matchBorder: '#d97706',
  activeMatchBackground: '#10b981',
  activeMatchBorder: '#059669'
};

function getResponsiveDefaultFontSize() {
  if (typeof window !== 'undefined' && window.innerWidth < 640) {
    return MOBILE_DEFAULT_FONT_SIZE;
  }
  return DESKTOP_DEFAULT_FONT_SIZE;
}

function getInitialFontSize() {
  try {
    const stored = localStorage.getItem(STORAGE_FONT_SIZE_KEY);
    if (stored !== null) {
      const raw = parseInt(stored, 10);
      if (Number.isFinite(raw) && raw >= MIN_FONT_SIZE && raw <= MAX_FONT_SIZE) {
        return raw;
      }
    }
  } catch {}
  return getResponsiveDefaultFontSize();
}

function getNextTabNumber(tabList, currentCounter = 0) {
  let maxNum = currentCounter;
  for (const t of tabList) {
    const match = typeof t?.name === 'string' && t.name.match(/^bash\s+#(\d+)$/i);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

const CTRL_SYMBOL_MAP = {
  '@': '\x00',
  '[': '\x1b',
  '\\': '\x1c',
  ']': '\x1d',
  '^': '\x1e',
  '_': '\x1f',
  '?': '\x7f'
};

function mapCtrlChar(ch) {
  if (!ch || typeof ch !== 'string') return null;
  const upper = ch.toUpperCase();
  const code = upper.charCodeAt(0);
  if (code >= 65 && code <= 90) {
    // A-Z -> 0x01..0x1A (^A..^Z)
    return String.fromCharCode(code - 64);
  }
  if (Object.prototype.hasOwnProperty.call(CTRL_SYMBOL_MAP, ch)) {
    return CTRL_SYMBOL_MAP[ch];
  }
  return null;
}

export default function TerminalView({ token, onShowToast, initialCommand, onClearInitialCommand }) {
  const { resolvedTheme } = useTheme();
  const wrapperRef = useRef(null);
  const containerRef = useRef(null);
  const terminalInstanceRef = useRef(null);
  const fitAddonRef = useRef(null);
  const searchAddonRef = useRef(null);
  const serializeAddonRef = useRef(null);
  const searchInputRef = useRef(null);

  const wsRef = useRef(null);
  const pingIntervalRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const reconnectAttemptRef = useRef(0);
  const intentionalCloseRef = useRef(false);
  const resolvedThemeRef = useRef(resolvedTheme);

  // Sticky one-shot CTRL / ALT modifiers (shared across VirtualTouchBar + soft keyboard via Xterm onData)
  const [ctrlActive, setCtrlActive] = useState(false);
  const [altActive, setAltActive] = useState(false);
  const ctrlActiveRef = useRef(false);
  const altActiveRef = useRef(false);

  // Keep refs strictly synchronized with React state to guarantee zero stale closures in term.onData
  useEffect(() => {
    ctrlActiveRef.current = ctrlActive;
  }, [ctrlActive]);

  useEffect(() => {
    altActiveRef.current = altActive;
  }, [altActive]);

  // Soft-keyboard visualViewport layout state
  const [viewportStyle, setViewportStyle] = useState(undefined);

  // Floating "↓ Bottom" scroll indicator state
  const [isScrolledUp, setIsScrolledUp] = useState(false);

  // Tabs state
  const [tabs, setTabs] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_TABS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {
      console.warn('Failed to parse saved terminal tabs:', e);
    }
    return [{ id: 'default-' + Math.random().toString(36).substring(2, 9), name: 'bash #1' }];
  });

  const nextTabNumberRef = useRef(getNextTabNumber(tabs, 0) - 1);

  const [activeTabId, setActiveTabId] = useState(() => {
    try {
      const savedActive = localStorage.getItem(STORAGE_ACTIVE_TAB_KEY);
      if (savedActive && tabs.some((t) => t.id === savedActive)) return savedActive;
    } catch {}
    return tabs[0]?.id || 'default';
  });

  const [connectionStatus, setConnectionStatus] = useState('connecting'); // 'connected' | 'connecting' | 'reconnecting' | 'disconnected'
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [searchVisible, setSearchVisible] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);

  // Smart Mobile Touch Bar default: visible on mobile/coarse pointers, hidden by default on desktop
  const [touchBarVisible, setTouchBarVisible] = useState(() => {
    if (typeof window === 'undefined') return false;
    const isNarrow = window.innerWidth < 768;
    const isCoarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    return isNarrow || isCoarse;
  });

  // Font Size state (11px - 20px, persisted only when user explicitly changes it)
  const [fontSize, setFontSize] = useState(getInitialFontSize);
  const fontSizeRef = useRef(fontSize);
  const hasCustomFontRef = useRef(false);

  const fitAndResize = useCallback(() => {
    const term = terminalInstanceRef.current;
    const fitAddon = fitAddonRef.current;
    if (!term || !fitAddon) return;
    try {
      fitAddon.fit();
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'resize',
            cols: term.cols,
            rows: term.rows
          })
        );
      }
    } catch {}
  }, []);

  // Transform outgoing terminal input if sticky CTRL or ALT is armed, then disarm immediately
  const transformWithStickyModifiers = useCallback((rawData) => {
    if (!rawData || typeof rawData !== 'string') return rawData;

    if (ctrlActiveRef.current) {
      // Disarm immediately (both ref and state)
      ctrlActiveRef.current = false;
      setCtrlActive(false);

      // Handle single printable char OR first character from mobile IME composition/burst
      const firstChar = rawData[0];
      const mapped = mapCtrlChar(firstChar);
      if (mapped !== null) {
        const remainder = rawData.slice(1);
        // Drop auto-inserted trailing space from mobile IME keyboards; keep any non-space remainder
        return remainder.trim().length > 0 ? mapped + remainder : mapped;
      }
      return rawData;
    }

    if (altActiveRef.current) {
      // Disarm immediately (both ref and state)
      altActiveRef.current = false;
      setAltActive(false);

      // Avoid double-prefixing if input already starts with ESC
      if (rawData.startsWith('\x1b')) {
        return rawData;
      }
      return `\x1b${rawData}`;
    }

    return rawData;
  }, []);

  const handleToggleCtrl = useCallback(() => {
    setCtrlActive((prev) => {
      const next = !prev;
      ctrlActiveRef.current = next;
      if (next) {
        altActiveRef.current = false;
        setAltActive(false);
      }
      return next;
    });
  }, []);

  const handleToggleAlt = useCallback(() => {
    setAltActive((prev) => {
      const next = !prev;
      altActiveRef.current = next;
      if (next) {
        ctrlActiveRef.current = false;
        setCtrlActive(false);
      }
      return next;
    });
  }, []);

  // Dynamic theme update for Xterm canvas
  useEffect(() => {
    resolvedThemeRef.current = resolvedTheme;
    if (terminalInstanceRef.current) {
      terminalInstanceRef.current.options.theme =
        resolvedTheme === 'dark' ? darkTerminalTheme : lightTerminalTheme;
    }
  }, [resolvedTheme]);

  // Dynamic fontSize update + persistence + refit
  useEffect(() => {
    fontSizeRef.current = fontSize;
    if (hasCustomFontRef.current) {
      try {
        localStorage.setItem(STORAGE_FONT_SIZE_KEY, String(fontSize));
      } catch {}
    }
    if (terminalInstanceRef.current) {
      terminalInstanceRef.current.options.fontSize = fontSize;
      requestAnimationFrame(() => fitAndResize());
    }
  }, [fontSize, fitAndResize]);

  // Soft-keyboard-aware visualViewport tracking (mobile/tablet < 1024px & Full-Screen mode)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    let vvTimer = null;

    const syncVisualViewport = () => {
      const isCompactViewport = window.innerWidth < 1024;
      const keyboardOpen = vv.height < window.innerHeight - 60;

      if (isFullScreen) {
        setViewportStyle({
          top: `${Math.max(0, Math.round(vv.offsetTop))}px`,
          height: `${Math.max(200, Math.floor(vv.height))}px`
        });
      } else if (isCompactViewport && keyboardOpen && wrapperRef.current) {
        const rect = wrapperRef.current.getBoundingClientRect();
        const topEdge = Math.max(0, rect.top);
        const availableHeight = Math.max(180, Math.floor(vv.offsetTop + vv.height - topEdge));
        setViewportStyle({
          height: `${availableHeight}px`,
          maxHeight: `${availableHeight}px`
        });
      } else {
        setViewportStyle(undefined);
      }

      if (vvTimer) clearTimeout(vvTimer);
      vvTimer = setTimeout(() => {
        fitAndResize();
      }, 60);
    };

    syncVisualViewport();
    vv.addEventListener('resize', syncVisualViewport);
    vv.addEventListener('scroll', syncVisualViewport);

    return () => {
      if (vvTimer) clearTimeout(vvTimer);
      vv.removeEventListener('resize', syncVisualViewport);
      vv.removeEventListener('scroll', syncVisualViewport);
    };
  }, [isFullScreen, fitAndResize]);

  // Trigger fit & resize whenever layout-affecting UI toggles change
  useEffect(() => {
    const raf = requestAnimationFrame(() => fitAndResize());
    const timer = setTimeout(() => fitAndResize(), 60);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [isFullScreen, touchBarVisible, searchVisible, fitAndResize]);

  // Sync tabs to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TABS_KEY, JSON.stringify(tabs));
    } catch {}
  }, [tabs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ACTIVE_TAB_KEY, activeTabId);
    } catch {}
  }, [activeTabId]);

  // Initial command execution bridge (e.g. docker exec -it <container> /bin/sh)
  useEffect(() => {
    if (initialCommand && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const timer = setTimeout(() => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'input', data: `${initialCommand}\r` }));
          onClearInitialCommand?.();
        }
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [initialCommand, connectionStatus, onClearInitialCommand]);

  // Copy & Paste helpers
  const handleCopySelection = useCallback(async () => {
    const term = terminalInstanceRef.current;
    const selection = term?.getSelection?.() || '';
    if (!selection) {
      onShowToast?.('No terminal text selected to copy', 'info');
      return;
    }
    try {
      await navigator.clipboard.writeText(selection);
      onShowToast?.('Selection copied to clipboard', 'success');
    } catch {
      onShowToast?.('Clipboard copy permission denied', 'error');
    }
  }, [onShowToast]);

  const handlePasteClipboard = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'input', data: text }));
      }
      terminalInstanceRef.current?.focus();
    } catch {
      onShowToast?.('Clipboard read permission denied — use browser paste', 'warning');
    }
  }, [onShowToast]);

  const clearTimers = useCallback(() => {
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
  }, []);

  // Connect WebSocket & bind to terminal (passes JWT via Sec-WebSocket-Protocol, never query string)
  const connectWebSocket = useCallback(
    (term, sessionId, { isReconnect = false } = {}) => {
      if (!token || !term) return;

      clearTimers();

      if (wsRef.current) {
        intentionalCloseRef.current = true;
        try {
          wsRef.current.close(1000, 'Reconnecting');
        } catch {}
        wsRef.current = null;
      }

      intentionalCloseRef.current = false;
      setConnectionStatus(isReconnect ? 'reconnecting' : 'connecting');

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let host = window.location.host;
      if (window.location.port === '5173') {
        host = `${window.location.hostname}:8787`;
      }

      const cols = term.cols || 80;
      const rows = term.rows || 24;
      const wsUrl = `${protocol}//${host}/api/terminal/ws?sessionId=${encodeURIComponent(
        sessionId
      )}&cols=${cols}&rows=${rows}`;

      const ws = new WebSocket(wsUrl, ['nexus-terminal', token]);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        reconnectAttemptRef.current = 0;
        setConnectionStatus('connected');
        if (!isReconnect) {
          onShowToast?.('Terminal connected to root shell', 'success');
        } else {
          term.write('\r\n\x1b[32m[Reconnected to terminal session]\x1b[0m\r\n');
          onShowToast?.('Terminal reconnected', 'success');
        }

        fitAndResize();

        // 25s heartbeat ping to prevent Nginx idle proxy timeouts
        pingIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }));
            } catch {}
          }
        }, KEEPALIVE_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'output' || msg.type === 'data') {
            term.write(msg.data);
          } else if (msg.type === 'pong' || msg.type === 'session_init') {
            // Keepalive / handshake metadata
          } else if (msg.type === 'session_closed' || msg.type === 'exit') {
            intentionalCloseRef.current = true;
            clearTimers();
            const detail =
              msg.exitCode !== undefined ? ` (exit code ${msg.exitCode})` : '';
            term.write(
              `\r\n\x1b[33m[Session closed${detail} — click Reconnect or open a new tab]\x1b[0m\r\n`
            );
            setConnectionStatus('disconnected');
          } else if (msg.type === 'error') {
            intentionalCloseRef.current = true;
            clearTimers();
            term.write(`\r\n\x1b[31m[${msg.message || 'Terminal session error'}]\x1b[0m\r\n`);
            onShowToast?.(msg.message || 'Terminal session error', 'error');
            setConnectionStatus('disconnected');
          }
        } catch {
          term.write(event.data);
        }
      };

      ws.onerror = (err) => {
        if (wsRef.current !== ws) return;
        console.warn('Terminal WebSocket error:', err);
      };

      ws.onclose = (event) => {
        if (wsRef.current !== ws) return;
        if (pingIntervalRef.current) {
          clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }

        const isAuthFailure = event.code === 4001 || event.code === 4401 || event.code === 4003;
        const isLimitFailure = event.code === 4029;

        if (event.code === 4001 || event.code === 4401) {
          term.write('\r\n\x1b[31m[Session terminated: Authentication required or invalid token]\x1b[0m\r\n');
        } else if (event.code === 4003) {
          term.write('\r\n\x1b[31m[Session terminated: Client IP is not in whitelist]\x1b[0m\r\n');
        }

        if (intentionalCloseRef.current || isAuthFailure || isLimitFailure || event.code === 1000) {
          setConnectionStatus('disconnected');
          return;
        }

        // Exponential backoff auto-reconnect (max 5 attempts)
        const attempt = reconnectAttemptRef.current;
        if (attempt < MAX_RECONNECT_ATTEMPTS) {
          const delayMs = RECONNECT_DELAYS_MS[attempt] || 8000;
          reconnectAttemptRef.current = attempt + 1;
          setConnectionStatus('reconnecting');
          term.write(
            `\r\n\x1b[33m[Connection lost. Reconnecting in ${delayMs / 1000}s (attempt ${attempt + 1}/${MAX_RECONNECT_ATTEMPTS})...]\x1b[0m\r\n`
          );
          reconnectTimeoutRef.current = setTimeout(() => {
            if (terminalInstanceRef.current === term) {
              connectWebSocket(term, sessionId, { isReconnect: true });
            }
          }, delayMs);
        } else {
          setConnectionStatus('disconnected');
          term.write(
            '\r\n\x1b[31m[Unable to reconnect after 5 attempts — click Reconnect to retry]\x1b[0m\r\n'
          );
        }
      };
    },
    [token, onShowToast, clearTimers, fitAndResize]
  );

  // Initialize Terminal instance per active tab
  useEffect(() => {
    if (!containerRef.current) return;

    setIsScrolledUp(false);

    if (terminalInstanceRef.current) {
      terminalInstanceRef.current.dispose();
      terminalInstanceRef.current = null;
    }

    const term = new Terminal({
      theme: resolvedThemeRef.current === 'dark' ? darkTerminalTheme : lightTerminalTheme,
      fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace",
      fontSize: fontSizeRef.current,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: 'block',
      convertEol: true,
      allowProposedApi: true,
      scrollback: 10000
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const serializeAddon = new SerializeAddon();
    const webLinksAddon = new WebLinksAddon();
    const unicode11Addon = new Unicode11Addon();

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(serializeAddon);
    term.loadAddon(webLinksAddon);
    term.loadAddon(unicode11Addon);
    term.unicode.activeVersion = '11';

    try {
      const webglAddon = new WebglAddon();
      webglAddon.onContextLoss(() => {
        webglAddon.dispose();
      });
      term.loadAddon(webglAddon);
    } catch (e) {
      console.warn('WebGL addon context restricted, falling back to standard canvas renderer', e);
    }

    term.open(containerRef.current);

    // Mobile Input Hygiene: disable mobile autocorrect/autocapitalize/spellcheck on Xterm's hidden textarea
    const helperTextarea = containerRef.current.querySelector('.xterm-helper-textarea');
    if (helperTextarea) {
      helperTextarea.setAttribute('autocorrect', 'off');
      helperTextarea.setAttribute('autocapitalize', 'none');
      helperTextarea.setAttribute('autocomplete', 'off');
      helperTextarea.setAttribute('spellcheck', 'false');
      helperTextarea.setAttribute('enterkeyhint', 'send');
      helperTextarea.setAttribute('inputmode', 'text');
    }

    fitAddon.fit();

    terminalInstanceRef.current = term;
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;
    serializeAddonRef.current = serializeAddon;

    // Monitor scroll position for floating "↓ Bottom" pill
    const updateScrollIndicator = () => {
      const buf = term.buffer?.active;
      if (!buf) return;
      setIsScrolledUp(buf.viewportY < buf.baseY);
    };
    const scrollDisposable = term.onScroll(updateScrollIndicator);
    const writeDisposable = term.onWriteParsed(updateScrollIndicator);

    // Custom keyboard shortcuts inside Xterm (Ctrl/Cmd+Shift+F, Ctrl+Shift+C, Ctrl+Shift+V)
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;
      const keyLower = ev.key.toLowerCase();

      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && keyLower === 'f') {
        ev.preventDefault();
        setSearchVisible(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return false;
      }

      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && keyLower === 'c') {
        const selection = term.getSelection();
        if (selection) {
          ev.preventDefault();
          navigator.clipboard?.writeText(selection).then(
            () => onShowToast?.('Selection copied to clipboard', 'success'),
            () => onShowToast?.('Clipboard copy permission denied', 'error')
          );
          return false;
        }
      }

      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && keyLower === 'v') {
        ev.preventDefault();
        navigator.clipboard?.readText().then(
          (text) => {
            if (text && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'input', data: text }));
            }
          },
          () => onShowToast?.('Clipboard read permission denied', 'warning')
        );
        return false;
      }

      return true;
    });

    // Handle user input (applies armed sticky CTRL/ALT modifiers from VirtualTouchBar)
    term.onData((data) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        const transformed = transformWithStickyModifiers(data);
        wsRef.current.send(JSON.stringify({ type: 'input', data: transformed }));
      }
    });

    term.onBinary((data) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'input', data }));
      }
    });

    // Resize observer
    let resizeTimer = null;
    const handleResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        fitAndResize();
      }, 60);
    };

    const resizeObserver = new ResizeObserver(() => handleResize());
    resizeObserver.observe(containerRef.current);
    window.addEventListener('resize', handleResize);

    // Connect WebSocket
    reconnectAttemptRef.current = 0;
    connectWebSocket(term, activeTabId, { isReconnect: false });

    return () => {
      scrollDisposable.dispose();
      writeDisposable.dispose();
      window.removeEventListener('resize', handleResize);
      resizeObserver.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      clearTimers();
      intentionalCloseRef.current = true;
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Switching tab or unmounting');
        } catch {}
        wsRef.current = null;
      }
      term.dispose();
      terminalInstanceRef.current = null;
    };
  }, [activeTabId, connectWebSocket, clearTimers, fitAndResize, onShowToast, transformWithStickyModifiers]);

  // Global shortcut for Ctrl+Shift+F / Cmd+Shift+F
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchVisible(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Tab management
  const handleSelectTab = (tabId) => {
    setActiveTabId(tabId);
  };

  const handleNewTab = () => {
    const nextNum = getNextTabNumber(tabs, nextTabNumberRef.current);
    nextTabNumberRef.current = nextNum;
    const newId = 'session-' + Math.random().toString(36).substring(2, 9);
    const newName = `bash #${nextNum}`;
    setTabs((prev) => [...prev, { id: newId, name: newName }]);
    setActiveTabId(newId);
  };

  const handleCloseTab = (tabId) => {
    if (tabs.length <= 1) return;

    if (tabId === activeTabId && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      intentionalCloseRef.current = true;
      try {
        wsRef.current.send(JSON.stringify({ type: 'kill', sessionId: tabId }));
      } catch {}
    } else if (token) {
      fetch(`/api/terminal/sessions/${encodeURIComponent(tabId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      }).catch(() => {});
    }

    const nextTabs = tabs.filter((t) => t.id !== tabId);
    setTabs(nextTabs);
    if (activeTabId === tabId) {
      setActiveTabId(nextTabs[nextTabs.length - 1].id);
    }
  };

  const handleRenameTab = (tabId, newName) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, name: newName } : t)));
  };

  // Action handlers
  const handleClear = () => {
    if (terminalInstanceRef.current) {
      terminalInstanceRef.current.clear();
      setIsScrolledUp(false);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'input', data: '\x0C' }));
      }
    }
  };

  const handleDownloadLogs = () => {
    if (!serializeAddonRef.current) return;
    try {
      const output = serializeAddonRef.current.serialize();
      const blob = new Blob([output], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `terminal-${activeTabId}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onShowToast?.('Terminal log exported successfully', 'success');
    } catch (e) {
      console.error('Failed to export log:', e);
      onShowToast?.('Failed to export log', 'error');
    }
  };

  const handleReconnect = () => {
    if (terminalInstanceRef.current) {
      reconnectAttemptRef.current = 0;
      connectWebSocket(terminalInstanceRef.current, activeTabId, { isReconnect: false });
    }
  };

  const handleExecutePreset = (command, executeNow) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const payload = executeNow ? `${command}\r` : command;
      wsRef.current.send(JSON.stringify({ type: 'input', data: payload }));
      terminalInstanceRef.current?.focus();
    }
  };

  const handleSendInput = (data) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const transformed = transformWithStickyModifiers(data);
      wsRef.current.send(JSON.stringify({ type: 'input', data: transformed }));
    }
  };

  const handleFocusTerminal = () => {
    terminalInstanceRef.current?.focus();
  };

  const handleScrollToBottom = () => {
    if (terminalInstanceRef.current) {
      terminalInstanceRef.current.scrollToBottom();
      setIsScrolledUp(false);
      terminalInstanceRef.current.focus();
    }
  };

  // In-terminal search (decoupled from toggle)
  const handleToggleSearch = () => {
    setSearchVisible((prev) => {
      const next = !prev;
      if (!next) {
        searchAddonRef.current?.clearDecorations?.();
        terminalInstanceRef.current?.focus();
      }
      return next;
    });
  };

  const handleSearch = (query, { direction = 'next', caseSensitive = false } = {}) => {
    if (!searchAddonRef.current) return;
    if (!query) {
      searchAddonRef.current.clearDecorations?.();
      return;
    }
    const opts = { caseSensitive, decorations: SEARCH_DECORATIONS };
    if (direction === 'prev') {
      searchAddonRef.current.findPrevious(query, opts);
    } else {
      searchAddonRef.current.findNext(query, opts);
    }
  };

  const handleCloseSearch = () => {
    setSearchVisible(false);
    searchAddonRef.current?.clearDecorations?.();
    terminalInstanceRef.current?.focus();
  };

  const handleDecreaseFont = () => {
    hasCustomFontRef.current = true;
    setFontSize((s) => Math.max(MIN_FONT_SIZE, s - 1));
  };

  const handleIncreaseFont = () => {
    hasCustomFontRef.current = true;
    setFontSize((s) => Math.min(MAX_FONT_SIZE, s + 1));
  };

  const handleResetFont = () => {
    hasCustomFontRef.current = true;
    setFontSize(getResponsiveDefaultFontSize());
  };

  return (
    <div
      ref={wrapperRef}
      style={viewportStyle}
      className={
        isFullScreen
          ? 'fixed left-0 right-0 inset-y-0 z-40 bg-zinc-50 dark:bg-[#09090b] flex flex-col p-0 sm:p-3 overflow-hidden transition-colors'
          : 'flex flex-col h-full flex-1 min-h-0 w-full bg-zinc-50 dark:bg-[#09090b] sm:border border-zinc-200 dark:border-zinc-800 sm:rounded-xl overflow-hidden shadow-2xl transition-colors'
      }
    >
      <div
        className={
          isFullScreen
            ? 'flex flex-col flex-1 min-h-0 w-full bg-zinc-50 dark:bg-[#09090b] sm:border border-zinc-200 dark:border-zinc-800 sm:rounded-xl overflow-hidden shadow-2xl'
            : 'flex flex-col flex-1 min-h-0 w-full overflow-hidden'
        }
      >
        {/* Top Action Bar */}
        <TerminalActionBar
          tabs={tabs}
          activeTabId={activeTabId}
          onSelectTab={handleSelectTab}
          onNewTab={handleNewTab}
          onCloseTab={handleCloseTab}
          onRenameTab={handleRenameTab}
          connectionStatus={connectionStatus}
          onOpenPresets={() => setPresetsOpen(true)}
          onClearTerminal={handleClear}
          onDownloadLogs={handleDownloadLogs}
          onReconnect={handleReconnect}
          onCopySelection={handleCopySelection}
          onPasteClipboard={handlePasteClipboard}
          fontSize={fontSize}
          minFontSize={MIN_FONT_SIZE}
          maxFontSize={MAX_FONT_SIZE}
          onDecreaseFont={handleDecreaseFont}
          onResetFont={handleResetFont}
          onIncreaseFont={handleIncreaseFont}
          isFullScreen={isFullScreen}
          onToggleFullScreen={() => setIsFullScreen((v) => !v)}
          touchBarVisible={touchBarVisible}
          onToggleTouchBar={() => setTouchBarVisible((v) => !v)}
          searchVisible={searchVisible}
          searchInputRef={searchInputRef}
          onToggleSearch={handleToggleSearch}
          onSearch={handleSearch}
          onCloseSearch={handleCloseSearch}
        />

        {/* Terminal Viewport + Floating Jump-to-Bottom Pill */}
        <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-zinc-50 dark:bg-[#09090b] transition-colors">
          <div
            ref={containerRef}
            onClick={handleFocusTerminal}
            className="w-full h-full p-1.5 sm:p-2 overflow-hidden"
          />

          {isScrolledUp && (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => e.preventDefault()}
              onClick={handleScrollToBottom}
              title="Jump to latest output"
              className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-mono font-medium bg-zinc-900/90 dark:bg-zinc-800/95 hover:bg-emerald-600 text-white border border-zinc-700/80 shadow-lg backdrop-blur-sm touch-manipulation active:scale-95 transition-all animate-in fade-in zoom-in-95 duration-150"
            >
              <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />
              <span>Bottom</span>
            </button>
          )}
        </div>

        {/* Pro-Grade Focus-Safe Virtual Touch Bar */}
        {touchBarVisible && (
          <VirtualTouchBar
            onSendInput={handleSendInput}
            onFocusTerminal={handleFocusTerminal}
            onPasteClipboard={handlePasteClipboard}
            ctrlActive={ctrlActive}
            altActive={altActive}
            onToggleCtrl={handleToggleCtrl}
            onToggleAlt={handleToggleAlt}
          />
        )}
      </div>

      {/* Presets Modal */}
      <PresetsDropdown
        isOpen={presetsOpen}
        onClose={() => setPresetsOpen(false)}
        onExecutePreset={handleExecutePreset}
        token={token}
        onShowToast={onShowToast}
      />
    </div>
  );
}
