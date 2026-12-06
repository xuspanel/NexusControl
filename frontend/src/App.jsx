import React, { useState, useEffect, useCallback } from 'react';
import { useTelemetry } from './hooks/useTelemetry';
import { useTheme } from './context/ThemeProvider';
import { NAV_SHORTCUTS } from './config/navigation';
import AuthGate from './components/AuthGate';
import HeaderProfile from './components/HeaderProfile';
import TelemetryGauges from './components/TelemetryGauges';
import HistoricalCharts from './components/HistoricalCharts';
import ProcessManager from './components/ProcessManager';
import ServiceSupervisor from './components/ServiceSupervisor';
import SecurityOverview from './components/SecurityOverview';
import JournalStreamer from './components/JournalStreamer';
import ToastNotification from './components/ToastNotification';
import FileManager from './components/files/FileManager';
import TerminalView from './components/terminal/TerminalView';
import AuditLogView from './components/audit/AuditLogView';
import DockerView from './components/docker/DockerView';
import VHostView from './components/vhost/VHostView';
import BackupsView from './components/backups/BackupsView';
import UsersView from './components/users/UsersView';
import WireGuardView from './components/network/WireGuardView';
import AlertsView from './components/settings/AlertsView';
import UpdatesView from './components/settings/UpdatesView';
import LicenseView from './components/settings/LicenseView';
import SystemWizard from './components/wizard/SystemWizard';
import PostgresManager from './components/database/PostgresManager';
import RedisManager from './components/redis/RedisManager';
import CronManager from './components/cron/CronManager';
import ProcessAppManager from './components/process/ProcessAppManager';
import SecurityView from './components/security/SecurityView';
import MysqlManager from './components/mysql/MysqlManager';
import AppHubView from './components/apphub/AppHubView';
import SslView from './components/ssl/SslView';
import TwoFactorBanner from './components/TwoFactorBanner';
import { AuthProvider } from './context/AuthContext';

// Adaptive Tri-Mode Navigation Components
import SidebarNav from './components/nav/SidebarNav';
import TopHeader from './components/nav/TopHeader';
import MobileNav from './components/nav/MobileNav';
import CommandPalette from './components/nav/CommandPalette';

export default function App() {
  const {
    isAuthenticated,
    isAuthChecking,
    loginStep1,
    loginStep2Totp,
    loginStep3EmailOtp,
    logout,
    token,
    telemetry,
    profile,
    connected,
    refreshProfile
  } = useTelemetry();

  const { toggleTheme } = useTheme();

  // Navigation state: 'overview' | 'files' | 'terminal' | 'docker' | 'vhosts' | 'audit'
  const [activeTab, setActiveTab] = useState('overview');
  const [toast, setToast] = useState(null);
  const [licenseStatus, setLicenseStatus] = useState(null);
  const [pendingTerminalCommand, setPendingTerminalCommand] = useState(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  // Fetch license status once authenticated
  useEffect(() => {
    if (!isAuthenticated || !token) {
      setLicenseStatus(null);
      return;
    }
    let cancelled = false;
    fetch('/api/license/status', {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setLicenseStatus(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, token]);

  // Persistent sidebar collapse state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('nexus_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('nexus_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  }, []);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const handleExecContainer = useCallback((containerName) => {
    setPendingTerminalCommand(`docker exec -it ${containerName} /bin/sh`);
    setActiveTab('terminal');
    showToast(`Opening terminal shell into container: ${containerName}`, 'info');
  }, [showToast]);

  const handleExecuteAction = useCallback((actionId) => {
    switch (actionId) {
      case 'toggle_theme':
        toggleTheme();
        showToast('Theme toggled', 'info');
        break;
      case 'open_terminal':
        setActiveTab('terminal');
        break;
      case 'upload_file':
        setActiveTab('files');
        break;
      case 'create_vhost':
        setActiveTab('vhosts');
        break;
      case 'verify_audit':
        setActiveTab('audit');
        break;
      case 'restart_docker':
        setActiveTab('docker');
        break;
      case 'create_backup':
      case 'view_backups':
        setActiveTab('backups');
        break;
      case 'open_wireguard':
      case 'manage_vpn':
      case 'open_network':
        setActiveTab('network');
        break;
      default:
        break;
    }
  }, [toggleTheme, showToast]);

  // Global Hotkeys: Alt+1..9, Alt+letter, Ctrl+0..9, Cmd+K / Ctrl+K
  useEffect(() => {
    const handleKeyDown = (e) => {
      // 1. THE ACTIVE ELEMENT GUARD
      // If the user is currently focused on an INPUT, a TEXTAREA, SELECT, has contenteditable true,
      // or is inside the Monaco Editor / Xterm Terminal, instantly return without intercepting keys.
      const activeElement = document.activeElement;
      const isInput = activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeElement.tagName);
      const isTargetInput = e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
      const isContentEditable = Boolean(activeElement?.isContentEditable || e.target?.isContentEditable);
      // Monaco Editor uses hidden textareas and wrapper divs, so we check the closest container
      const isMonacoEditor = Boolean(
        (e.target?.closest && e.target.closest('.monaco-editor') !== null) ||
        (activeElement?.closest && activeElement.closest('.monaco-editor') !== null)
      );
      // Xterm terminal viewport
      const isTerminal = Boolean(
        (e.target?.closest && e.target.closest('.xterm') !== null) ||
        (activeElement?.closest && activeElement.closest('.xterm') !== null)
      );

      if (isInput || isTargetInput || isContentEditable || isMonacoEditor || isTerminal) {
        return; // Let the editor or input handle its own shortcuts natively (Copy, Paste, Undo, etc.)
      }

      // 2. Spotlight Command Palette Shortcut (Cmd+K / Ctrl+K)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen(prev => !prev);
        return;
      }

      // 3. Direct screen jump: Alt+key or Ctrl+0..9
      // For letter shortcuts, require AltKey to prevent hijacking browser/OS Ctrl+C (copy), Ctrl+F (find), etc.
      if (e.altKey || (e.ctrlKey && /^[0-9]$/.test(e.key))) {
        const key = e.key.toLowerCase();
        if (NAV_SHORTCUTS[key]) {
          e.preventDefault();
          setActiveTab(NAV_SHORTCUTS[key]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  if (isAuthChecking) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] flex items-center justify-center transition-colors">
        <div className="flex flex-col items-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#0284C7] dark:border-[#06B6D4] border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">Initializing NexusControl...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <AuthGate
        onStep1={loginStep1}
        onStep2={loginStep2Totp}
        onStep3={loginStep3EmailOtp}
      />
    );
  }

  return (
    <AuthProvider token={token} onLogout={logout}>
      <div className="h-[100dvh] flex flex-col bg-[#FAFAFA] dark:bg-[#09090B] text-[#09090B] dark:text-[#F4F4F5] overflow-hidden selection:bg-[#0284C7]/20 selection:text-[#0284C7] dark:selection:bg-[#06B6D4]/25 dark:selection:text-[#06B6D4] transition-colors">
      {/* 1. Desktop & Tablet Adaptive Sidebar (Hidden on mobile) */}
      <SidebarNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        profile={profile}
        telemetry={telemetry}
        connected={connected}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onLogout={logout}
      />

      {/* 2. Fixed Top Header (All screens, responsive left offset) */}
      <TopHeader
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        sidebarCollapsed={sidebarCollapsed}
        telemetry={telemetry}
        connected={connected}
        licenseStatus={licenseStatus}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
      />

      {/* 3. Main Responsive Scrollable Viewport */}
      <div
        className={`flex-1 overflow-y-auto pt-16 pb-20 md:pb-6 transition-all duration-300 ${
          sidebarCollapsed ? 'pl-0 md:pl-16' : 'pl-0 md:pl-16 xl:pl-60'
        }`}
      >
        {/* Non-Intrusive License Grace Period / Expired Banner */}
        {licenseStatus && (licenseStatus.state === 'grace_period' || licenseStatus.state === 'expired') && activeTab !== 'license' && (
          <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 pt-2 pb-1">
            <div
              className={`rounded-xl border px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                licenseStatus.state === 'expired'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
              }`}
            >
              <span>
                {licenseStatus.state === 'expired' ? (
                  <>
                    <strong>License Expired:</strong> Activate a license to unlock configuration changes. Live services and backup restores continue unaffected.
                  </>
                ) : (
                  <>
                    <strong>License Grace Period ({licenseStatus.daysRemaining} {licenseStatus.daysRemaining === 1 ? 'day' : 'days'} left):</strong>{' '}
                    {licenseStatus.clockTamper
                      ? 'System clock rollback detected — refresh license verification.'
                      : 'Full access remains active. Renew or refresh your license to avoid interruption.'}
                  </>
                )}
              </span>
              <button
                onClick={() => setActiveTab('license')}
                className={`px-3 py-1 rounded-lg font-semibold whitespace-nowrap self-start sm:self-center transition-colors cursor-pointer ${
                  licenseStatus.state === 'expired'
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'bg-amber-600 hover:bg-amber-500 text-white'
                }`}
              >
                License & Billing →
              </button>
            </div>
          </div>
        )}

        {/* Two-Factor Authentication Onboarding Banner */}
        <TwoFactorBanner onShowToast={showToast} />

        {activeTab === 'overview' || activeTab === 'telemetry' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-6">
            {/* VPS System Profile & Hardware Hero Card */}
            <HeaderProfile
              profile={profile}
              telemetry={telemetry}
              connected={connected}
              onLogout={logout}
              onSelectTab={setActiveTab}
              onRefresh={() => {
                refreshProfile();
                showToast('Host profile refreshed', 'info');
              }}
            />

            {/* Live System Telemetry Gauges */}
            <section aria-label="System Telemetry Gauges">
              <TelemetryGauges telemetry={telemetry} />
            </section>

            {/* Historical Time-Series Charts */}
            <section aria-label="Historical Time-Series Charts">
              <HistoricalCharts token={token} liveTelemetry={telemetry} />
            </section>

            {/* Operations Grid: Process Manager & Systemd Supervisor */}
            <section aria-label="Process & Service Operations" className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <ProcessManager token={token} onShowToast={showToast} />
              <ServiceSupervisor token={token} onShowToast={showToast} />
            </section>

            {/* Network & Security Overview */}
            <section aria-label="Network & Security Overview">
              <SecurityOverview token={token} />
            </section>

            {/* Centralized System Journal Streamer */}
            <section aria-label="System Journal Streamer">
              <JournalStreamer token={token} onShowToast={showToast} />
            </section>
          </main>
        ) : activeTab === 'files' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <FileManager token={token} onShowToast={showToast} />
          </main>
        ) : activeTab === 'docker' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <DockerView
              token={token}
              telemetry={telemetry}
              onShowToast={showToast}
              onExecContainer={handleExecContainer}
            />
          </main>
        ) : activeTab === 'vhosts' || activeTab === 'domains' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <VHostView
              token={token}
              onShowToast={showToast}
            />
          </main>
        ) : activeTab === 'terminal' ? (
          <main className="max-w-7xl w-full mx-auto px-0 py-0 sm:px-6 lg:px-8 sm:py-4 flex flex-col h-[calc(100dvh-4rem)] sm:h-[calc(100dvh-5rem)]">
            <TerminalView
              token={token}
              onShowToast={showToast}
              initialCommand={pendingTerminalCommand}
              onClearInitialCommand={() => setPendingTerminalCommand(null)}
            />
          </main>
        ) : activeTab === 'backups' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <BackupsView token={token} onShowToast={showToast} />
          </main>
        ) : activeTab === 'users' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <UsersView token={token} onShowToast={showToast} />
          </main>
        ) : activeTab === 'network' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <WireGuardView token={token} onShowToast={showToast} />
          </main>
        ) : activeTab === 'alerts' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <AlertsView token={token} onShowToast={showToast} />
          </main>
        ) : activeTab === 'updates' || activeTab === 'settings' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <UpdatesView token={token} onShowToast={showToast} onLicenseChanged={setLicenseStatus} />
          </main>
        ) : activeTab === 'license' || activeTab === 'billing' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <LicenseView token={token} onShowToast={showToast} onLicenseChanged={setLicenseStatus} />
          </main>
        ) : activeTab === 'wizard' || activeTab === 'optimizer' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <SystemWizard token={token} onShowToast={showToast} />
          </main>
        ) : activeTab === 'database' || activeTab === 'postgres' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <PostgresManager token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : activeTab === 'mysql' || activeTab === 'mariadb' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <MysqlManager token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : activeTab === 'redis' || activeTab === 'cache' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <RedisManager token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : activeTab === 'cron' || activeTab === 'tasks' || activeTab === 'crontab' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <CronManager token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : activeTab === 'process' || activeTab === 'apps' || activeTab === 'applications' || activeTab === 'paas' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <ProcessAppManager token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : activeTab === 'apphub' || activeTab === 'hub' || activeTab === 'marketplace' || activeTab === 'installer' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <AppHubView token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : activeTab === 'ssl' || activeTab === 'certificates' || activeTab === 'letsencrypt' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <SslView token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : activeTab === 'security' || activeTab === 'firewall' || activeTab === 'fail2ban' || activeTab === 'intrusion' ? (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <SecurityView token={token} onShowToast={showToast} onNavigateTab={setActiveTab} />
          </main>
        ) : (
          <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4">
            <AuditLogView token={token} onShowToast={showToast} />
          </main>
        )}

        {/* Footer */}
        <footer className="border-t border-[#E4E4E7] dark:border-[#27272A] py-4 px-4 text-center text-xs font-mono text-[#52525B] dark:text-[#A1A1AA] transition-colors mt-8">
          NexusControl • Precision Infrastructure Control Plane • Daemon Resident: &lt;45MB • SSE 1.5s Native Ingestion
        </footer>
      </div>

      {/* 4. Mobile Ergonomic Bottom Dock & Slide-Up More Sheet (Hidden on tablet/desktop) */}
      <MobileNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        telemetry={telemetry}
        profile={profile}
        connected={connected}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onLogout={logout}
      />

      {/* 5. Universal Command Palette (Spotlight Modal) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onExecuteAction={handleExecuteAction}
      />

      {/* 6. Floating Feedback Toast */}
      <ToastNotification toast={toast} onClose={() => setToast(null)} />
    </div>
  </AuthProvider>
  );
}
