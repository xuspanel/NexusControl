import React, { useState, useEffect, useCallback } from 'react';
import {
  KeyRound,
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Fingerprint,
  Server,
  Clock,
  Lock,
  Info,
  Unplug,
  Sparkles
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import ConfirmModal from '../ConfirmModal';

const TIER_META = {
  trial: {
    label: '14-Day Free Trial',
    badgeClass: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/25'
  },
  pro: {
    label: 'Pro · 1 Server',
    badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
  },
  agency: {
    label: 'Agency · Up to 5 Servers',
    badgeClass: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/25'
  },
  enterprise: {
    label: 'Enterprise · Unlimited',
    badgeClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
  },
  unlicensed: {
    label: 'Unlicensed',
    badgeClass: 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/25'
  }
};

const FEATURE_LABELS = {
  s3_sync: 'S3 Two-Way Backup Sync',
  gdrive_sync: 'Google Drive Replication',
  rbac: 'Multi-User RBAC & FGAC',
  audit_ledger: 'Cryptographic Audit Ledger',
  whitelabel: 'White-Label Branding'
};

function formatDate(iso) {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

export default function LicenseView({ token, onShowToast, onLicenseChanged }) {
  const { isSuperAdmin } = useAuth();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Activation form
  const [licenseInput, setLicenseInput] = useState('');
  const [activating, setActivating] = useState(false);
  const [formFeedback, setFormFeedback] = useState(null);

  // Copy state & deactivation confirm
  const [copiedHash, setCopiedHash] = useState(false);
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [deactivating, setDeactivating] = useState(false);

  const fetchStatus = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await fetch('/api/license/status', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to fetch license status');
      setStatus(data);
      onLicenseChanged?.(data);
    } catch (err) {
      onShowToast?.(err.message || 'Unable to load license status', 'error');
    } finally {
      setLoading(false);
    }
  }, [token, onShowToast, onLicenseChanged]);

  useEffect(() => {
    fetchStatus(true);
  }, [fetchStatus]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setFormFeedback(null);
    try {
      const endpoint = isSuperAdmin ? '/api/license/refresh' : '/api/license/status';
      const method = isSuperAdmin ? 'POST' : 'GET';
      const res = await fetch(endpoint, {
        method,
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to refresh license status');
      setStatus(data);
      onLicenseChanged?.(data);
      onShowToast?.('License status verified and refreshed.', 'success');
    } catch (err) {
      onShowToast?.(err.message || 'Refresh failed', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCopyFingerprint = async () => {
    if (!status?.machineHash) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(status.machineHash);
      } else {
        const ta = document.createElement('textarea');
        ta.value = status.machineHash;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedHash(true);
      onShowToast?.('Machine fingerprint copied to clipboard.', 'success');
      setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      onShowToast?.('Failed to copy machine fingerprint.', 'error');
    }
  };

  const handleActivate = async (e) => {
    e.preventDefault();
    const cleaned = licenseInput.trim();
    if (!cleaned) {
      setFormFeedback({ type: 'error', message: 'Please paste an activation key or signed NX1.* license token.' });
      return;
    }

    setActivating(true);
    setFormFeedback(null);
    try {
      const res = await fetch('/api/license/activate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ licenseKey: cleaned })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'License activation failed');

      setStatus(data);
      onLicenseChanged?.(data);
      setLicenseInput('');
      setFormFeedback({
        type: 'success',
        message: `License '${data.licenseId}' activated (${TIER_META[data.tier]?.label || data.tier}).`
      });
      onShowToast?.('NexusControl license activated successfully!', 'success');
    } catch (err) {
      setFormFeedback({ type: 'error', message: err.message });
      onShowToast?.(err.message, 'error');
    } finally {
      setActivating(false);
    }
  };

  const handleDeactivate = async () => {
    setDeactivating(true);
    try {
      const res = await fetch('/api/license', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to deactivate license');

      setStatus(data);
      onLicenseChanged?.(data);
      setShowDeactivateModal(false);
      setFormFeedback({
        type: 'info',
        message: 'License seat released from this server. You may now activate it on a new VPS.'
      });
      onShowToast?.('License deactivated on this host.', 'info');
    } catch (err) {
      onShowToast?.(err.message, 'error');
    } finally {
      setDeactivating(false);
    }
  };

  const tierInfo = TIER_META[status?.tier] || TIER_META.unlicensed;
  const isActiveState = status?.state === 'licensed_active' || status?.state === 'trial_active';
  const isGraceState = status?.state === 'grace_period';
  const isExpiredState = status?.state === 'expired';
  const isLicensed = Boolean(status?.licenseId);

  if (loading && !status) {
    return (
      <div className="nx-card p-12 flex flex-col items-center justify-center gap-3 text-xs font-mono text-zinc-500">
        <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
        <span>Verifying cryptographic license state...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Status Header Card */}
      <div className="nx-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-zinc-100 tracking-tight">
                  License & Billing
                </h2>
                <span className={`px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border ${tierInfo.badgeClass}`}>
                  {tierInfo.label}
                </span>
                {isActiveState && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                    <CheckCircle2 className="w-3 h-3" />
                    Active
                  </span>
                )}
                {isGraceState && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                    <AlertTriangle className="w-3 h-3" />
                    Grace Period
                  </span>
                )}
                {isExpiredState && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/25">
                    <XCircle className="w-3 h-3" />
                    Expired
                  </span>
                )}
                {status?.airGapped && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700">
                    <Lock className="w-3 h-3" />
                    Air-Gapped
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Offline-first Ed25519 cryptographic licensing — zero third-party SDKs, zero service disruption.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 transition-colors disabled:opacity-50 self-start sm:self-center cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-emerald-500' : ''}`} />
            <span>{refreshing ? 'Verifying...' : 'Refresh Status'}</span>
          </button>
        </div>

        {/* Clock Tamper Warning */}
        {status?.clockTamper && (
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong className="block">System Clock Rollback Detected</strong>
              <span>
                The server clock appears to have jumped backward by more than 24 hours since the last verification. Sync host NTP time and click <strong>Refresh Status</strong> to re-verify.
              </span>
            </div>
          </div>
        )}

        {/* License Key Metrics Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>{isGraceState ? 'Grace Window Remaining' : 'Time Remaining'}</span>
              <Clock className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100">
                {status?.daysRemaining ?? 0}
              </span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {(status?.daysRemaining ?? 0) === 1 ? 'day' : 'days'}
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>Expiration Date</span>
              <ShieldCheck className="w-3.5 h-3.5 text-sky-500" />
            </div>
            <div className="mt-1.5 text-xs font-mono font-semibold text-zinc-900 dark:text-zinc-100">
              {formatDate(status?.expiresAt)}
            </div>
            <div className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 mt-0.5 truncate">
              {status?.licenseId ? `ID: ${status.licenseId}` : '14-day evaluation period'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>Seat Allocation</span>
              <Server className="w-3.5 h-3.5 text-purple-500" />
            </div>
            <div className="mt-1.5 text-sm font-bold font-mono text-zinc-900 dark:text-zinc-100">
              {status?.maxNodes === -1
                ? 'Unlimited Servers'
                : status?.maxNodes > 1
                ? `Up to ${status.maxNodes} Servers`
                : '1 Server'}
            </div>
            <div className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 mt-0.5">
              Verified: {formatDate(status?.lastVerifiedAt)}
            </div>
          </div>
        </div>

        {/* Included Features Pills */}
        {Array.isArray(status?.features) && status.features.length > 0 && (
          <div className="pt-1 space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 block">
              Unlocked Capabilities
            </span>
            <div className="flex flex-wrap gap-1.5">
              {status.features.map((feat) => (
                <span
                  key={feat}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-zinc-100 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800"
                >
                  <Sparkles className="w-3 h-3 text-emerald-500" />
                  <span>{FEATURE_LABELS[feat] || feat}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. Machine Fingerprint Card */}
      <div className="nx-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-sky-500" />
            <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Server Machine Fingerprint
            </h3>
          </div>
          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-700">
            SHA-256
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-800 dark:text-zinc-200 break-all select-all">
            {status?.machineHash || 'Unavailable'}
          </div>
          <button
            type="button"
            onClick={handleCopyFingerprint}
            disabled={!status?.machineHash}
            className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold border transition-colors shrink-0 cursor-pointer ${
              copiedHash
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200'
            }`}
          >
            {copiedHash ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedHash ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
          Required for air-gapped Enterprise license keys. Derived deterministically from this host&apos;s hardware machine ID.
        </p>
      </div>

      {/* 3. Activate License Form */}
      <div className="nx-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-emerald-500" />
          <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
            {isLicensed ? 'Replace or Upgrade License' : 'Activate License'}
          </h3>
        </div>

        {!isSuperAdmin ? (
          <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
            Only a <strong>SuperAdmin</strong> can activate or deactivate licenses on this server.
          </div>
        ) : (
          <form onSubmit={handleActivate} className="space-y-3.5">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 block">
                Activation Key or Offline Signed Token (<code className="font-mono">NX1.*</code>)
              </label>
              <textarea
                rows={3}
                value={licenseInput}
                onChange={(e) => setLicenseInput(e.target.value)}
                placeholder="Paste your short activation key (e.g. NX-PRO-XXXX-XXXX) or full signed offline token (NX1.eyJ...)..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-1 focus:ring-emerald-500 resize-y"
              />
            </div>

            {formFeedback && (
              <div
                className={`p-3 rounded-xl text-xs flex items-start gap-2 border ${
                  formFeedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : formFeedback.type === 'error'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                    : 'bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300'
                }`}
              >
                {formFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : formFeedback.type === 'error' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{formFeedback.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="submit"
                disabled={activating || !licenseInput.trim()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
              >
                {activating ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                <span>{activating ? 'Verifying Signature...' : 'Activate License'}</span>
              </button>

              {isLicensed && (
                <button
                  type="button"
                  onClick={() => setShowDeactivateModal(true)}
                  disabled={deactivating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>Deactivate / Move Server</span>
                </button>
              )}
            </div>
          </form>
        )}
      </div>

      {/* 4. Zero-Disruption Guarantee Note */}
      <div className="p-4 rounded-2xl bg-sky-500/5 border border-sky-500/20 text-xs text-zinc-600 dark:text-zinc-400 flex items-start gap-3">
        <Info className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">
            Zero-Disruption Operations Guarantee
          </span>
          <p className="leading-relaxed">
            NexusControl never interrupts your production workloads. Even if a license enters grace period or expires, your live Nginx reverse proxies, Docker containers, WireGuard VPN tunnels, Terminal, File Manager, Audit Log viewer, and Backup Restores continue operating normally.
          </p>
        </div>
      </div>

      {/* 5. Confirm Deactivation Modal */}
      <ConfirmModal
        isOpen={showDeactivateModal}
        title="Deactivate Server License"
        message="Deactivating releases this server seat so you can migrate your license to a new VPS. Your live Nginx, Docker, and WireGuard services will continue running."
        confirmText={deactivating ? 'Deactivating...' : 'Deactivate Seat'}
        danger={true}
        onConfirm={handleDeactivate}
        onCancel={() => !deactivating && setShowDeactivateModal(false)}
      />
    </div>
  );
}
