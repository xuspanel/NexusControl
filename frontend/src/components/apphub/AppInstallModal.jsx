import React, { useState, useEffect } from 'react';
import {
  X,
  Globe,
  Mail,
  Lock,
  Database,
  ArrowRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Sparkles,
  Server,
  RefreshCw,
  Copy,
  Check,
  Terminal,
  AlertTriangle
} from 'lucide-react';

const DEPLOYMENT_STEPS = [
  'Allocating isolated host port & verifying network routes...',
  'Provisioning dedicated database & Docker bridge connectivity...',
  'Pulling Docker image & mounting persistent storage...',
  'Wiring app-grade Nginx reverse proxy & validating syntax...',
  'Starting container & verifying HTTP readiness...'
];

export default function AppInstallModal({ app, isOpen, onClose, onSuccess, onViewLogs, token }) {
  const [domain, setDomain] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [enableSSL, setEnableSSL] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isDeploying, setIsDeploying] = useState(false);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [error, setError] = useState(null);
  const [deployedResult, setDeployedResult] = useState(null);
  const [liveStatus, setLiveStatus] = useState(null);
  const [liveHealthDetail, setLiveHealthDetail] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setDomain('');
      setAdminEmail('');
      setAdminPassword('');
      setEnableSSL(false);
      setError(null);
      setDeployedResult(null);
      setLiveStatus(null);
      setLiveHealthDetail(null);
      setIsDeploying(false);
      setCurrentStepIndex(0);
    }
  }, [isOpen, app]);

  // Poll /api/apps every 3s while deployed app is still initializing ('booting')
  useEffect(() => {
    if (!isOpen || !deployedResult?.id || !token) return;
    const currentStatus = liveStatus || deployedResult.status || 'booting';
    if (currentStatus !== 'booting') return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/apps?t=${Date.now()}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) return;
        const list = await res.json();
        const found = Array.isArray(list) ? list.find((a) => a.id === deployedResult.id) : null;
        if (found) {
          setLiveStatus(found.status);
          if (found.healthDetail) setLiveHealthDetail(found.healthDetail);
        }
      } catch (_) {}
    }, 3000);

    return () => clearInterval(timer);
  }, [isOpen, deployedResult, liveStatus, token]);

  if (!isOpen || !app) return null;

  const generateRandomPassword = () => {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*';
    let pass = '';
    for (let i = 0; i < 16; i++) {
      pass += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setAdminPassword(pass);
  };

  const copyToClipboard = (text, key) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleDeploy = async (e) => {
    e.preventDefault();
    if (!domain.trim()) {
      setError('Please provide a target domain name.');
      return;
    }

    setError(null);
    setIsDeploying(true);
    setCurrentStepIndex(0);

    // Simulate animated step progression while the backend runs the pipeline
    const stepInterval = setInterval(() => {
      setCurrentStepIndex((prev) => {
        if (prev < DEPLOYMENT_STEPS.length - 2) {
          return prev + 1;
        }
        return prev;
      });
    }, 1800);

    try {
      const res = await fetch('/api/apphub/install', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          appId: app.id,
          domain: domain.trim(),
          adminEmail: adminEmail.trim(),
          adminPassword: adminPassword.trim(),
          enableSSL
        })
      });

      clearInterval(stepInterval);

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Deployment failed');
      }

      setCurrentStepIndex(DEPLOYMENT_STEPS.length - 1);
      setDeployedResult(data);
      if (onSuccess) onSuccess(data);
    } catch (err) {
      clearInterval(stepInterval);
      setIsDeploying(false);
      setError(err.message || 'Deployment failed unexpectedly.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white dark:bg-[#151518] border border-zinc-200 dark:border-zinc-800 rounded-3xl max-w-lg w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-5 border-b border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between bg-zinc-50/50 dark:bg-zinc-900/30">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/60 flex items-center justify-center p-2 shrink-0">
              <div
                className="w-full h-full flex items-center justify-center"
                dangerouslySetInnerHTML={{ __html: app.iconSvg }}
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Deploy {app.name}
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  1-Click
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {app.category} • Image: {app.image}
              </p>
            </div>
          </div>

          {!isDeploying && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {deployedResult ? (() => {
            const effectiveStatus = liveStatus || deployedResult.status || 'booting';
            const isReady = effectiveStatus === 'running';
            const isBooting = effectiveStatus === 'booting';
            const isUnhealthy = effectiveStatus === 'unhealthy';

            return (
              /* POST-DEPLOY STATUS VIEW */
              <div className="space-y-5 text-center py-2 animate-in zoom-in-95 duration-200">
                <div
                  className={`w-14 h-14 rounded-2xl border flex items-center justify-center mx-auto shadow-inner ${
                    isReady
                      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500'
                      : isUnhealthy
                      ? 'bg-rose-500/10 border-rose-500/25 text-rose-500'
                      : 'bg-sky-500/10 border-sky-500/25 text-sky-500'
                  }`}
                >
                  {isReady ? (
                    <CheckCircle2 className="w-8 h-8" />
                  ) : isUnhealthy ? (
                    <AlertTriangle className="w-8 h-8" />
                  ) : (
                    <Loader2 className="w-8 h-8 animate-spin" />
                  )}
                </div>

                <div>
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                    {isReady
                      ? `${app.name} is Live!`
                      : isUnhealthy
                      ? `${app.name} Initialization Warning`
                      : `Initializing ${app.name}...`}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    {isReady
                      ? 'Container is healthy and responding to HTTP traffic.'
                      : isUnhealthy
                      ? 'The container failed its readiness probe. Inspect container logs for details.'
                      : 'Container, storage, and reverse proxy are deployed. Waiting for application HTTP readiness to avoid 502 errors...'}
                  </p>
                </div>

                {isUnhealthy && liveHealthDetail && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 text-left text-[11px] font-mono text-rose-600 dark:text-rose-300 max-h-24 overflow-y-auto">
                    {liveHealthDetail}
                  </div>
                )}

                {/* Deployment Details Box */}
                <div className="bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 text-left space-y-3 font-mono text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400 font-sans">Status:</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono uppercase border ${
                        isReady
                          ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                          : isUnhealthy
                          ? 'bg-rose-500/10 text-rose-500 border-rose-500/20'
                          : 'bg-sky-500/10 text-sky-500 border-sky-500/20 animate-pulse'
                      }`}
                    >
                      {isBooting ? 'Initializing...' : effectiveStatus}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400 font-sans">Domain:</span>
                    {isReady ? (
                      <a
                        href={deployedResult.url || `http://${deployedResult.domain}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 font-semibold"
                      >
                        <span>{deployedResult.domain}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-zinc-700 dark:text-zinc-300 font-semibold">
                        {deployedResult.domain}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400 font-sans">Host Port:</span>
                    <span className="text-zinc-800 dark:text-zinc-200">:{deployedResult.hostPort}</span>
                  </div>

                  {deployedResult.dbDetails?.name && (
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-400 font-sans">Database:</span>
                      <span className="text-zinc-800 dark:text-zinc-200">{deployedResult.dbDetails.name}</span>
                    </div>
                  )}

                  {deployedResult.dbDetails?.user && (
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-400 font-sans">DB User:</span>
                      <span className="text-zinc-800 dark:text-zinc-200">{deployedResult.dbDetails.user}</span>
                    </div>
                  )}

                  {deployedResult.ssl && (
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-400 font-sans">SSL / HTTPS:</span>
                      <span className={`text-xs font-mono px-2 py-0.5 rounded-full ${deployedResult.ssl.success ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20' : 'bg-amber-500/10 text-amber-500 border border-amber-500/20'}`}>
                        {deployedResult.ssl.success ? 'Secured (HTTPS)' : 'Warning / HTTP Fallback'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                  {onViewLogs && (
                    <button
                      type="button"
                      onClick={() => onViewLogs({ ...deployedResult, status: effectiveStatus })}
                      className="px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      <span>Logs</span>
                    </button>
                  )}
                  {isReady ? (
                    <a
                      href={deployedResult.url || `http://${deployedResult.domain}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-xs font-semibold text-white flex items-center justify-center gap-1.5 shadow-xs transition-all"
                    >
                      <span>Open Application</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="flex-1 py-2.5 rounded-xl bg-zinc-200 dark:bg-zinc-800 text-xs font-semibold text-zinc-500 dark:text-zinc-400 flex items-center justify-center gap-1.5 cursor-not-allowed"
                    >
                      {isBooting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{isBooting ? 'Initializing...' : 'Open Application'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })() : isDeploying ? (
            /* DEPLOYING ANIMATED SPINNER VIEW */
            <div className="space-y-6 py-6 text-center animate-in fade-in duration-200">
              <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mx-auto text-emerald-500 relative">
                <Loader2 className="w-8 h-8 animate-spin" />
                <Sparkles className="w-3.5 h-3.5 text-emerald-400 absolute top-2 right-2 animate-pulse" />
              </div>

              <div className="space-y-2">
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Orchestrating {app.name} Deployment
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                  Target: {domain}
                </p>
              </div>

              {/* Step Progression Indicators */}
              <div className="space-y-2.5 max-w-sm mx-auto text-left">
                {DEPLOYMENT_STEPS.map((stepText, idx) => {
                  const isDone = currentStepIndex > idx;
                  const isCurrent = currentStepIndex === idx;

                  return (
                    <div
                      key={idx}
                      className={`flex items-center gap-3 p-2.5 rounded-xl border text-xs transition-all ${
                        isDone
                          ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                          : isCurrent
                          ? 'bg-zinc-100 dark:bg-zinc-800/80 border-emerald-500/40 text-zinc-900 dark:text-zinc-100 font-semibold shadow-2xs'
                          : 'border-transparent text-zinc-400 dark:text-zinc-600 opacity-60'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : isCurrent ? (
                        <Loader2 className="w-4 h-4 text-emerald-500 animate-spin shrink-0" />
                      ) : (
                        <div className="w-4 h-4 rounded-full border border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-[10px] shrink-0">
                          {idx + 1}
                        </div>
                      )}
                      <span className="truncate">{stepText}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* CONFIGURATION FORM VIEW */
            <form onSubmit={handleDeploy} className="space-y-4">
              {error && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/40 flex items-start gap-2.5 text-xs text-rose-600 dark:text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Target Domain Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Target Domain</span>
                  <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    placeholder="e.g. blog.mydomain.com or app.internal"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                  />
                </div>
                <p className="text-[11px] text-zinc-400">
                  Point this domain's DNS A-record to your VPS IP before proceeding.
                </p>
              </div>

              {/* Admin Email Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-sky-500" />
                  <span>Administrator Email</span>
                </label>
                <input
                  type="email"
                  placeholder="admin@mydomain.com"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                />
              </div>

              {/* Admin Password Input with Generator */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-amber-500" />
                    <span>Administrator Password</span>
                  </label>
                  <button
                    type="button"
                    onClick={generateRandomPassword}
                    className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> Generate Secure
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Leave blank to generate random password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 pr-14 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono uppercase text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              {/* Enable Auto-SSL (Let's Encrypt) Toggle */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center gap-2.5">
                  <div className={`p-1.5 rounded-lg border transition-colors ${enableSSL ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-zinc-100 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-400'}`}>
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <span>Enable Auto-SSL</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-500 border border-sky-500/20">
                        Let's Encrypt
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      Automatically issue certificate and activate HTTPS on deployment
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enableSSL}
                  onClick={() => setEnableSSL(!enableSSL)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    enableSSL ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                      enableSSL ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Informational Callout */}
              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 text-zinc-800 dark:text-zinc-200 font-semibold">
                  <Server className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Zero-Config Automation</span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  {app.requiredDb === 'mysql'
                    ? 'NexusControl will automatically create an isolated MySQL database, generate secure user privileges, mount persistent storage volumes, and configure Nginx reverse proxy.'
                    : 'NexusControl will automatically allocate an unused host port, mount persistent storage volumes, and wire an Nginx reverse proxy.'}
                </p>
              </div>

              {/* Submit Buttons */}
              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-xs font-semibold text-white shadow-xs shadow-emerald-500/20 transition-all cursor-pointer"
                >
                  <span>Deploy Application</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
