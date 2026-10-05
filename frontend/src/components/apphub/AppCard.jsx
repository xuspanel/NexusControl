import React from 'react';
import { Database, Zap, ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react';

export default function AppCard({ app, isInstalled, onInstall }) {
  const getDbBadge = (requiredDb) => {
    switch (requiredDb) {
      case 'mysql':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
            <Database className="w-3 h-3" />
            MySQL
          </span>
        );
      case 'postgres':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
            <Database className="w-3 h-3" />
            Postgres
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <Zap className="w-3 h-3" />
            Standalone
          </span>
        );
    }
  };

  return (
    <div className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl p-5 hover:border-emerald-500/50 hover:shadow-xl dark:hover:shadow-emerald-950/20 transition-all flex flex-col justify-between group relative overflow-hidden">
      {/* Background ambient gradient glow on hover */}
      <div className="absolute -right-8 -top-8 w-28 h-28 bg-emerald-500/5 rounded-full blur-2xl group-hover:bg-emerald-500/10 transition-colors pointer-events-none" />

      <div>
        {/* Card Header: Icon, Category & DB Badges */}
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="w-12 h-12 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700/60 flex items-center justify-center p-2.5 shrink-0 group-hover:scale-105 group-hover:border-emerald-500/30 transition-transform">
            <div
              className="w-full h-full flex items-center justify-center"
              dangerouslySetInnerHTML={{ __html: app.iconSvg }}
            />
          </div>

          <div className="flex flex-col items-end gap-1.5">
            <span className="text-[10px] font-mono uppercase tracking-wider font-semibold px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-700/60">
              {app.category}
            </span>
            {getDbBadge(app.requiredDb)}
          </div>
        </div>

        {/* Title & Description */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
              {app.name}
            </h3>
            {isInstalled && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">
                <CheckCircle2 className="w-2.5 h-2.5" /> Active
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">
            {app.description}
          </p>
        </div>
      </div>

      {/* Footer Specs & 1-Click Install Button */}
      <div className="pt-5 mt-4 border-t border-zinc-100 dark:border-zinc-800/60 flex items-center justify-between gap-3">
        <div className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 truncate">
          Port :{app.defaultPort}
        </div>

        <button
          onClick={() => onInstall(app)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white text-xs font-semibold shadow-xs shadow-emerald-500/20 transition-all cursor-pointer"
        >
          <span>1-Click Deploy</span>
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>
    </div>
  );
}
