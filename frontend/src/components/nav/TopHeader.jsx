import React from 'react';
import {
  Search,
  Command,
  Activity,
  Cpu,
  Server,
  Radio,
  Menu,
  Bell,
  KeyRound,
  AlertTriangle
} from 'lucide-react';
import { getNavItem } from '../../config/navigation';
import { useAuth } from '../../context/AuthContext';
import ThemeToggle from '../ThemeToggle';
import NexusLogo from '../NexusLogo';

export default function TopHeader({
  activeTab,
  onSelectTab,
  sidebarCollapsed,
  telemetry,
  connected,
  licenseStatus,
  onOpenCommandPalette
}) {
  const { role, username } = useAuth();
  const currentNav = getNavItem(activeTab);
  const IconComponent = currentNav.iconComponent;

  const rawCpu = Number(telemetry?.cpu?.usage ?? telemetry?.cpu?.percent ?? 0);
  const rawMem = Number(telemetry?.memory?.usedPct ?? telemetry?.memory?.percent ?? 0);
  const cpuPercent = Number.isFinite(rawCpu) ? parseFloat(rawCpu.toFixed(1)) : 0;
  const memPercent = Number.isFinite(rawMem) ? parseFloat(rawMem.toFixed(1)) : 0;

  return (
    <header
      className={`fixed top-0 right-0 z-30 h-16 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FFFFFF]/90 dark:bg-[#111114]/90 backdrop-blur-md transition-all duration-300 flex items-center justify-between px-4 lg:px-6 ${
        sidebarCollapsed ? 'left-0 md:left-16' : 'left-0 md:left-16 xl:left-60'
      }`}
    >
      {/* 1. Left: Current Screen Title & Dynamic Breadcrumbs */}
      <div className="flex items-center space-x-3 min-w-0">
        <div className="flex md:hidden items-center space-x-2 mr-1">
          <NexusLogo className="w-8 h-8 shrink-0" />
        </div>

        <div className="flex items-center space-x-2 min-w-0">
          <span className="hidden sm:inline-block text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
            NexusControl <span className="mx-1 text-[#E4E4E7] dark:text-[#27272A]">/</span>
          </span>
          <div className="flex items-center space-x-2 min-w-0">
            <div className="p-1 rounded bg-[#0284C7]/10 dark:bg-[#06B6D4]/10 text-[#0284C7] dark:text-[#06B6D4] hidden xs:flex shrink-0">
              <IconComponent className="w-4 h-4" />
            </div>
            <h1 className="text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5] truncate">
              {currentNav.label}
            </h1>
          </div>
        </div>
      </div>

      {/* 2. Center: Command Palette Search Trigger */}
      <div className="flex-1 max-w-md mx-4 hidden md:flex justify-center">
        <button
          onClick={onOpenCommandPalette}
          className="w-full max-w-sm px-3.5 py-1.5 rounded-xl bg-[#F4F4F5] hover:bg-[#E4E4E7]/80 dark:bg-[#18181B] dark:hover:bg-[#27272A]/80 border border-[#E4E4E7] dark:border-[#27272A] text-xs font-sans text-[#52525B] dark:text-[#A1A1AA] flex items-center justify-between transition-colors shadow-2xs group"
          title="Open Command Palette (Ctrl+K / Cmd+K)"
        >
          <div className="flex items-center space-x-2 truncate">
            <Search className="w-3.5 h-3.5 text-[#52525B] dark:text-[#A1A1AA] group-hover:text-[#0284C7] dark:group-hover:text-[#06B6D4] transition-colors shrink-0" />
            <span className="truncate">Search commands or jump to screen...</span>
          </div>
          <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#FFFFFF] dark:bg-[#111114] text-[#52525B] dark:text-[#A1A1AA] border border-[#E4E4E7] dark:border-[#27272A]">
            <Command className="w-2.5 h-2.5" /> K
          </kbd>
        </button>
      </div>

      {/* 3. Right: Mobile Search Button, Live Health Indicators, Theme Toggle, Stream State */}
      <div className="flex items-center space-x-2 sm:space-x-3 shrink-0">
        {/* Mobile Spotlight trigger button */}
        <button
          onClick={onOpenCommandPalette}
          className="flex md:hidden p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700/80 text-zinc-600 dark:text-zinc-300 hover:text-emerald-500 transition-colors"
          title="Search commands (Cmd+K)"
        >
          <Search className="w-4 h-4" />
        </button>

        {/* Subtle License Trial / Grace / Expired Pill */}
        {licenseStatus?.state === 'trial_active' && Number(licenseStatus.daysRemaining) <= 5 && (
          <button
            onClick={() => onSelectTab?.('license')}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 transition-colors cursor-pointer"
            title="Activate NexusControl License"
          >
            <KeyRound className="w-3 h-3" />
            <span>
              Trial: {licenseStatus.daysRemaining} {licenseStatus.daysRemaining === 1 ? 'day' : 'days'} left → Activate
            </span>
          </button>
        )}
        {licenseStatus?.state === 'grace_period' && (
          <button
            onClick={() => onSelectTab?.('license')}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/35 transition-colors cursor-pointer"
            title="License is in offline grace period — click to manage"
          >
            <AlertTriangle className="w-3 h-3" />
            <span>Grace Period</span>
          </button>
        )}
        {licenseStatus?.state === 'expired' && (
          <button
            onClick={() => onSelectTab?.('license')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/35 transition-colors cursor-pointer"
            title="License expired — click to activate"
          >
            <AlertTriangle className="w-3 h-3" />
            <span className="hidden xs:inline">License Expired → Activate</span>
            <span className="xs:hidden">Expired</span>
          </button>
        )}

        {/* Live Mini Hardware Health Chips */}
        <div className="hidden lg:flex items-center space-x-2 text-xs font-mono">
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-[#F4F4F5] dark:bg-[#18181B] border border-[#E4E4E7] dark:border-[#27272A]">
            <Cpu className="w-3.5 h-3.5 text-[#059669] dark:text-[#10B981]" />
            <span className="text-[#52525B] dark:text-[#A1A1AA]">CPU</span>
            <span className="font-semibold text-[#09090B] dark:text-[#F4F4F5]">{cpuPercent}%</span>
          </div>

          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-[#F4F4F5] dark:bg-[#18181B] border border-[#E4E4E7] dark:border-[#27272A]">
            <Activity className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#06B6D4]" />
            <span className="text-[#52525B] dark:text-[#A1A1AA]">RAM</span>
            <span className="font-semibold text-[#09090B] dark:text-[#F4F4F5]">{memPercent}%</span>
          </div>
        </div>

        {/* Stream Status Indicator */}
        <div
          className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono border transition-colors ${
            connected
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
              : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
          }`}
          title={connected ? 'SSE Telemetry Stream Active (1.5s push)' : 'Telemetry stream connecting...'}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              connected ? 'bg-emerald-500 dark:bg-emerald-400 animate-pulse-fast' : 'bg-amber-500'
            }`}
          />
          <span>{connected ? 'LIVE 1.5s' : 'POLLING'}</span>
        </div>

        {/* User Role Badge */}
        <div
          className={`hidden xs:inline-flex items-center gap-1 px-2 py-0.8 rounded-lg text-[10px] font-mono uppercase font-semibold border ${
            role === 'superadmin'
              ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/25'
              : role === 'operator'
              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25'
              : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
          }`}
          title={`Logged in as ${username} (${role})`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-current" />
          <span>{role}</span>
        </div>

        {/* Notifications & Alerts Bell Trigger (SuperAdmin only) */}
        {role === 'superadmin' && (
          <button
            onClick={() => onSelectTab?.('alerts')}
            className={`p-2 rounded-xl border transition-all relative ${
              activeTab === 'alerts'
                ? 'bg-purple-500/15 border-purple-500/30 text-purple-400 shadow-2xs'
                : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-purple-400 hover:border-purple-500/20'
            }`}
            title="Notifications & Webhook Alerts"
          >
            <Bell className="w-4 h-4" />
          </button>
        )}

        {/* Dark/Light Theme Toggle */}
        <ThemeToggle />
      </div>
    </header>
  );
}
