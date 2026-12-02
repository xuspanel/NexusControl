import React, { useEffect, useRef, useState } from 'react';
import {
  Info,
  X,
  Copy,
  Check,
  Folder,
  FileText,
  Link2,
  Shield,
  User,
  Clock,
  HardDrive,
  RefreshCw,
  Loader2,
  AlertCircle
} from 'lucide-react';

function formatHumanSize(bytes) {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exp);
  return `${exp === 0 ? value : value.toFixed(2)} ${units[exp]}`;
}

function formatTimestamp(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export default function FileDetailsModal({ item, token, onClose, onShowToast }) {
  const [stat, setStat] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [copiedPath, setCopiedPath] = useState(false);

  // On-demand directory size state
  const [folderSize, setFolderSize] = useState(null); // { bytes, formatted }
  const [isCalculatingSize, setIsCalculatingSize] = useState(false);
  const [folderSizeError, setFolderSizeError] = useState(null);
  const sizeAbortRef = useRef(null);

  // Reset and abort any in-flight folder-size calculation on path change or unmount
  useEffect(() => {
    setFolderSize(null);
    setFolderSizeError(null);
    setIsCalculatingSize(false);

    return () => {
      if (sizeAbortRef.current) {
        sizeAbortRef.current.abort();
        sizeAbortRef.current = null;
      }
    };
  }, [item?.path]);

  const handleCalculateFolderSize = async () => {
    const targetPath = stat?.path || item?.path;
    if (!targetPath || !token || isCalculatingSize) return;

    if (sizeAbortRef.current) {
      sizeAbortRef.current.abort();
    }
    const controller = new AbortController();
    sizeAbortRef.current = controller;

    setIsCalculatingSize(true);
    setFolderSizeError(null);

    try {
      const res = await fetch(`/api/files/folder-size?path=${encodeURIComponent(targetPath)}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Calculation failed (HTTP ${res.status})`);
      }
      setFolderSize({ bytes: data.bytes, formatted: data.formatted });
    } catch (err) {
      if (err.name === 'AbortError') return;
      setFolderSizeError(err.message || 'Failed to calculate folder size');
    } finally {
      if (sizeAbortRef.current === controller) {
        sizeAbortRef.current = null;
        setIsCalculatingSize(false);
      }
    }
  };

  useEffect(() => {
    if (!item?.path || !token) return;
    let cancelled = false;

    const loadStat = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/files/stat?path=${encodeURIComponent(item.path)}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Failed to load details (HTTP ${res.status})`);
        if (!cancelled) setStat(data);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    loadStat();
    return () => {
      cancelled = true;
    };
  }, [item?.path, token]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopyPath = async () => {
    const pathToCopy = stat?.path || item?.path;
    if (!pathToCopy) return;
    try {
      await navigator.clipboard.writeText(pathToCopy);
      setCopiedPath(true);
      onShowToast?.('Full path copied to clipboard', 'success');
      setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      onShowToast?.('Unable to copy path to clipboard', 'error');
    }
  };

  if (!item) return null;

  const TypeIcon = stat?.isSymbolicLink
    ? Link2
    : stat?.isDirectory || item.isDirectory
    ? Folder
    : FileText;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
              <Info className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                Item Details
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono truncate">
                {stat?.name || item.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors"
            aria-label="Close details"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {isLoading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-zinc-500 dark:text-zinc-400">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
              <span>Inspecting filesystem metadata...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Failed to load details</p>
                <p className="text-[11px] opacity-90 mt-0.5">{error}</p>
              </div>
            </div>
          ) : stat ? (
            <>
              {/* Full Path with Copy Button */}
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Full Path
                </label>
                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-zinc-100 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800">
                  <code className="flex-1 min-w-0 font-mono text-[11px] text-zinc-800 dark:text-zinc-200 break-all select-text">
                    {stat.path}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyPath}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-zinc-800 hover:bg-zinc-200/70 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 transition-colors"
                    title="Copy full path"
                  >
                    {copiedPath ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Core Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Type */}
                <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800/80">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                    <TypeIcon className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Type</span>
                  </div>
                  <div className="font-medium text-zinc-900 dark:text-zinc-100">{stat.type}</div>
                  {stat.mimeType && (
                    <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {stat.mimeType}
                    </div>
                  )}
                </div>

                {/* Size */}
                <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800/80">
                  <div className="flex items-center justify-between gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                    <div className="flex items-center gap-1.5">
                      <HardDrive className="w-3.5 h-3.5 text-blue-500" />
                      <span>Size</span>
                    </div>
                    {stat.isDirectory && folderSize && !isCalculatingSize && (
                      <button
                        type="button"
                        onClick={handleCalculateFolderSize}
                        title="Recalculate folder size"
                        className="p-0.5 rounded text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {stat.isDirectory ? (
                    isCalculatingSize ? (
                      <div className="flex items-center gap-2 py-0.5 text-emerald-600 dark:text-emerald-400 font-medium">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>Calculating size...</span>
                      </div>
                    ) : folderSize ? (
                      <>
                        <div className="font-medium text-zinc-900 dark:text-zinc-100 font-mono">
                          {folderSize.formatted}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                          ({Number(folderSize.bytes || 0).toLocaleString()} bytes)
                        </div>
                      </>
                    ) : folderSizeError ? (
                      <div className="space-y-1">
                        <div className="text-[11px] text-rose-600 dark:text-rose-400 leading-snug">
                          {folderSizeError}
                        </div>
                        <button
                          type="button"
                          onClick={handleCalculateFolderSize}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Retry</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Click to calculate
                        </span>
                        <button
                          type="button"
                          onClick={handleCalculateFolderSize}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-colors shrink-0"
                        >
                          <HardDrive className="w-3 h-3" />
                          <span>Calculate Size</span>
                        </button>
                      </div>
                    )
                  ) : (
                    <>
                      <div className="font-medium text-zinc-900 dark:text-zinc-100 font-mono">
                        {formatHumanSize(stat.size)}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                        {Number(stat.size || 0).toLocaleString()} bytes
                      </div>
                    </>
                  )}
                </div>

                {/* Permissions */}
                <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800/80">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                    <Shield className="w-3.5 h-3.5 text-purple-500" />
                    <span>Permissions</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-zinc-900 dark:text-zinc-100 font-semibold">
                      {stat.permissions}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-400 text-[11px] font-semibold">
                      {stat.octalMode}
                    </span>
                  </div>
                </div>

                {/* Owner / Group */}
                <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800/80">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                    <User className="w-3.5 h-3.5 text-amber-500" />
                    <span>Owner &amp; Group</span>
                  </div>
                  <div className="font-mono text-zinc-900 dark:text-zinc-100">
                    {stat.owner} <span className="text-zinc-400">({stat.uid})</span>
                    <span className="mx-1 text-zinc-400">:</span>
                    {stat.group} <span className="text-zinc-400">({stat.gid})</span>
                  </div>
                </div>
              </div>

              {/* Symlink Target */}
              {stat.isSymbolicLink && (
                <div className="p-3 rounded-lg bg-cyan-500/5 border border-cyan-500/20">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400 mb-1">
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Symlink Target</span>
                  </div>
                  <code className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200 break-all select-text">
                    {stat.symlinkTarget || '(unreadable target)'}
                  </code>
                </div>
              )}

              {/* Timestamps */}
              <div className="p-3.5 rounded-lg bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800/80 space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <Clock className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Timestamps</span>
                </div>
                <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px]">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-zinc-500 dark:text-zinc-400 font-sans">Modified</span>
                    <span className="text-zinc-800 dark:text-zinc-200">{formatTimestamp(stat.mtime)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-zinc-500 dark:text-zinc-400 font-sans">Accessed</span>
                    <span className="text-zinc-800 dark:text-zinc-200">{formatTimestamp(stat.atime)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-zinc-500 dark:text-zinc-400 font-sans">Created</span>
                    <span className="text-zinc-800 dark:text-zinc-200">
                      {stat.birthtime ? formatTimestamp(stat.birthtime) : formatTimestamp(stat.ctime)}
                    </span>
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md text-xs font-medium bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
