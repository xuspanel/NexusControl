const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SECRET_PREFIX = 'enc:v1:';

/**
 * Resolve or generate the 32-byte AES-256-GCM key derived from BACKUP_ENCRYPTION_KEY
 */
function getOrCreateEncryptionKey() {
  if (process.env.BACKUP_ENCRYPTION_KEY) {
    return crypto.createHash('sha256').update(process.env.BACKUP_ENCRYPTION_KEY).digest();
  }

  const envPaths = [
    path.join(__dirname, '../.env'),
    path.join(__dirname, '.env')
  ];

  for (const envPath of envPaths) {
    if (fs.existsSync(envPath)) {
      try {
        const content = fs.readFileSync(envPath, 'utf8');
        const match = content.match(/^BACKUP_ENCRYPTION_KEY=(.+)$/m);
        if (match && match[1].trim()) {
          const key = match[1].trim();
          process.env.BACKUP_ENCRYPTION_KEY = key;
          return crypto.createHash('sha256').update(key).digest();
        }
      } catch {}
    }
  }

  const generated = crypto.randomBytes(32).toString('hex');
  process.env.BACKUP_ENCRYPTION_KEY = generated;

  try {
    const rootEnvPath = path.join(__dirname, '../.env');
    if (fs.existsSync(rootEnvPath)) {
      fs.appendFileSync(rootEnvPath, `\nBACKUP_ENCRYPTION_KEY=${generated}\n`);
    }
  } catch (err) {
    console.warn('[BackupCrypto] Could not persist BACKUP_ENCRYPTION_KEY to .env:', err.message);
  }

  return crypto.createHash('sha256').update(generated).digest();
}

/**
 * Encrypt a secret string at rest using AES-256-GCM -> enc:v1:<ivHex>:<tagHex>:<cipherHex>
 */
function encryptSecret(plaintext) {
  if (plaintext === null || plaintext === undefined) return '';
  const str = String(plaintext);
  if (!str) return '';
  if (str.startsWith(SECRET_PREFIX)) return str; // Already encrypted

  const key = getOrCreateEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${SECRET_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypt a stored secret. Transparently passes through legacy plaintext rows.
 */
function decryptSecret(ciphertext) {
  if (ciphertext === null || ciphertext === undefined) return '';
  const str = String(ciphertext);
  if (!str) return '';
  if (!str.startsWith(SECRET_PREFIX)) {
    return str; // Transparent migration for legacy plaintext rows
  }

  const parts = str.slice(SECRET_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret format.');
  }

  const [ivHex, tagHex, dataHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const encrypted = Buffer.from(dataHex, 'hex');

  const key = getOrCreateEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(SECRET_PREFIX);
}

/**
 * Mask a secret (decrypting first if encrypted) for safe UI display
 */
function maskSecret(storedValue) {
  if (!storedValue) return '';
  let plain = '';
  try {
    plain = decryptSecret(storedValue);
  } catch {
    return '••••••••';
  }
  if (!plain) return '';
  return plain.length > 4 ? `••••••••${plain.slice(-4)}` : '••••••••';
}

module.exports = {
  SECRET_PREFIX,
  getOrCreateEncryptionKey,
  encryptSecret,
  decryptSecret,
  isEncryptedSecret,
  maskSecret
};
