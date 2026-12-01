import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  Terminal,
  RefreshCw,
  Copy,
  Check,
  AlertTriangle,
  Loader2
} from 'lucide-react';

export default function AppLogsModal({ app, isOpen, onClose, token }) {
  const [logs, setLogs] = useState('');
  const [healthDetail, setHealthDetail] = useState(null);
  const [liveStatus, setLiveStatus] = useState(app?.status || 'unknown');
  const [tail, setTail] = useState(100);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [autoRefresh, setAutoRefresh] = useState(app?.status === 'booting');
  const [copied, setCopied] = useState(false);

  const preRef = useRef(null);

  useEffect(() => {
    if (isOpen && app) {
      setLiveStatus(app.status || 'unknown');
      setAutoRefresh(app.status === 'booting');
    }
  }, [isOpen, app]);

  const fetchLogs = useCallback(async (silent = false) => {
    if (!app?.id || !token) return;
    if (!silent) setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(app.id)}/logs?tail=${tail}&t=${Date.now()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to retrieve container logs.');
      }

      setLogs(data.logs || '(No log output)');
      setHealthDetail(data.healthDetail || null);
      if (data.status) setLiveStatus(data.status);
    } catch (err) {
      setError(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [app?.id, token, tail]);

  useEffect(() => {
    if (!isOpen || !app) return;
    fetchLogs(false);
  }, [isOpen, app, fetchLogs]);

  useEffect(() => {
    if (!isOpen || !autoRefresh) return;
    const id = setInterval(() => {
      fetchLogs(true);
    }, 3000);
    return () => clearInterval(id);
  }, [isOpen, autoRefresh, fetchLogs]);

  useEffect(() => {
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [logs]);

  if (!isOpen || !app) return null;

  const handleCopy = () => {
    navigator.clipboard?.writeText(logs || '');
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-[#0d1117] border border-zinc-800 rounded-2xl w-full max-w-4xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/90">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
              <Terminal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-zinc-100 truncate">
                  {app.appName} — Container Logs
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono uppercase border ${
                    liveStatus === 'running'
                      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                      : liveStatus === 'booting'
                      ? 'bg-sky-500/10 text-sky-400 border-sky-500/20 animate-pulse'
                      : 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                  }`}
                >
                  {liveStatus === 'booting' ? 'Initializing...' : liveStatus}
                </span>
              </div>
              <p className="text-[11px] font-mono text-zinc-400 truncate">
                {app.domain} {app.containerName ? `• ${app.containerName}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={tail}
              onChange={(e) => setTail(Number(e.target.value))}
              className="bg-zinc-900 border border-zinc-700/80 text-zinc-200 text-xs font-mono rounded-lg px-2 py-1.5 focus:outline-none focus:border-emerald-500"
              aria-label="Log tail lines"
            >
              <option value={50}>Last 50 lines</option>
              <option value={100}>Last 100 lines</option>
              <option value={250}>Last 250 lines</option>
            </select>

            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
                autoRefresh
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
              }`}
              title="Toggle 3s auto-refresh"
            >
              Auto {autoRefresh ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-zinc-300 transition-colors cursor-pointer"
              title="Copy logs"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => fetchLogs(false)}
              disabled={loading}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-zinc-300 transition-colors cursor-pointer disabled:opacity-50"
              title="Refresh logs"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-400' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
              aria-label="Close logs modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Unhealthy Banner */}
        {liveStatus === 'unhealthy' && healthDetail && (
          <div className="px-5 py-2.5 bg-rose-950/50 border-b border-rose-900/50 flex items-center gap-2.5 text-xs text-rose-300">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate font-mono">
              {healthDetail.split('\n')[0]}
            </span>
          </div>
        )}

        {/* Terminal Viewport */}
        <div className="flex-1 overflow-hidden flex flex-col bg-[#090c10] p-4">
          {error ? (
            <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-900/50 text-xs text-rose-300 font-mono">
              Error loading logs: {error}
            </div>
          ) : loading && !logs ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-zinc-400 py-16">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span className="text-xs font-mono">Fetching Docker container logs...</span>
            </div>
          ) : (
            <pre
              ref={preRef}
              className="flex-1 overflow-auto font-mono text-[11px] leading-relaxed text-zinc-200 whitespace-pre-wrap break-all bg-black/40 border border-zinc-800/80 rounded-xl p-4 min-h-[300px] max-h-[60vh]"
            >
              {logs || '(No container output available)'}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
