import React from 'react';
import {
  ExternalLink,
  Cpu,
  Activity,
  Trash2,
  Database,
  Globe,
  CheckCircle2,
  AlertTriangle,
  Server,
  Layers,
  ArrowUpRight,
  HardDrive
} from 'lucide-react';

export default function InstalledAppsGrid({ apps, onUninstall, onRefresh }) {
  if (!apps || apps.length === 0) {
    return (
      <div className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl p-12 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/60 flex items-center justify-center mx-auto text-zinc-400">
          <Layers className="w-7 h-7" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            No Web Applications Installed Yet
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto">
            Explore the 1-Click App Marketplace to deploy WordPress, Ghost, Uptime Kuma, Nextcloud, and more in seconds.
          </p>
        </div>
      </div>
    );
  }

  const formatBytes = (bytes) => {
    if (!bytes) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb > 1024) {
      return `${(mb / 1024).toFixed(1)} GB`;
    }
    return `${mb.toFixed(0)} MB`;
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
      {apps.map((app) => {
        const isRunning = app.status === 'running';

        return (
          <div
            key={app.id}
            className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl p-5 hover:border-zinc-300 dark:hover:border-zinc-700 transition-all flex flex-col justify-between shadow-2xs group"
          >
            <div>
              {/* Header: App Name, Status Pill */}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/60 flex items-center justify-center shrink-0">
                    <Server className="w-5 h-5 text-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {app.appName}
                    </h4>
                    <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                      ID: {app.appId}
                    </span>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-medium border ${
                    isRunning
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isRunning ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                    }`}
                  />
                  <span>{app.status.toUpperCase()}</span>
                </span>
              </div>

              {/* Linked Domain (Clickable) */}
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800/80 mb-4">
                <div className="text-[10px] font-mono text-zinc-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                  <Globe className="w-3 h-3 text-sky-500" /> Linked Domain
                </div>
                <a
                  href={`http://${app.domain}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center justify-between gap-2 group/link"
                >
                  <span className="truncate">{app.domain}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-70 group-hover/link:opacity-100 transition-opacity" />
                </a>
              </div>

              {/* Live Hardware & Container Telemetry Stats */}
              <div className="grid grid-cols-2 gap-2 text-xs font-mono mb-4">
                <div className="p-2 rounded-lg bg-zinc-50/70 dark:bg-zinc-900/40 border border-zinc-200/60 dark:border-zinc-800/60 space-y-1">
                  <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                    <Cpu className="w-3 h-3 text-emerald-500" /> CPU
                  </div>
                  <div className="font-semibold text-zinc-800 dark:text-zinc-200">
                    {app.cpuPercent || 0}%
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-zinc-50/70 dark:bg-zinc-900/40 border border-zinc-200/60 dark:border-zinc-800/60 space-y-1">
                  <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                    <Activity className="w-3 h-3 text-sky-500" /> Memory
                  </div>
                  <div className="font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                    {formatBytes(app.memoryUsage?.used)}
                  </div>
                </div>
              </div>

              {/* Metadata Badges */}
              <div className="space-y-1.5 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                <div className="flex items-center justify-between">
                  <span>Host Port:</span>
                  <span className="text-zinc-800 dark:text-zinc-200 font-semibold">:{app.hostPort}</span>
                </div>
                {app.dbName && (
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <Database className="w-3 h-3 text-amber-500" /> DB:
                    </span>
                    <span className="text-zinc-800 dark:text-zinc-200 truncate max-w-[150px]">
                      {app.dbName}
                    </span>
                  </div>
                )}
                {app.containerId && (
                  <div className="flex items-center justify-between">
                    <span>Container:</span>
                    <span className="text-zinc-800 dark:text-zinc-200 font-mono">
                      {app.containerId}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Actions: Open & Uninstall */}
            <div className="pt-4 mt-4 border-t border-zinc-100 dark:border-zinc-800/60 flex items-center justify-between gap-2">
              <a
                href={`http://${app.domain}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 transition-colors"
              >
                <span>Manage / Visit</span>
                <ArrowUpRight className="w-3 h-3" />
              </a>

              <button
                onClick={() => onUninstall(app)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-900/40 border border-rose-200 dark:border-rose-900/40 text-rose-600 dark:text-rose-400 text-xs font-medium transition-colors cursor-pointer"
                title="Teardown and uninstall this app"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Uninstall</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
