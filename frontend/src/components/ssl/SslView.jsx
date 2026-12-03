import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Shield,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Unlock,
  KeyRound,
  RefreshCw,
  Plus,
  Trash2,
  Calendar,
  Clock,
  Globe,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  ExternalLink,
  Copy,
  Check,
  Search,
  Filter,
  Loader2,
  Terminal,
  Sparkles,
  Zap,
  FileCode2,
  X
} from 'lucide-react';
import VHostConfigModal from '../vhost/VHostConfigModal';

export default function SslView({ token, onShowToast }) {
  const [loading, setLoading] = useState(true);
  const [certbotStatus, setCertbotStatus] = useState(null);
  const [certificates, setCertificates] = useState([]);
  const [stats, setStats] = useState({
    totalDomains: 0,
    securedCount: 0,
    expiringCount: 0,
    unsecuredCount: 0
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | secured | expiring | unsecured
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastSynced, setLastSynced] = useState(null);

  // Modal States
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [issueDomain, setIssueDomain] = useState('');
  const [issueEmail, setIssueEmail] = useState('');
  const [isIssuing, setIsIssuing] = useState(false);
  const [issueError, setIssueError] = useState(null);

  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [revokeTargetDomain, setRevokeTargetDomain] = useState('');
  const [isRevoking, setIsRevoking] = useState(false);

  const [forceRenewModalOpen, setForceRenewModalOpen] = useState(false);
  const [forceRenewTargetDomain, setForceRenewTargetDomain] = useState('');
  const [configModalDomain, setConfigModalDomain] = useState(null);

  const [isRenewingAll, setIsRenewingAll] = useState(false);
  const [renewingDomain, setRenewingDomain] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  // Active Asynchronous FIFO Jobs
  const [activeJobs, setActiveJobs] = useState([]);
  const activePollers = useRef(new Set());
  const activeIntervals = useRef(new Map());
  const fetchDataRef = useRef(null);

  // Global concurrency guard
  const isAnyActionRunning = isIssuing || isRevoking || isRenewingAll || Boolean(renewingDomain);

  // Poll a single background job until completed, skipped, or failed
  const trackJob = useCallback((jobId, actionType, domain) => {
    if (!jobId) return;

    setActiveJobs((prev) => {
      if (prev.some((j) => j.id === jobId)) return prev;
      return [
        {
          id: jobId,
          type: actionType,
          domain: domain || 'all',
          status: 'queued',
          message: 'Queued in FIFO worker...',
          createdAt: new Date().toISOString()
        },
        ...prev
      ];
    });

    if (activePollers.current.has(jobId)) return;
    activePollers.current.add(jobId);

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/ssl/jobs/${jobId}?t=${Date.now()}`, {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (!res.ok) {
          if (res.status === 404) {
            clearInterval(interval);
            activeIntervals.current.delete(jobId);
            activePollers.current.delete(jobId);
            setActiveJobs((prev) => prev.filter((j) => j.id !== jobId));
          }
          return;
        }

        const job = await res.json();
        setActiveJobs((prev) =>
          prev.map((j) => (j.id === jobId ? { ...j, ...job } : j))
        );

        if (job.status === 'completed') {
          clearInterval(interval);
          activeIntervals.current.delete(jobId);
          activePollers.current.delete(jobId);
          if (job.selfHealed) {
            onShowToast?.(
              job.message || `Certificate for ${job.domain} renewed and auto-migrated from legacy webroot!`,
              'success'
            );
          } else {
            onShowToast?.(job.message || `SSL ${job.type} completed for ${job.domain}!`, 'success');
          }
          fetchDataRef.current?.(true);
          setTimeout(() => {
            setActiveJobs((prev) => prev.filter((j) => j.id !== jobId));
          }, 3500);
        } else if (job.status === 'skipped') {
          clearInterval(interval);
          activeIntervals.current.delete(jobId);
          activePollers.current.delete(jobId);
          onShowToast?.(
            job.message || `Certificate for ${job.domain} not yet due for renewal (>30 days remaining).`,
            'warning'
          );
          setTimeout(() => {
            setActiveJobs((prev) => prev.filter((j) => j.id !== jobId));
          }, 3500);
        } else if (job.status === 'failed') {
          clearInterval(interval);
          activeIntervals.current.delete(jobId);
          activePollers.current.delete(jobId);
          onShowToast?.(
            job.error || job.message || `SSL ${job.type} failed for ${job.domain}.`,
            'error'
          );
          setTimeout(() => {
            setActiveJobs((prev) => prev.filter((j) => j.id !== jobId));
          }, 5000);
        }
      } catch (err) {
        console.warn(`[SSL] Polling error for job ${jobId}:`, err.message);
      }
    }, 2000);

    activeIntervals.current.set(jobId, interval);
  }, [token, onShowToast]);

  // Fetch status, certificates & active jobs
  const fetchData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setIsRefreshing(true);
    } else {
      setLoading(true);
    }
    const timestamp = Date.now();
    try {
      const [statusRes, certsRes, jobsRes] = await Promise.all([
        fetch(`/api/ssl/status?t=${timestamp}`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`/api/ssl/certificates?t=${timestamp}`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`/api/ssl/jobs?t=${timestamp}`, {
          headers: { Authorization: `Bearer ${token}` }
        })
      ]);

      if (!statusRes.ok || !certsRes.ok) {
        throw new Error('Failed to load SSL certificates or Certbot status.');
      }

      const statusData = await statusRes.json();
      const certsData = await certsRes.json();

      setCertbotStatus(statusData);
      setCertificates(certsData.certificates || []);
      setStats(certsData.stats || {
        totalDomains: 0,
        securedCount: 0,
        expiringCount: 0,
        unsecuredCount: 0
      });
      setLastSynced(new Date());

      // Track active jobs from server if any
      if (jobsRes.ok) {
        const jobsData = await jobsRes.json();
        const pendingJobs = (jobsData.jobs || []).filter(
          (j) => j.status === 'queued' || j.status === 'running'
        );
        for (const pj of pendingJobs) {
          trackJob(pj.id, pj.type, pj.domain);
        }
      }

      if (isRefresh) {
        onShowToast?.('SSL certificates and status refreshed.', 'info');
      }
    } catch (err) {
      onShowToast?.(err.message, 'error');
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [token, onShowToast, trackJob]);

  // Keep fetchDataRef up to date
  useEffect(() => {
    fetchDataRef.current = fetchData;
  }, [fetchData]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Cleanup active intervals on unmount
  useEffect(() => {
    return () => {
      activeIntervals.current.forEach((intervalId) => clearInterval(intervalId));
      activeIntervals.current.clear();
      activePollers.current.clear();
    };
  }, []);

  // Copy helper
  const copyToClipboard = (text, key) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // 1. Issue Certificate Handlers
  const handleOpenIssueModal = (prefillDomain = '') => {
    setIssueDomain(prefillDomain || '');
    setIssueEmail('');
    setIssueError(null);
    setIssueModalOpen(true);
  };

  const handleIssueSubmit = async (e) => {
    e.preventDefault();
    if (!issueDomain.trim() || !issueEmail.trim()) {
      setIssueError('Domain and administrator email are required.');
      return;
    }

    setIssueError(null);
    setIsIssuing(true);

    try {
      const res = await fetch('/api/ssl/provision', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          domain: issueDomain.trim(),
          email: issueEmail.trim()
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'SSL certificate provisioning failed.');
      }

      if (data.jobId) {
        trackJob(data.jobId, 'provision', issueDomain.trim());
        onShowToast?.(`SSL provisioning queued for ${issueDomain.trim()}. Processing in background...`, 'info');
      } else {
        onShowToast?.(`SSL certificate issued for ${issueDomain.trim()}`, 'success');
        fetchData(true);
      }
      setIssueModalOpen(false);
    } catch (err) {
      setIssueError(err.message);
    } finally {
      setIsIssuing(false);
    }
  };

  // 2. Renew Handlers
  const handleOpenForceRenewModal = (domain) => {
    setForceRenewTargetDomain(domain);
    setForceRenewModalOpen(true);
  };

  const handleRenewSingle = async (domain, force = false) => {
    setRenewingDomain(domain);
    try {
      const res = await fetch('/api/ssl/renew', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ domain, force })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Renewal failed for ${domain}.`);
      }

      if (data.jobId) {
        trackJob(data.jobId, force ? 'force_renew' : 'renew', domain);
        onShowToast?.(`SSL renewal queued for ${domain}. Processing in background...`, 'info');
      } else {
        if (data.skipped) {
          onShowToast?.(
            `Certificate not yet due for renewal (>30 days left). Use Force Renew to override.`,
            'warning'
          );
        } else if (data.renewed) {
          onShowToast?.(`Certificate for ${domain} renewed successfully!`, 'success');
          fetchData(true);
        } else {
          onShowToast?.(data.message || `Renewal evaluated for ${domain}.`, 'info');
        }
      }
    } catch (err) {
      onShowToast?.(err.message, 'error');
    } finally {
      setRenewingDomain(null);
    }
  };

  const handleRenewAll = async (force = false) => {
    setIsRenewingAll(true);
    try {
      const res = await fetch('/api/ssl/renew', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ force })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Batch renewal failed.');
      }

      if (data.jobId) {
        trackJob(data.jobId, 'renew_all', 'all');
        onShowToast?.('Batch SSL renewal queued in FIFO worker. Processing...', 'info');
      } else {
        if (data.skipped) {
          onShowToast?.('No certificates were due for renewal (>30 days remaining).', 'warning');
        } else if (data.renewed) {
          onShowToast?.('All eligible certificates renewed successfully!', 'success');
          fetchData(true);
        } else {
          onShowToast?.(data.message || 'Renewal evaluated.', 'info');
        }
      }
    } catch (err) {
      onShowToast?.(err.message, 'error');
    } finally {
      setIsRenewingAll(false);
    }
  };

  // 3. Revoke Handlers
  const handleOpenRevokeModal = (domain) => {
    setRevokeTargetDomain(domain);
    setRevokeModalOpen(true);
  };

  const handleRevokeConfirm = async () => {
    if (!revokeTargetDomain) return;
    setIsRevoking(true);
    try {
      const res = await fetch(`/api/ssl/${encodeURIComponent(revokeTargetDomain)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to revoke certificate for ${revokeTargetDomain}.`);
      }

      if (data.jobId) {
        trackJob(data.jobId, 'revoke', revokeTargetDomain);
        onShowToast?.(`SSL revocation queued for ${revokeTargetDomain}. Processing...`, 'info');
      } else {
        onShowToast?.(`Certificate for ${revokeTargetDomain} revoked. vHost reverted to HTTP.`, 'info');
        fetchData(true);
      }
      setRevokeModalOpen(false);
    } catch (err) {
      onShowToast?.(err.message, 'error');
    } finally {
      setIsRevoking(false);
    }
  };

  // Filtered certificates list
  const filteredCertificates = useMemo(() => {
    return certificates.filter((item) => {
      const matchesSearch =
        item.domain.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.domains && item.domains.some((d) => d.toLowerCase().includes(searchQuery.toLowerCase())));

      if (!matchesSearch) return false;

      if (statusFilter === 'secured') return item.secured && item.status !== 'expiring_soon';
      if (statusFilter === 'expiring') return item.status === 'expiring_soon';
      if (statusFilter === 'unsecured') return !item.secured;
      return true;
    });
  }, [certificates, searchQuery, statusFilter]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[450px] gap-3 text-zinc-500">
        <Loader2 className="w-8 h-8 animate-spin text-emerald-500" />
        <p className="text-sm font-mono">Inspecting SSL certificates & Certbot state...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 tracking-tight">
              SSL & Let's Encrypt Engine
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              v1.14.4
            </span>
            {activeJobs.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-medium rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 animate-pulse">
                <Loader2 className="w-3 h-3 animate-spin text-emerald-500" />
                <span>{activeJobs.length} active job{activeJobs.length > 1 ? 's' : ''} in queue</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-1">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Automated 1-click certificate issuance, renewal daemon inspection, and Nginx SSL orchestration
            </p>
            {lastSynced && (
              <span className="text-[11px] text-zinc-400 font-mono hidden md:inline">
                • Last synced: {lastSynced.toLocaleTimeString()}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => fetchData(true)}
            disabled={isRefreshing || isAnyActionRunning}
            className="px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 disabled:pointer-events-none"
            title="Refresh SSL certificates and Certbot state"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-emerald-500' : ''}`} />
            <span>{isRefreshing ? 'Syncing...' : 'Refresh'}</span>
          </button>

          {certbotStatus?.isInstalled && (
            <>
              <button
                onClick={handleRenewAll}
                disabled={isRenewingAll || isAnyActionRunning}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181b] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
              >
                {isRenewingAll ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                )}
                <span>Renew All Certs</span>
              </button>

              <button
                onClick={() => handleOpenIssueModal()}
                disabled={isAnyActionRunning}
                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-xs font-semibold text-white flex items-center gap-1.5 shadow-xs transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Issue Certificate</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Graceful Fallback Card when Certbot is Not Installed */}
      {!certbotStatus?.isInstalled && (
        <div className="p-6 rounded-2xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Certbot & ACME Client Not Detected on Host
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                To issue and automatically renew free Let's Encrypt SSL/TLS certificates, install the native Certbot package and Nginx authenticator plugin on your server:
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {/* Ubuntu / Debian snippet */}
            <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                <span className="font-semibold">Ubuntu / Debian (APT)</span>
                <button
                  onClick={() =>
                    copyToClipboard(
                      'sudo apt update && sudo apt install -y certbot python3-certbot-nginx',
                      'apt-install'
                    )
                  }
                  className="text-zinc-400 hover:text-emerald-500 flex items-center gap-1 text-[11px] font-mono cursor-pointer"
                >
                  {copiedKey === 'apt-install' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'apt-install' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <code className="block p-2 rounded-lg bg-zinc-100 dark:bg-zinc-950 text-[11px] font-mono text-emerald-600 dark:text-emerald-400 overflow-x-auto">
                sudo apt install certbot python3-certbot-nginx
              </code>
            </div>

            {/* AlmaLinux / RHEL snippet */}
            <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                <span className="font-semibold">AlmaLinux / RHEL / Rocky (DNF)</span>
                <button
                  onClick={() =>
                    copyToClipboard(
                      'sudo dnf install -y epel-release && sudo dnf install -y certbot python3-certbot-nginx',
                      'dnf-install'
                    )
                  }
                  className="text-zinc-400 hover:text-emerald-500 flex items-center gap-1 text-[11px] font-mono cursor-pointer"
                >
                  {copiedKey === 'dnf-install' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'dnf-install' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <code className="block p-2 rounded-lg bg-zinc-100 dark:bg-zinc-950 text-[11px] font-mono text-emerald-600 dark:text-emerald-400 overflow-x-auto">
                sudo dnf install certbot python3-certbot-nginx
              </code>
            </div>
          </div>
        </div>
      )}

      {/* Active Asynchronous FIFO Jobs Banner */}
      {activeJobs.length > 0 && (
        <div className="p-4 rounded-2xl bg-zinc-50/80 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-500 animate-pulse" />
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 uppercase tracking-wider font-mono">
                Active SSL Jobs (Async FIFO Queue)
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                {activeJobs.length} serialized
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 font-mono hidden sm:inline">
              Self-Healing Worker Active • Hard 180s Timeout Guard
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {activeJobs.map((job) => {
              const isRunning = job.status === 'running';
              const isQueued = job.status === 'queued';
              const isDone = job.status === 'completed';
              const isSkipped = job.status === 'skipped';

              return (
                <div
                  key={job.id}
                  className="p-3 rounded-xl bg-white dark:bg-[#18181b] border border-zinc-200 dark:border-zinc-800 shadow-2xs flex flex-col justify-between gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {job.domain}
                    </span>
                    <span className="capitalize px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-700">
                      {job.type}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-1.5">
                      {isRunning ? (
                        <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>Certbot Running</span>
                        </span>
                      ) : isQueued ? (
                        <span className="flex items-center gap-1 text-amber-500 font-medium">
                          <Clock className="w-3 h-3" />
                          <span>Queued in FIFO</span>
                        </span>
                      ) : isDone ? (
                        <span className="flex items-center gap-1 text-emerald-500 font-medium">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{job.selfHealed ? 'Migrated & Done' : 'Completed'}</span>
                        </span>
                      ) : isSkipped ? (
                        <span className="flex items-center gap-1 text-amber-500 font-medium">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Skipped</span>
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-rose-500 font-medium">
                          <AlertCircle className="w-3 h-3" />
                          <span>Failed</span>
                        </span>
                      )}
                    </div>
                    <span className="text-zinc-400 font-mono text-[10px]">
                      {job.id.slice(-8)}
                    </span>
                  </div>

                  {job.message && (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate" title={job.message}>
                      {job.message}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* KPI Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Domains */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800/80 shadow-2xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">Total Domains</span>
            <div className="p-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
              <Globe className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 font-mono">
            {stats.totalDomains}
          </div>
          <p className="text-[11px] text-zinc-400">Configured in Nginx & Certbot</p>
        </div>

        {/* Secured HTTPS */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800/80 shadow-2xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">HTTPS Secured</span>
            <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 font-mono">
            {stats.securedCount}
          </div>
          <p className="text-[11px] text-zinc-400">
            {stats.totalDomains > 0 ? `${Math.round((stats.securedCount / stats.totalDomains) * 100)}% encryption coverage` : '0%'}
          </p>
        </div>

        {/* Expiring Soon */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800/80 shadow-2xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">Expiring Soon</span>
            <div className={`p-1.5 rounded-lg border ${stats.expiringCount > 0 ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 border-transparent'}`}>
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className={`text-2xl font-bold font-mono ${stats.expiringCount > 0 ? 'text-amber-500' : 'text-zinc-900 dark:text-zinc-100'}`}>
            {stats.expiringCount}
          </div>
          <p className="text-[11px] text-zinc-400">&lt; 30 days remaining</p>
        </div>

        {/* Auto-Renewal Daemon */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800/80 shadow-2xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">Auto-Renewal Daemon</span>
            <div className={`p-1.5 rounded-lg border ${certbotStatus?.autoRenewActive ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 border-transparent'}`}>
              <RefreshCw className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-sm font-semibold px-2 py-0.5 rounded-full font-mono ${certbotStatus?.autoRenewActive ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500 border border-zinc-300 dark:border-zinc-700'}`}>
              {certbotStatus?.autoRenewActive ? 'Active (certbot.timer)' : 'Inactive / Manual'}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">
            {certbotStatus?.version ? `Certbot v${certbotStatus.version}` : 'Version undetected'}
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800/80 shadow-2xs">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by domain name or SAN..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
          />
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              statusFilter === 'all'
                ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            All ({stats.totalDomains})
          </button>
          <button
            onClick={() => setStatusFilter('secured')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              statusFilter === 'secured'
                ? 'bg-emerald-500 text-white'
                : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            Secured ({stats.securedCount})
          </button>
          <button
            onClick={() => setStatusFilter('expiring')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              statusFilter === 'expiring'
                ? 'bg-amber-500 text-white'
                : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            Expiring Soon ({stats.expiringCount})
          </button>
          <button
            onClick={() => setStatusFilter('unsecured')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              statusFilter === 'unsecured'
                ? 'bg-zinc-500 text-white'
                : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            Unsecured ({stats.unsecuredCount})
          </button>
        </div>
      </div>

      {/* Main Certificates Data Table */}
      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#151518] shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 text-zinc-500 font-medium">
                <th className="py-3.5 px-4">Domain & vHost</th>
                <th className="py-3.5 px-4">Security Status</th>
                <th className="py-3.5 px-4">Expiry Countdown</th>
                <th className="py-3.5 px-4">Valid Until</th>
                <th className="py-3.5 px-4">Covered SANs</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60 font-mono">
              {filteredCertificates.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-zinc-400 font-sans">
                    <Lock className="w-8 h-8 mx-auto text-zinc-300 dark:text-zinc-700 mb-2 opacity-60" />
                    <p className="text-sm font-medium">No certificates or domains found</p>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {searchQuery ? 'Try adjusting your search filter.' : 'Issue a certificate or add an Nginx virtual host.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredCertificates.map((item) => {
                  const isExpiringSoon = item.status === 'expiring_soon';
                  const isExpired = item.status === 'expired';
                  const isSecured = item.secured;
                  const isRenewingThis = renewingDomain === item.domain;

                  return (
                    <tr
                      key={item.domain}
                      className="hover:bg-zinc-50/60 dark:hover:bg-zinc-900/30 transition-colors"
                    >
                      {/* Domain & vHost */}
                      <td className="py-3.5 px-4 font-sans">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`p-1.5 rounded-lg shrink-0 ${
                              isSecured
                                ? 'bg-emerald-500/10 text-emerald-500'
                                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {isSecured ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-zinc-900 dark:text-zinc-100 font-mono text-xs">
                                {item.domain}
                              </span>
                              {item.isLegacyWebroot && (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20 shrink-0"
                                  title="Uses legacy webroot authenticator. NexusControl will automatically self-heal and migrate this to Nginx on renewal."
                                >
                                  Legacy Webroot
                                </span>
                              )}
                              <a
                                href={`${isSecured ? 'https' : 'http'}://${item.domain}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-zinc-400 hover:text-emerald-500 transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                            <div className="text-[11px] text-zinc-400 flex items-center gap-1.5 mt-0.5">
                              {item.vhost ? (
                                <span className="capitalize">
                                  vHost: {item.vhost.type} • {item.vhost.enabled ? 'Enabled' : 'Disabled'}
                                </span>
                              ) : (
                                <span>Host / Standalone Certificate</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Security Status */}
                      <td className="py-3.5 px-4 font-sans">
                        {isExpired ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/10 text-rose-500 border border-rose-500/20">
                            <AlertCircle className="w-3 h-3" />
                            <span>Expired</span>
                          </span>
                        ) : isExpiringSoon ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-500 border border-amber-500/20">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Expiring Soon</span>
                          </span>
                        ) : isSecured ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                            <ShieldCheck className="w-3 h-3" />
                            <span>Secured (HTTPS)</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-500 border border-zinc-200 dark:border-zinc-700">
                            <Unlock className="w-3 h-3" />
                            <span>HTTP Only</span>
                          </span>
                        )}
                      </td>

                      {/* Expiry Countdown */}
                      <td className="py-3.5 px-4 font-mono">
                        {isSecured ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-semibold ${
                                  isExpired
                                    ? 'text-rose-500'
                                    : isExpiringSoon
                                    ? 'text-amber-500'
                                    : 'text-zinc-800 dark:text-zinc-200'
                                }`}
                              >
                                {isExpired ? '0 days' : `${item.daysRemaining} days left`}
                              </span>
                            </div>
                            <div className="w-24 h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  isExpired
                                    ? 'bg-rose-500'
                                    : isExpiringSoon
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                                }`}
                                style={{
                                  width: `${Math.min(100, Math.max(5, (item.daysRemaining / 90) * 100))}%`
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-zinc-400 font-sans text-xs">—</span>
                        )}
                      </td>

                      {/* Valid Until */}
                      <td className="py-3.5 px-4 font-mono text-zinc-600 dark:text-zinc-400 text-xs">
                        {item.expiryDate ? (
                          new Date(item.expiryDate).toLocaleDateString(undefined, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric'
                          })
                        ) : (
                          <span className="text-zinc-400 font-sans">—</span>
                        )}
                      </td>

                      {/* Covered SANs */}
                      <td className="py-3.5 px-4 text-xs font-mono text-zinc-500 max-w-xs truncate">
                        {item.domains && item.domains.length > 0 ? (
                          <span>{item.domains.join(', ')}</span>
                        ) : (
                          <span className="font-sans text-zinc-400">—</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right font-sans">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfigModalDomain(item.domain)}
                            title="View & Edit Nginx Config"
                            className="px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <FileCode2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span className="hidden lg:inline">Nginx</span>
                          </button>

                          {!isSecured ? (
                            <button
                              onClick={() => handleOpenIssueModal(item.domain)}
                              disabled={isAnyActionRunning}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1 shadow-2xs transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Issue SSL</span>
                            </button>
                          ) : (
                            <>
                              <button
                                onClick={() => handleRenewSingle(item.domain, false)}
                                disabled={isRenewingThis || isAnyActionRunning}
                                title="Evaluate and renew certificate (if <30 days remaining)"
                                className="px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-xs font-medium flex items-center gap-1 transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
                              >
                                {isRenewingThis ? (
                                  <Loader2 className="w-3 h-3 animate-spin text-emerald-500" />
                                ) : (
                                  <RefreshCw className="w-3 h-3 text-zinc-400 hover:text-emerald-500" />
                                )}
                                <span className="hidden sm:inline">Renew</span>
                              </button>

                              <button
                                onClick={() => handleOpenForceRenewModal(item.domain)}
                                disabled={isRenewingThis || isAnyActionRunning}
                                title="Force renewal immediately (override 30-day limit)"
                                className="px-2 py-1.5 rounded-lg border border-amber-200 dark:border-amber-900/40 bg-amber-50/30 dark:bg-amber-950/20 hover:bg-amber-100/60 dark:hover:bg-amber-900/40 text-amber-600 dark:text-amber-400 text-xs font-medium flex items-center gap-1 transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
                              >
                                <Zap className="w-3 h-3 text-amber-500" />
                                <span className="hidden sm:inline">Force</span>
                              </button>

                              <button
                                onClick={() => handleOpenRevokeModal(item.domain)}
                                disabled={isAnyActionRunning}
                                title="Revoke certificate and downgrade vHost to HTTP"
                                className="px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span className="hidden sm:inline">Revoke</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 1. Modal: Issue Certificate                                   */}
      {/* ------------------------------------------------------------- */}
      {issueModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800 rounded-3xl max-w-md w-full shadow-2xl overflow-hidden flex flex-col">
            <div className="px-6 py-5 border-b border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between bg-zinc-50/50 dark:bg-zinc-900/30">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Issue Let's Encrypt SSL
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Free, automated ACME HTTPS certificate
                  </p>
                </div>
              </div>
              {!isIssuing && (
                <button
                  onClick={() => setIssueModalOpen(false)}
                  className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <form onSubmit={handleIssueSubmit} className="p-6 space-y-4">
              {issueError && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/40 flex items-start gap-2.5 text-xs text-rose-600 dark:text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{issueError}</span>
                </div>
              )}

              {/* Target Domain Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Target Domain</span>
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. app.mydomain.com"
                  value={issueDomain}
                  onChange={(e) => setIssueDomain(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                />
              </div>

              {/* Admin Email Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-sky-500" />
                  <span>Administrator Email</span>
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  placeholder="admin@mydomain.com"
                  value={issueEmail}
                  onChange={(e) => setIssueEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                />
                <p className="text-[11px] text-zinc-400">
                  Used by Let's Encrypt for certificate expiry alerts.
                </p>
              </div>

              {/* Informational Callout */}
              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-zinc-800 dark:text-zinc-200">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Pre-flight ACME Verification</span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Before requesting issuance, ensure this domain's DNS A-record points directly to this VPS server. NexusControl will configure port 443 with HTTP/2 and 301 HTTPS redirection.
                </p>
              </div>

              {/* Submit Buttons */}
              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIssueModalOpen(false)}
                  disabled={isIssuing}
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isIssuing || isAnyActionRunning}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-xs font-semibold text-white flex items-center gap-2 shadow-xs transition-all disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
                >
                  {isIssuing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Provisioning ACME...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>Issue & Activate SSL</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 2. Modal: Revoke Certificate Confirmation                     */}
      {/* ------------------------------------------------------------- */}
      {revokeModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800 rounded-3xl max-w-md w-full shadow-2xl overflow-hidden flex flex-col">
            <div className="px-6 py-5 border-b border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between bg-rose-50/30 dark:bg-rose-950/20">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-rose-500/10 text-rose-500 border border-rose-500/20">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Revoke Certificate
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Irreversible certificate revocation
                  </p>
                </div>
              </div>
              {!isRevoking && (
                <button
                  onClick={() => setRevokeModalOpen(false)}
                  className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Are you sure you want to revoke and delete the SSL/TLS certificate for{' '}
                <strong className="font-mono text-zinc-900 dark:text-zinc-100">{revokeTargetDomain}</strong>?
              </p>
              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 text-xs text-rose-600 dark:text-rose-400">
                NexusControl will notify the ACME authority, remove the certificate files, and revert the Nginx virtual host configuration to HTTP port 80.
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setRevokeModalOpen(false)}
                  disabled={isRevoking}
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRevokeConfirm}
                  disabled={isRevoking || isAnyActionRunning}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-xs font-semibold text-white flex items-center gap-2 shadow-xs transition-all disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
                >
                  {isRevoking ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Revoking...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Revoke & Revert to HTTP</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 3. Modal: Force Renew Confirmation                           */}
      {/* ------------------------------------------------------------- */}
      {forceRenewModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800 rounded-3xl max-w-md w-full shadow-2xl overflow-hidden flex flex-col">
            <div className="px-6 py-5 border-b border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between bg-amber-50/40 dark:bg-amber-950/20">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Force Certificate Renewal
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Override standard 30-day renewal threshold
                  </p>
                </div>
              </div>
              {renewingDomain !== forceRenewTargetDomain && (
                <button
                  onClick={() => setForceRenewModalOpen(false)}
                  className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                You are requesting an immediate certificate renewal for{' '}
                <strong className="font-mono text-zinc-900 dark:text-zinc-100">{forceRenewTargetDomain}</strong>{' '}
                by passing the <code className="px-1 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[11px]">--force-renewal</code> flag to Certbot.
              </p>

              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 text-xs text-amber-700 dark:text-amber-400 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Let's Encrypt Rate Limits</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  Let's Encrypt enforces a strict limit of <strong>5 duplicate certificates per week</strong> (per registered domain). Only force renewal if you are renewing keys or recovering a broken certificate.
                </p>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setForceRenewModalOpen(false)}
                  disabled={renewingDomain === forceRenewTargetDomain}
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const dom = forceRenewTargetDomain;
                    setForceRenewModalOpen(false);
                    await handleRenewSingle(dom, true);
                  }}
                  disabled={renewingDomain === forceRenewTargetDomain || isAnyActionRunning}
                  className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-95 text-xs font-semibold text-white flex items-center gap-2 shadow-xs transition-all disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
                >
                  {renewingDomain === forceRenewTargetDomain ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Forcing Renewal...</span>
                    </>
                  ) : (
                    <>
                      <Zap className="w-3.5 h-3.5" />
                      <span>Force Renew Now</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Shared Nginx Config Viewer & Editor Modal */}
      <VHostConfigModal
        isOpen={Boolean(configModalDomain)}
        onClose={() => setConfigModalDomain(null)}
        domain={configModalDomain}
        token={token}
        endpointMode="ssl"
        onSaved={() => fetchData(true)}
        onShowToast={onShowToast}
      />
    </div>
  );
}
