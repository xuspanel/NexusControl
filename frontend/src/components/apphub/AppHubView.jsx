import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Rocket,
  Search,
  Filter,
  RefreshCw,
  Layers,
  CheckCircle2,
  Server,
  Zap,
  Database,
  Globe,
  Loader2,
  Plus,
  AlertCircle
} from 'lucide-react';
import AppCard from './AppCard';
import AppInstallModal from './AppInstallModal';
import InstalledAppsGrid from './InstalledAppsGrid';
import UninstallModal from './UninstallModal';
import AppLogsModal from './AppLogsModal';

export default function AppHubView({ token, onShowToast, onNavigateTab }) {
  const [activeSubTab, setActiveSubTab] = useState('marketplace'); // 'marketplace' | 'installed'
  const [catalog, setCatalog] = useState([]);
  const [installedApps, setInstalledApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  // Modals
  const [installModalApp, setInstallModalApp] = useState(null);
  const [uninstallTargetApp, setUninstallTargetApp] = useState(null);
  const [logsTargetApp, setLogsTargetApp] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const authHeaders = useMemo(() => ({
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json'
  }), [token]);

  // Fetch Catalog & Installed Apps
  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const [catalogRes, installedRes] = await Promise.all([
        fetch('/api/apphub/catalog', { headers: authHeaders }),
        fetch('/api/apps', { headers: authHeaders })
      ]);

      if (!catalogRes.ok) {
        throw new Error('Failed to load marketplace catalog.');
      }
      if (!installedRes.ok) {
        throw new Error('Failed to load installed applications.');
      }

      const catalogData = await catalogRes.json();
      const installedData = await installedRes.json();

      setCatalog(catalogData);
      setInstalledApps(installedData);
    } catch (err) {
      console.error('[AppHubView] Fetch error:', err);
      setError(err.message || 'Error loading Web Apps Hub.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  // Silent background 3s polling of /api/apps whenever any app is initializing ('booting')
  const hasBootingApps = useMemo(
    () => installedApps.some((a) => a.status === 'booting'),
    [installedApps]
  );

  useEffect(() => {
    if (!hasBootingApps || !token) return;
    const pollTimer = setInterval(async () => {
      try {
        const res = await fetch(`/api/apps?t=${Date.now()}`, { headers: authHeaders });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            setInstalledApps(data);
          }
        }
      } catch (_) {}
    }, 3000);
    return () => clearInterval(pollTimer);
  }, [hasBootingApps, token, authHeaders]);

  // Extract unique categories from catalog
  const categories = useMemo(() => {
    const cats = new Set(['All']);
    catalog.forEach(item => {
      if (item.category) cats.add(item.category);
    });
    return Array.from(cats);
  }, [catalog]);

  // Filtered catalog
  const filteredCatalog = useMemo(() => {
    return catalog.filter(app => {
      const matchesSearch =
        searchQuery.trim() === '' ||
        app.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        app.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
        app.category.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesCat = selectedCategory === 'All' || app.category === selectedCategory;

      return matchesSearch && matchesCat;
    });
  }, [catalog, searchQuery, selectedCategory]);

  // Handle successful deployment
  const handleDeploySuccess = (deployedResult) => {
    if (onShowToast) {
      onShowToast(`Successfully deployed ${deployedResult.appName} to ${deployedResult.domain}!`, 'success');
    }
    loadData(true);
  };

  // Handle app teardown
  const handleUninstallConfirm = async (id) => {
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/apphub/installed/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to uninstall application.');
      }

      if (onShowToast) {
        onShowToast(`Uninstalled application from ${data.domain}.`, 'success');
      }

      setUninstallTargetApp(null);
      loadData(true);
    } catch (err) {
      if (onShowToast) {
        onShowToast(`Uninstall failed: ${err.message}`, 'error');
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const runningCount = installedApps.filter(a => a.status === 'running').length;
  const bootingCount = installedApps.filter(a => a.status === 'booting').length;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* 1. Hero Header Banner */}
      <div className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl p-6 shadow-2xs relative overflow-hidden">
        <div className="absolute right-0 top-0 bottom-0 w-80 bg-gradient-to-l from-emerald-500/10 via-emerald-500/5 to-transparent pointer-events-none" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-mono font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              <Rocket className="w-3.5 h-3.5" />
              <span>Zero-Config Cloud App Orchestrator</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Web Apps Hub (1-Click Installer)
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              Deploy isolated open-source applications in seconds. Automatic port allocation, dedicated database provisioning (MySQL / Postgres), Docker container deployment, and Nginx reverse proxy configuration.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Quick Metrics Chip */}
            <div className="px-3.5 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 flex items-center gap-3 text-xs font-mono">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-zinc-500 dark:text-zinc-400">Running:</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">{runningCount}</span>
              </div>
              {bootingCount > 0 && (
                <>
                  <span className="text-zinc-300 dark:text-zinc-700">|</span>
                  <div className="flex items-center gap-1.5 text-sky-600 dark:text-sky-400 animate-pulse">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Initializing:</span>
                    <span className="font-semibold">{bootingCount}</span>
                  </div>
                </>
              )}
              <span className="text-zinc-300 dark:text-zinc-700">|</span>
              <div className="flex items-center gap-1.5">
                <span className="text-zinc-500 dark:text-zinc-400">Total:</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">{installedApps.length}</span>
              </div>
            </div>

            <button
              onClick={() => loadData(true)}
              disabled={refreshing}
              className="p-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 transition-colors cursor-pointer"
              title="Refresh Marketplace & Installed Apps"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-emerald-500' : ''}`} />
            </button>
          </div>
        </div>

        {/* Navigation Tabs: Marketplace vs Installed */}
        <div className="flex items-center gap-2 mt-6 pt-5 border-t border-zinc-100 dark:border-zinc-800/80">
          <button
            onClick={() => setActiveSubTab('marketplace')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              activeSubTab === 'marketplace'
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 shadow-2xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/50'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>App Marketplace</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
              {catalog.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('installed')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              activeSubTab === 'installed'
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 shadow-2xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/50'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>My Installed Apps</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold">
              {installedApps.length}
            </span>
          </button>
        </div>
      </div>

      {/* Error state */}
      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/40 flex items-center gap-3 text-xs text-rose-600 dark:text-rose-400">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 2. Sub-Tab Content Viewport */}
      {loading ? (
        <div className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl p-16 text-center space-y-3">
          <Loader2 className="w-8 h-8 text-emerald-500 animate-spin mx-auto" />
          <p className="text-xs font-mono text-zinc-400">Loading Web Apps Hub catalog & runtime states...</p>
        </div>
      ) : activeSubTab === 'marketplace' ? (
        /* MARKETPLACE VIEW */
        <div className="space-y-6">
          {/* Search Bar & Category Filters */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
            {/* Search Input */}
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search WordPress, Nextcloud, Uptime Kuma, CMS..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors shadow-2xs"
              />
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-semibold'
                      : 'bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Catalog Grid */}
          {filteredCatalog.length === 0 ? (
            <div className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl p-12 text-center space-y-2">
              <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                No applications found matching "{searchQuery}"
              </p>
              <p className="text-xs text-zinc-400">
                Try refining your search keyword or clearing the category filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredCatalog.map((app) => {
                const isInstalled = installedApps.some(a => a.appId === app.id);
                return (
                  <AppCard
                    key={app.id}
                    app={app}
                    isInstalled={isInstalled}
                    onInstall={(target) => setInstallModalApp(target)}
                  />
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* INSTALLED APPS VIEW */
        <div className="space-y-6">
          <InstalledAppsGrid
            apps={installedApps}
            onUninstall={(target) => setUninstallTargetApp(target)}
            onViewLogs={(target) => setLogsTargetApp(target)}
            onRefresh={() => loadData(true)}
          />
        </div>
      )}

      {/* 3. 1-Click Install Modal */}
      <AppInstallModal
        app={installModalApp}
        isOpen={Boolean(installModalApp)}
        onClose={() => setInstallModalApp(null)}
        onSuccess={handleDeploySuccess}
        onViewLogs={(deployedApp) => {
          setInstallModalApp(null);
          setActiveSubTab('installed');
          setLogsTargetApp(deployedApp);
        }}
        token={token}
      />

      {/* 4. Strict Uninstall Confirmation Modal */}
      <UninstallModal
        app={uninstallTargetApp}
        isOpen={Boolean(uninstallTargetApp)}
        onClose={() => setUninstallTargetApp(null)}
        onConfirm={handleUninstallConfirm}
        isDeleting={isDeleting}
      />

      {/* 5. Live Container Logs Modal */}
      <AppLogsModal
        app={logsTargetApp}
        isOpen={Boolean(logsTargetApp)}
        onClose={() => setLogsTargetApp(null)}
        token={token}
      />
    </div>
  );
}
