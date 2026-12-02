import React, { useState, useEffect } from 'react';
import { 
  ServerCog, 
  RotateCw, 
  Play, 
  Square, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  RefreshCw,
  Search,
  X
} from 'lucide-react';
import ConfirmModal from './ConfirmModal';

export default function ServiceSupervisor({ token, onShowToast }) {
  const [services, setServices] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'inactive'
  const [loading, setLoading] = useState(false);
  const [actionInProgress, setActionInProgress] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [notSupported, setNotSupported] = useState(false);
  const [supportMessage, setSupportMessage] = useState('');

  const fetchServices = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/system/services', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.status === 501) {
        const data = await res.json().catch(() => ({}));
        setNotSupported(true);
        setSupportMessage(data.error || 'Systemd Supervisor is not supported on this host (systemctl not found).');
        setServices([]);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setNotSupported(false);
        setServices(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Failed to fetch services:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchServices();
    const interval = setInterval(fetchServices, 5000);
    return () => clearInterval(interval);
  }, [token]);

  const requestAction = (svc, action) => {
    if (action === 'stop' && svc.id === 'nexuscontrol') {
      onShowToast?.('Cannot stop the NexusControl monitoring service itself.', 'error');
      return;
    }
    setPendingAction({ svc, action });
  };

  const confirmAction = async () => {
    if (!pendingAction) return;
    const { svc, action } = pendingAction;
    setActionInProgress(svc.id);
    setPendingAction(null);

    try {
      const res = await fetch('/api/system/services/action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ serviceId: svc.id, action })
      });
      const data = await res.json();
      if (res.ok) {
        onShowToast?.(`Service ${svc.name} ${action}ed successfully`, 'success');
        fetchServices();
      } else {
        onShowToast?.(data.error || `Failed to ${action} service`, 'error');
      }
    } catch (err) {
      onShowToast?.(err.message, 'error');
    } finally {
      setActionInProgress(null);
    }
  };

  const activeCount = services.filter((s) => s.activeState === 'active').length;
  const filteredServices = services.filter((svc) => {
    if (statusFilter === 'active' && svc.activeState !== 'active') return false;
    if (statusFilter === 'inactive' && svc.activeState === 'active') return false;
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return (
      (svc.name || '').toLowerCase().includes(term) ||
      (svc.unit || '').toLowerCase().includes(term) ||
      (svc.activeState || '').toLowerCase().includes(term)
    );
  });

  return (
    <div className="nx-card p-5 flex flex-col">
      {/* Tier 1: Title Row (Matched to ProcessManager) */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400 shrink-0">
            <ServerCog className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 uppercase tracking-wider truncate">
                Systemd Service Supervisor
              </h2>
              {!notSupported && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 shrink-0">
                  {activeCount}/{services.length} active
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
              Monitor and lifecycle control for essential daemons
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchServices}
          title="Refresh Services"
          aria-label="Refresh Services"
          className="shrink-0 p-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Tier 2: Toolbar Row (Matched to ProcessManager) */}
      <div className="flex items-center gap-2.5 pb-4 mb-4 border-b border-zinc-200 dark:border-zinc-800/80">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            disabled={notSupported}
            placeholder="Filter by service or unit..."
            className={`w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg pl-8 ${
              search ? 'pr-7' : 'pr-3'
            } py-1.5 text-xs text-zinc-900 dark:text-zinc-200 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:border-sky-500/60 font-mono transition-colors disabled:opacity-50`}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              title="Clear filter"
              aria-label="Clear filter"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="inline-flex shrink-0 bg-zinc-100 dark:bg-zinc-900 p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-2.5 py-1 text-xs font-mono rounded-md transition-all cursor-pointer ${
              statusFilter === 'all'
                ? 'bg-sky-600 text-white font-medium shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('active')}
            className={`px-2.5 py-1 text-xs font-mono rounded-md transition-all cursor-pointer ${
              statusFilter === 'active'
                ? 'bg-emerald-600 text-white font-medium shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            Active
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('inactive')}
            className={`px-2.5 py-1 text-xs font-mono rounded-md transition-all cursor-pointer ${
              statusFilter === 'inactive'
                ? 'bg-rose-600 text-white font-medium shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            Down
          </button>
        </div>
      </div>

      {/* Systemd Unavailable Fallback */}
      {notSupported ? (
        <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-start space-x-3 text-xs">
          <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold text-amber-700 dark:text-amber-300 uppercase tracking-wide">
              Systemd Supervisor Unavailable
            </h3>
            <p className="text-zinc-600 dark:text-zinc-400 mt-1 leading-relaxed">
              {supportMessage || 'This Linux system does not run systemd or systemctl is unavailable (e.g., Alpine OpenRC, lightweight containers). Daemon lifecycle supervisor actions are disabled.'}
            </p>
          </div>
        </div>
      ) : (
        /* Constrained Scrollable Services List (Same 420px Height Limit as ProcessManager) */
        <div className="max-h-[420px] overflow-y-auto pr-1">
          {filteredServices.length === 0 ? (
            <div className="text-center py-8 text-xs font-mono text-zinc-400 dark:text-zinc-500">
              No matching services found.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {filteredServices.map((svc) => {
                const isActive = svc.activeState === 'active';
                const isBusy = actionInProgress === svc.id;

                return (
                  <div 
                    key={svc.id} 
                    className="bg-zinc-50/80 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800/80 rounded-lg p-3 flex flex-col justify-between transition-colors"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-200 truncate" title={svc.name}>
                          {svc.name}
                        </span>
                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono border shrink-0 ${
                          isActive 
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20' 
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                        }`}>
                          <span className={`w-1 h-1 rounded-full ${isActive ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-rose-500 dark:bg-rose-400'}`} />
                          {svc.activeState.toUpperCase()}
                        </span>
                      </div>

                      <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mb-2 truncate">
                        {svc.unit} {svc.mainPid > 0 && `(PID: ${svc.mainPid})`}
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800/60 flex items-center justify-between gap-1">
                      {isBusy ? (
                        <div className="w-full text-center py-1 text-xs font-mono text-zinc-500 dark:text-zinc-400 flex items-center justify-center gap-1.5">
                          <RefreshCw className="w-3 h-3 animate-spin text-emerald-500 dark:text-emerald-400" />
                          Executing...
                        </div>
                      ) : (
                        <>
                          <button
                            onClick={() => requestAction(svc, 'restart')}
                            className="flex-1 py-1 px-2 rounded bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white transition-colors text-[11px] font-mono flex items-center justify-center gap-1 cursor-pointer"
                            title="Restart Service"
                          >
                            <RotateCw className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                            Restart
                          </button>

                          {isActive ? (
                            <button
                              onClick={() => requestAction(svc, 'stop')}
                              disabled={svc.id === 'nexuscontrol'}
                              className="py-1 px-2 rounded bg-zinc-100 hover:bg-rose-50 dark:bg-zinc-900 dark:hover:bg-rose-500/10 hover:border-rose-300 dark:hover:border-rose-500/30 border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-rose-600 dark:text-zinc-400 dark:hover:text-rose-400 disabled:opacity-40 transition-colors text-[11px] font-mono flex items-center justify-center cursor-pointer"
                              title="Stop Service"
                            >
                              <Square className="w-3 h-3" />
                            </button>
                          ) : (
                            <button
                              onClick={() => requestAction(svc, 'start')}
                              className="py-1 px-2 rounded bg-zinc-100 hover:bg-emerald-50 dark:bg-zinc-900 dark:hover:bg-emerald-500/10 hover:border-emerald-300 dark:hover:border-emerald-500/30 border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-emerald-600 dark:text-zinc-400 dark:hover:text-emerald-400 transition-colors text-[11px] font-mono flex items-center justify-center cursor-pointer"
                              title="Start Service"
                            >
                              <Play className="w-3 h-3" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal */}
      <ConfirmModal
        isOpen={!!pendingAction}
        title={`${pendingAction?.action.toUpperCase()} Service`}
        message={`Are you sure you want to ${pendingAction?.action} the daemon '${pendingAction?.svc.name}' (${pendingAction?.svc.unit})?`}
        confirmText={`Execute ${pendingAction?.action}`}
        danger={pendingAction?.action === 'stop'}
        onConfirm={confirmAction}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
