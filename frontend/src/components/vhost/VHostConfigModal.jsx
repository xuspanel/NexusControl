import React, { useState, useEffect, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import { registerNexusMonacoTheme, NEXUS_MONACO_DARK_THEME, NEXUS_MONACO_FONT } from '../../config/monacoTheme';
import {
  X,
  Copy,
  Check,
  FileCode2,
  Save,
  Loader2,
  AlertTriangle,
  RotateCcw,
  FileX2
} from 'lucide-react';
import { useTheme } from '../../context/ThemeProvider';

export default function VHostConfigModal({
  isOpen,
  onClose,
  domain,
  vhost,
  token,
  endpointMode = 'vhost', // 'vhost' -> /api/vhosts/:domain/config | 'ssl' -> /api/ssl/nginx-config/:domain
  onSaved,
  onShowToast
}) {
  const { resolvedTheme } = useTheme();
  const targetDomain = domain || vhost?.domain || '';

  const [configMeta, setConfigMeta] = useState(null);
  const [originalContent, setOriginalContent] = useState('');
  const [content, setContent] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [notFoundError, setNotFoundError] = useState(null);

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(null); // { message, nginxStderr, rolledBack }
  const [copied, setCopied] = useState(false);

  const getConfigUrl = useCallback(
    (d) =>
      endpointMode === 'ssl'
        ? `/api/ssl/nginx-config/${encodeURIComponent(d)}`
        : `/api/vhosts/${encodeURIComponent(d)}/config`,
    [endpointMode]
  );

  // Load config whenever modal opens or domain changes
  useEffect(() => {
    if (!isOpen || !targetDomain) return;

    let cancelled = false;
    setSaveError(null);
    setNotFoundError(null);

    // Use preloaded vhost content immediately if already provided, else fetch live
    if (vhost && vhost.domain === targetDomain && typeof vhost.content === 'string') {
      const managed = Boolean(vhost.managed ?? vhost.isManaged);
      setConfigMeta({
        domain: vhost.domain,
        filePath: vhost.filePath || `/etc/nginx/conf.d/nexus_vhost_${vhost.domain}.conf`,
        managed,
        enabled: vhost.enabled !== undefined ? Boolean(vhost.enabled) : true
      });
      setOriginalContent(vhost.content);
      setContent(vhost.content);
      setIsLoading(false);
      return;
    }

    const fetchConfig = async () => {
      setIsLoading(true);
      setConfigMeta(null);
      setOriginalContent('');
      setContent('');
      try {
        const res = await fetch(getConfigUrl(targetDomain), {
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 404) {
            if (!cancelled) {
              setNotFoundError(
                data.error || `No active Nginx configuration file found for "${targetDomain}".`
              );
            }
            return;
          }
          throw new Error(data.error || `Failed to load Nginx config (HTTP ${res.status})`);
        }
        if (!cancelled) {
          const managed = Boolean(data.managed ?? data.isManaged);
          setConfigMeta({
            domain: data.domain || targetDomain,
            filePath: data.filePath,
            managed,
            enabled: data.enabled !== undefined ? Boolean(data.enabled) : true
          });
          setOriginalContent(data.content || '');
          setContent(data.content || '');
        }
      } catch (err) {
        if (!cancelled) {
          setNotFoundError(err.message || 'Unable to load Nginx configuration.');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchConfig();
    return () => {
      cancelled = true;
    };
  }, [isOpen, targetDomain, vhost, token, getConfigUrl]);

  const isDirty = Boolean(configMeta) && content !== originalContent;

  const handleSave = useCallback(async () => {
    if (!configMeta || isSaving || !isDirty || !token) return;
    setIsSaving(true);
    setSaveError(null);

    try {
      const res = await fetch(getConfigUrl(configMeta.domain), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ content })
      });

      const data = await res.json();
      if (!res.ok) {
        setSaveError({
          message: data.error || `Failed to save configuration (HTTP ${res.status})`,
          nginxStderr: data.nginxStderr || null,
          rolledBack: Boolean(data.rolledBack)
        });
        onShowToast?.(
          data.rolledBack
            ? 'Nginx syntax test failed — changes automatically rolled back'
            : data.error || 'Failed to save Nginx config',
          'error'
        );
        return;
      }

      setOriginalContent(content);
      setSaveError(null);
      onShowToast?.(
        `Nginx config validated (nginx -t) and reloaded for ${configMeta.domain}`,
        'success'
      );
      onSaved?.(data);
    } catch (err) {
      setSaveError({
        message: err.message || 'Network error while saving Nginx configuration',
        nginxStderr: null,
        rolledBack: false
      });
      onShowToast?.(`Save failed: ${err.message}`, 'error');
    } finally {
      setIsSaving(false);
    }
  }, [configMeta, content, getConfigUrl, isDirty, isSaving, onSaved, onShowToast, token]);

  // Keyboard shortcuts: Escape to close, Ctrl/Cmd+S to Validate & Save
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isSaving) {
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDirty && !isSaving) {
          handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, isDirty, handleSave, onClose]);

  if (!isOpen || !targetDomain) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      onShowToast?.(`Nginx configuration for ${targetDomain} copied to clipboard`, 'success');
    } catch {
      onShowToast?.('Clipboard copy permission denied', 'error');
    }
  };

  const handleReset = () => {
    setContent(originalContent);
    setSaveError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={() => !isSaving && onClose()}
    >
      <div
        className="w-full max-w-4xl bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl shadow-black/80 flex flex-col max-h-[92vh] overflow-hidden transition-colors"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-start sm:items-center justify-between gap-3 bg-zinc-50 dark:bg-zinc-950/60">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0">
              <FileCode2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 font-mono truncate">
                  {configMeta?.domain || targetDomain}
                </h2>
                {configMeta && (
                  <>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-mono rounded border shrink-0 ${
                        configMeta.managed
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                      }`}
                    >
                      {configMeta.managed ? 'Managed' : 'External / Brownfield'}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-mono rounded border shrink-0 ${
                        configMeta.enabled
                          ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20'
                          : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-700'
                      }`}
                    >
                      {configMeta.enabled ? 'ACTIVE' : 'DISABLED'}
                    </span>
                    {isDirty && (
                      <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 shrink-0">
                        Unsaved changes
                      </span>
                    )}
                  </>
                )}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-0.5 truncate">
                {configMeta?.filePath || (isLoading ? 'Resolving active Nginx configuration...' : 'No Nginx configuration resolved')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {configMeta && (
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy Config'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="p-1.5 text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/60 transition-colors cursor-pointer disabled:opacity-40"
              aria-label="Close Nginx config modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Inline Syntax Error / Rollback Banner */}
        {saveError && (
          <div className="px-4 sm:px-5 py-3 bg-rose-500/10 border-b border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>
                  {saveError.rolledBack
                    ? 'Nginx syntax validation (nginx -t) failed — automatic rollback completed'
                    : 'Failed to save Nginx configuration'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSaveError(null)}
                className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <pre className="p-2.5 rounded-lg bg-zinc-950/90 text-rose-300 font-mono text-[11px] overflow-x-auto max-h-32 whitespace-pre-wrap break-words border border-rose-500/20">
              {saveError.nginxStderr || saveError.message}
            </pre>
          </div>
        )}

        {/* Body: Loading / Empty 404 State / Editable Monaco Editor */}
        <div className="flex-1 p-3 sm:p-4 bg-zinc-100 dark:bg-zinc-900/90 overflow-hidden min-h-[380px] flex flex-col">
          {isLoading ? (
            <div className="flex-1 min-h-[360px] flex flex-col items-center justify-center gap-2.5 text-zinc-500 dark:text-zinc-400 text-xs font-mono">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
              <span>Locating Nginx virtual host configuration for {targetDomain}...</span>
            </div>
          ) : notFoundError ? (
            <div className="flex-1 min-h-[360px] flex flex-col items-center justify-center text-center p-6 rounded-xl bg-white dark:bg-zinc-950/70 border border-dashed border-zinc-300 dark:border-zinc-800 space-y-2.5">
              <div className="p-3 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20">
                <FileX2 className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                No Active Nginx Config Found
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md leading-relaxed">
                {notFoundError}
              </p>
              <p className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                Searched NexusControl conf.d and /etc/nginx/sites-enabled by server_name.
              </p>
            </div>
          ) : (
            <div className="h-[440px] rounded-lg overflow-hidden border border-[#E4E4E7] dark:border-[#27272A] bg-[#FFFFFF] dark:bg-[#09090B]">
              <Editor
                height="100%"
                language="ini"
                beforeMount={registerNexusMonacoTheme}
                theme={resolvedTheme === 'dark' ? NEXUS_MONACO_DARK_THEME : 'light'}
                value={content}
                onChange={(val) => {
                  setContent(val ?? '');
                  if (saveError) setSaveError(null);
                }}
                options={{
                  readOnly: isSaving,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  lineNumbers: 'on',
                  fontSize: 13,
                  fontFamily: NEXUS_MONACO_FONT,
                  wordWrap: 'on',
                  tabSize: 4
                }}
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-zinc-200 dark:border-zinc-800/80 bg-zinc-50 dark:bg-zinc-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
            {configMeta
              ? 'Atomic validation via nginx -t with automatic .bak rollback'
              : 'Nginx Config Inspector'}
          </span>

          <div className="flex items-center gap-2 ml-auto">
            {configMeta && isDirty && (
              <button
                type="button"
                onClick={handleReset}
                disabled={isSaving}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer disabled:opacity-50"
                title="Discard unsaved edits"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-3.5 py-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              Close
            </button>

            {configMeta && token && (
              <button
                type="button"
                onClick={handleSave}
                disabled={!isDirty || isSaving}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:pointer-events-none text-white font-semibold shadow-sm transition-colors cursor-pointer"
                title="Validate with nginx -t, save, and reload Nginx (Ctrl+S)"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Validating &amp; Saving...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>Validate &amp; Save</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
