import React, { useState, useEffect } from 'react';
import {
  BookOpen,
  X,
  Archive,
  Cloud,
  HardDrive,
  RotateCcw,
  ShieldAlert,
  Lock,
  Clock,
  Database,
  Copy,
  Check,
  ArrowRight,
  UploadCloud,
  DownloadCloud,
  CheckCircle2,
  AlertTriangle,
  Server,
  FolderOpen,
  KeyRound,
  Layers
} from 'lucide-react';

const GUIDE_TABS = [
  {
    id: 'quickstart',
    label: 'Snapshots & Schedules',
    shortLabel: 'Quick Start',
    description: 'Local archives, DB hot-dumps, cron & encryption',
    icon: Archive
  },
  {
    id: 's3',
    label: 'S3 Object Storage',
    shortLabel: 'S3 / R2',
    description: 'R2, Contabo, AWS S3, MinIO & Backblaze B2',
    icon: Cloud
  },
  {
    id: 'gdrive',
    label: 'Google Drive OAuth2',
    shortLabel: 'Google Drive',
    description: 'GCP console, OAuth Playground & Folder ID',
    icon: HardDrive
  },
  {
    id: 'recovery',
    label: 'Restore & Recovery',
    shortLabel: 'Restore & DR',
    description: '3-2-1 strategy, Remote S3 pull & sync badges',
    icon: RotateCcw
  }
];

const CRON_EXAMPLES = [
  { label: 'Daily at 3:00 AM UTC', expression: '0 3 * * *', note: 'Recommended for production VPS' },
  { label: 'Every 6 Hours', expression: '0 */6 * * *', note: 'High-frequency database & web updates' },
  { label: 'Weekly on Sunday (4:00 AM)', expression: '0 4 * * 0', note: 'Archival / low-churn static hosts' }
];

const S3_PROVIDERS = {
  r2: {
    id: 'r2',
    name: 'Cloudflare R2',
    tagline: 'Zero egress fees • Ideal for high-bandwidth restores',
    endpointFormat: 'https://<ACCOUNT_ID>.r2.cloudflarestorage.com',
    region: 'auto',
    forcePathStyle: false,
    forcePathReason: 'Cloudflare R2 supports standard virtual-hosted-style routing (Path-Style OFF).',
    steps: [
      'Open the Cloudflare Dashboard and navigate to R2 Object Storage → Overview.',
      'Click Create bucket, enter a unique bucket name (e.g. nexus-vps-backups), and confirm.',
      'In the R2 Overview page, copy your Account ID from the right sidebar to construct the Endpoint URL.',
      'Click Manage R2 API Tokens → Create API Token, grant Object Read & Write permissions scoped to your backup bucket, and click Create.',
      'Copy the generated Access Key ID and Secret Access Key into NexusControl Cloud Sync.'
    ]
  },
  contabo: {
    id: 'contabo',
    name: 'Contabo Object Storage',
    tagline: 'High-capacity S3 storage • Requires Path-Style ON',
    endpointFormat: 'https://eu2.contabostorage.com',
    region: 'eu2 (or usc1 / sin1)',
    forcePathStyle: true,
    forcePathReason: 'Contabo Object Storage uses path-style bucket URLs (<endpoint>/<bucket>/...) — keep Force Path Style ON.',
    steps: [
      'Log in to the Contabo Customer Control Panel and open Object Storage.',
      'Create a new bucket (e.g. vps-backups) inside your region (EU Central: eu2, US Central: usc1, Singapore: sin1).',
      'Open Account → Security & Access → S3 Object Storage Credentials to view or regenerate your Access Key and Secret Key.',
      'Copy the S3 Endpoint URL for your region (e.g. https://eu2.contabostorage.com or https://usc1.contabostorage.com).',
      'In NexusControl Cloud Sync, select Custom S3-Compatible Endpoint, ensure Force Path Style is ON, and click Test S3 Connection.'
    ]
  },
  aws: {
    id: 'aws',
    name: 'AWS S3',
    tagline: 'Enterprise standard with Lifecycle & Glacier rules',
    endpointFormat: '(Leave blank — auto-resolved by region)',
    region: 'us-east-1 (match your bucket region)',
    forcePathStyle: false,
    forcePathReason: 'AWS S3 natively routes buckets via virtual-hosted subdomains (<bucket>.s3.<region>.amazonaws.com).',
    steps: [
      'Open the AWS S3 Console and click Create bucket. Keep "Block all public access" enabled.',
      'Note the exact AWS Region code (e.g. us-east-1, eu-central-1, ap-southeast-1).',
      'Open IAM → Users → Create user (e.g. nexuscontrol-backup) without console access.',
      'Attach an inline policy granting s3:PutObject, s3:GetObject, s3:DeleteObject, and s3:ListBucket on your backup bucket ARN.',
      'Under the user\'s Security credentials tab, click Create access key → Third-party service, and copy the Access Key ID and Secret Access Key.'
    ]
  },
  minio: {
    id: 'minio',
    name: 'MinIO / Self-Hosted',
    tagline: 'Private S3 on your own NAS, Ceph, or backup server',
    endpointFormat: 'http://192.168.1.50:9000 (or https://s3.yourdomain.com)',
    region: 'us-east-1',
    forcePathStyle: true,
    forcePathReason: 'Self-hosted MinIO, Ceph RGW, and raw IP endpoints require Force Path Style ON unless wildcard DNS is configured.',
    steps: [
      'Open your MinIO Console (typically port 9001) and create a private bucket under Administrator → Buckets.',
      'Go to Identity → Access Keys (or Service Accounts) and click Create access key.',
      'Restrict the key\'s policy to readwrite access for your backup bucket only.',
      'Use your MinIO S3 API URL (typically port 9000, not the 9001 web console port) as the Endpoint URL.',
      'In NexusControl Cloud Sync, choose MinIO (Self-Hosted) — Force Path Style is automatically enabled.'
    ]
  },
  b2: {
    id: 'b2',
    name: 'Backblaze B2 / Custom',
    tagline: 'Low-cost S3-compatible archive storage',
    endpointFormat: 'https://s3.us-west-004.backblazeb2.com',
    region: 'us-west-004 (match endpoint region)',
    forcePathStyle: false,
    forcePathReason: 'Backblaze B2 supports virtual-hosted style (OFF). For Ceph or custom IP endpoints, toggle Force Path Style ON.',
    steps: [
      'Log in to Backblaze B2 and click Buckets → Create a Bucket (set Files in Bucket to Private).',
      'Copy the bucket\'s S3 Endpoint shown on the bucket card (e.g. s3.us-west-004.backblazeb2.com) and prepend https://.',
      'Navigate to Account → App Keys → Add a New Application Key.',
      'Scope the key to your backup bucket with Read and Write access and click Create New Key.',
      'Use keyID as the Access Key ID and applicationKey as the Secret Access Key in NexusControl Cloud Sync.'
    ]
  }
};

function CopyButton({ value, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = value;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure silently
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors shrink-0 ${
        copied
          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
          : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
      }`}
      title={`Copy ${value}`}
    >
      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

export default function BackupSetupGuideModal({
  isOpen,
  onClose,
  initialTab = 'quickstart',
  onOpenCloudConfig
}) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedS3Provider, setSelectedS3Provider] = useState('r2');

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab || 'quickstart');
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const provider = S3_PROVIDERS[selectedS3Provider] || S3_PROVIDERS.r2;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-[#18181b] border border-zinc-200 dark:border-zinc-800 w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden transition-colors">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 bg-zinc-50/70 dark:bg-zinc-900/50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-100 truncate">
                Backup & Cloud Replication Setup Guide
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                Production walkthrough for encrypted snapshots, S3 object storage, Google Drive & disaster recovery
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors shrink-0"
            title="Close Guide (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile Horizontal Pill Tabs */}
        <div className="md:hidden flex items-center gap-1.5 overflow-x-auto px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 shrink-0">
          {GUIDE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                  isActive
                    ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:border-zinc-100'
                    : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Main Body: Desktop Left Sidebar + Scrollable Content */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Desktop Sidebar */}
          <aside className="hidden md:flex flex-col w-64 shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/30 p-3 space-y-1.5 overflow-y-auto">
            {GUIDE_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full text-left p-3 rounded-xl border transition-all flex items-start gap-2.5 ${
                    isActive
                      ? 'bg-white dark:bg-zinc-800/90 border-zinc-300 dark:border-zinc-700 shadow-xs'
                      : 'border-transparent hover:bg-zinc-100 dark:hover:bg-zinc-800/50'
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      isActive
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25'
                        : 'bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-mono text-zinc-400">0{idx + 1}</span>
                      <span
                        className={`text-xs font-bold truncate ${
                          isActive ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        {tab.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                      {tab.description}
                    </p>
                  </div>
                </button>
              );
            })}

            {/* Sidebar Security Footnote */}
            <div className="mt-auto pt-3">
              <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-[11px] text-zinc-600 dark:text-zinc-400 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Zero-Dep Native Engine</span>
                </div>
                <p className="leading-relaxed">
                  All archives stream through native Node.js 22 <code className="font-mono">AES-256-GCM</code> and <code className="font-mono">zstd</code>. Cloud secrets are encrypted at rest.
                </p>
              </div>
            </div>
          </aside>

          {/* Right Scrollable Content Pane */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
            {/* ============================================================== */}
            {/* TAB 1: SNAPSHOTS, SCHEDULES & ENCRYPTION                       */}
            {/* ============================================================== */}
            {activeTab === 'quickstart' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    Snapshots, Schedules & Encryption Quick Start
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    NexusControl packages your critical server configs, web roots, and live database dumps into single tamper-evident encrypted archives.
                  </p>
                </div>

                {/* Critical Enterprise Callout (Amber Warning Card) */}
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                        Critical: Back Up Your Encryption Key Off-Server
                      </h4>
                      <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                        Every archive (<code className="font-mono font-semibold">.tar.zst.enc</code>) is encrypted with{' '}
                        <strong>AES-256-GCM</strong> using <code className="font-mono font-semibold">BACKUP_ENCRYPTION_KEY</code> in{' '}
                        <code className="font-mono font-semibold">/opt/NexusControl/.env</code>. If this server is lost,{' '}
                        <strong>you cannot decrypt your S3 or Google Drive archives without this key</strong>. Store a copy securely in a password manager (e.g., 1Password, Bitwarden, or Vault) right now.
                      </p>
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/80 dark:bg-zinc-950/70 border border-amber-500/25">
                        <code className="text-[11px] font-mono text-zinc-800 dark:text-zinc-200 truncate">
                          grep BACKUP_ENCRYPTION_KEY /opt/NexusControl/.env
                        </code>
                        <CopyButton value="grep BACKUP_ENCRYPTION_KEY /opt/NexusControl/.env" />
                      </div>
                    </div>
                  </div>
                </div>

                {/* What Gets Backed Up */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      <FolderOpen className="w-4 h-4 text-emerald-500" />
                      <span>Filesystem Paths Included</span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Pick quick-select presets or enter any absolute path on your server. Recommended production set:
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {['/var/www', '/etc/nginx', '/etc/letsencrypt', '/etc/systemd/system'].map((p) => (
                        <span
                          key={p}
                          className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      <Database className="w-4 h-4 text-blue-500" />
                      <span>Automatic DB Hot-Dumps</span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Active <strong>MySQL / MariaDB</strong> and <strong>PostgreSQL</strong> engines are automatically detected and hot-dumped (<code className="font-mono">--single-transaction</code> / <code className="font-mono">pg_dumpall</code>) into an isolated <code className="font-mono">0700</code> temp directory and bundled inside each snapshot before cleanup.
                    </p>
                  </div>
                </div>

                {/* Scheduled Jobs & Retention */}
                <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    <Clock className="w-4 h-4 text-purple-500" />
                    <span>Scheduled Jobs & Automatic Retention</span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Under the <strong>Scheduled Jobs</strong> tab, set a cron schedule and a <strong>Retention Limit</strong> (1–30 snapshots). After each scheduled run finishes uploading to S3, NexusControl automatically prunes the oldest local archives <em>and</em> their corresponding remote S3 objects beyond your limit.
                  </p>
                  <div className="space-y-2">
                    {CRON_EXAMPLES.map((item) => (
                      <div
                        key={item.expression}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <code className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-mono text-xs font-bold">
                            {item.expression}
                          </code>
                          <div className="min-w-0">
                            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 block">
                              {item.label}
                            </span>
                            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {item.note}
                            </span>
                          </div>
                        </div>
                        <CopyButton value={item.expression} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================== */}
            {/* TAB 2: S3-COMPATIBLE OBJECT STORAGE SETUP                      */}
            {/* ============================================================== */}
            {activeTab === 's3' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    S3-Compatible Object Storage Setup
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    Select your provider below for exact endpoint formats, region values, Path-Style settings, and bucket setup steps.
                  </p>
                </div>

                {/* Provider Quick-Selector */}
                <div className="flex flex-wrap gap-1.5">
                  {Object.values(S3_PROVIDERS).map((p) => {
                    const active = selectedS3Provider === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedS3Provider(p.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>

                {/* Provider Settings Card */}
                <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                    <div>
                      <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                        {provider.name}
                      </h4>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{provider.tagline}</p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border ${
                        provider.forcePathStyle
                          ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25'
                          : 'bg-zinc-200/70 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700'
                      }`}
                    >
                      Force Path Style: {provider.forcePathStyle ? 'ON' : 'OFF'}
                    </span>
                  </div>

                  {/* Key-Value Reference Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800 space-y-1">
                      <span className="text-[10px] font-mono uppercase text-zinc-400 block">
                        Endpoint URL Format
                      </span>
                      <div className="flex items-center justify-between gap-2">
                        <code className="text-[11px] font-mono text-zinc-900 dark:text-zinc-100 break-all">
                          {provider.endpointFormat}
                        </code>
                        {!provider.endpointFormat.startsWith('(') && (
                          <CopyButton value={provider.endpointFormat} />
                        )}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800 space-y-1">
                      <span className="text-[10px] font-mono uppercase text-zinc-400 block">
                        Region Value
                      </span>
                      <code className="text-[11px] font-mono font-semibold text-zinc-900 dark:text-zinc-100 block">
                        {provider.region}
                      </code>
                    </div>
                  </div>

                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400 bg-blue-500/5 border border-blue-500/15 rounded-xl px-3 py-2">
                    <strong className="text-blue-600 dark:text-blue-400">Path-Style Tip:</strong>{' '}
                    {provider.forcePathReason}
                  </p>

                  {/* Numbered Dashboard Steps */}
                  <div className="space-y-2">
                    <h5 className="text-xs font-bold text-zinc-800 dark:text-zinc-200">
                      Step-by-Step Setup in {provider.name}
                    </h5>
                    <ol className="space-y-2">
                      {provider.steps.map((step, index) => (
                        <li key={index} className="flex items-start gap-2.5 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                          <span className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/25 font-mono text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                            {index + 1}
                          </span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>

                {/* Key Prefix Multi-Server Recommendation */}
                <div className="p-4 rounded-2xl bg-emerald-500/5 border border-emerald-500/20 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                    <Server className="w-4 h-4" />
                    <span>Recommended Multi-Server Key Prefix</span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    Sharing one bucket across multiple VPS nodes? Set a unique <strong>Key Prefix</strong> per server (for example{' '}
                    <code className="font-mono font-semibold">backups/&lt;server-hostname&gt;/</code>) so each server&apos;s Remote S3 browser and retention pruning stay cleanly isolated.
                  </p>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950/70 border border-emerald-500/20">
                    <code className="text-[11px] font-mono text-zinc-800 dark:text-zinc-200">
                      backups/prod-vps-01/
                    </code>
                    <CopyButton value="backups/prod-vps-01/" label="Copy Example" />
                  </div>
                </div>

                {/* One-Click Jump to S3 Config */}
                {onOpenCloudConfig && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenCloudConfig('s3')}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors"
                    >
                      <Cloud className="w-4 h-4" />
                      <span>Open S3 Config</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ============================================================== */}
            {/* TAB 3: GOOGLE DRIVE OAUTH2 SETUP                               */}
            {/* ============================================================== */}
            {activeTab === 'gdrive' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    Google Drive OAuth2 Setup
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    Follow these 5 steps to generate an OAuth2 Client ID, Client Secret, and Refresh Token for zero-memory resumable uploads to Google Drive.
                  </p>
                </div>

                <div className="space-y-3">
                  {/* Step 1 */}
                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <div className="space-y-1 min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        Create a GCP Project & Enable Google Drive API
                      </h4>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        Open <strong>Google Cloud Console</strong> (<code className="font-mono">console.cloud.google.com</code>), create a new project (e.g. <em>NexusControl Backups</em>), then go to <strong>APIs & Services → Library</strong>, search for <strong>Google Drive API</strong>, and click <strong>Enable</strong>.
                      </p>
                    </div>
                  </div>

                  {/* Step 2 */}
                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <div className="space-y-1 min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        Configure OAuth Consent Screen
                      </h4>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        Go to <strong>Google Auth Platform / OAuth Consent Screen</strong>, choose <strong>External</strong> (or Internal for Google Workspace), enter an app name and email, and add your Google account under <strong>Test Users</strong>. For permanent non-expiring refresh tokens in production, switch Publishing Status to <strong>In Production</strong> (unverified personal use still works for your own account).
                      </p>
                    </div>
                  </div>

                  {/* Step 3 */}
                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                      3
                    </span>
                    <div className="space-y-2 min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        Create OAuth 2.0 Client ID (Web Application)
                      </h4>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        Under <strong>APIs & Services → Credentials → Create Credentials → OAuth client ID</strong>, select <strong>Web application</strong>, add the Authorized Redirect URI below, and copy your <strong>Client ID</strong> and <strong>Client Secret</strong>:
                      </p>
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                        <code className="text-[11px] font-mono text-zinc-800 dark:text-zinc-200 truncate">
                          https://developers.google.com/oauthplayground
                        </code>
                        <CopyButton value="https://developers.google.com/oauthplayground" />
                      </div>
                    </div>
                  </div>

                  {/* Step 4 */}
                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                      4
                    </span>
                    <div className="space-y-2 min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        Generate Refresh Token in OAuth 2.0 Playground
                      </h4>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        Open <strong>OAuth 2.0 Playground</strong>, click the top-right gear icon (⚙️), check{' '}
                        <strong>&ldquo;Use your own OAuth credentials&rdquo;</strong>, and paste your Client ID & Client Secret. In Step 1 on the left, enter this least-privilege scope, click <strong>Authorize APIs</strong>, then click <strong>Exchange authorization code for tokens</strong> and copy the <strong>Refresh Token</strong>:
                      </p>
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                        <code className="text-[11px] font-mono text-zinc-800 dark:text-zinc-200 truncate">
                          https://www.googleapis.com/auth/drive.file
                        </code>
                        <CopyButton value="https://www.googleapis.com/auth/drive.file" />
                      </div>
                    </div>
                  </div>

                  {/* Step 5 */}
                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                      5
                    </span>
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        Find Your Target Folder ID (Optional)
                      </h4>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        Create a dedicated folder in Google Drive, open it, and copy the ID from the browser address bar (leave blank to upload to your Drive root):
                      </p>
                      <div className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800 text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
                        https://drive.google.com/drive/folders/
                        <span className="font-bold text-amber-600 dark:text-amber-400">&lt;FOLDER_ID&gt;</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* One-Click Jump to Google Drive Config */}
                {onOpenCloudConfig && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      Client Secret & Refresh Token are encrypted at rest with AES-256-GCM.
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenCloudConfig('gdrive')}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shadow-sm transition-colors shrink-0"
                    >
                      <HardDrive className="w-4 h-4" />
                      <span>Open Google Drive Config</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ============================================================== */}
            {/* TAB 4: TWO-WAY RESTORE & DISASTER RECOVERY                     */}
            {/* ============================================================== */}
            {activeTab === 'recovery' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    Two-Way Restore & Disaster Recovery
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    Recover cleanly from accidental edits, failed upgrades, or complete server loss using local snapshots and Remote S3 pulls.
                  </p>
                </div>

                {/* 3-2-1 Backup Strategy */}
                <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    <Layers className="w-4 h-4 text-emerald-500" />
                    <span>The 3-2-1 Enterprise Backup Strategy</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="p-3 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                      <span className="text-lg font-mono font-bold text-emerald-600 dark:text-emerald-400">3</span>
                      <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 block">Total Copies</span>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        Live server data + local vault snapshot + cloud archive.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                      <span className="text-lg font-mono font-bold text-blue-600 dark:text-blue-400">2</span>
                      <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 block">Storage Media</span>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        Local NVMe/SSD (<code className="font-mono">/opt/nexus_backups</code>) + Object Storage / Drive.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                      <span className="text-lg font-mono font-bold text-purple-600 dark:text-purple-400">1</span>
                      <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 block">Off-Site Copy</span>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        Isolated S3 bucket or Google Drive in a separate region/provider.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Local Restore vs Remote S3 Pull */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      <RotateCcw className="w-4 h-4 text-amber-500" />
                      <span>1. Restoring a Local Archive</span>
                    </div>
                    <ol className="space-y-1.5 text-xs text-zinc-600 dark:text-zinc-400 list-decimal list-inside leading-relaxed">
                      <li>Open the <strong>Available Archives</strong> tab and click the amber <strong>Restore</strong> button on your snapshot.</li>
                      <li>Keep destination as <code className="font-mono">/</code> to restore in-place, or enter a safe sandbox path (e.g. <code className="font-mono">/tmp/restore-inspect</code>) to inspect files first.</li>
                      <li>Type <code className="font-mono font-bold text-rose-500">RESTORE</code> to confirm. NexusControl verifies the AES-256-GCM auth tag in an isolated staging dir before copying files.</li>
                    </ol>
                  </div>

                  <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      <DownloadCloud className="w-4 h-4 text-blue-500" />
                      <span>2. Pulling a Missing Archive from Remote S3</span>
                    </div>
                    <ol className="space-y-1.5 text-xs text-zinc-600 dark:text-zinc-400 list-decimal list-inside leading-relaxed">
                      <li>Switch to the <strong>Remote S3</strong> sub-tab to browse archives stored in your configured bucket & prefix.</li>
                      <li>Click <strong>Pull to Local</strong> on any archive marked <em>Remote Only</em>. It streams atomically into your local vault and registers in Available Archives.</li>
                      <li>Switch back to <strong>Available Archives</strong> and run <strong>Restore</strong>. For bare-metal recovery on a fresh VPS, restore your saved <code className="font-mono">BACKUP_ENCRYPTION_KEY</code> into <code className="font-mono">.env</code> first.</li>
                    </ol>
                  </div>
                </div>

                {/* Sync Status Badges Legend */}
                <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    <UploadCloud className="w-4 h-4 text-emerald-500" />
                    <span>Understanding S3 Sync Badges & Manual Retry</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0 mt-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        Synced
                      </span>
                      <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                        Verified uploaded to S3. Hover the pill to inspect the exact remote object key and sync timestamp.
                      </span>
                    </div>

                    <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 shrink-0 mt-0.5">
                        <UploadCloud className="w-3 h-3" />
                        Uploading
                      </span>
                      <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                        Active zero-memory stream in flight to your S3 endpoint.
                      </span>
                    </div>

                    <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 shrink-0 mt-0.5">
                        <AlertTriangle className="w-3 h-3" />
                        Failed
                      </span>
                      <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                        Upload rejected or timed out. Hover the pill for the exact error, then click the emerald <strong>Upload / Retry S3</strong> icon.
                      </span>
                    </div>

                    <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800 shrink-0 mt-0.5">
                        Local
                      </span>
                      <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                        Stored on this server only. When S3 is configured, click the <strong>Upload to S3</strong> button to push it on demand.
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
            Press <kbd className="px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">Esc</kbd> to close
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
