import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-server',
  'build',
  'coverage',
  '.git',
  '.next',
  '.cache',
  'tmp',
]);

const EXCLUDED_FILE_PATTERNS: RegExp[] = [
  /^\.env($|\.)/i, // excludes .env, .env.local, .env.production, etc. (allowlist handles .env.example)
  /\.zip$/i,
  /\.log$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /service[-_]?account.*\.json$/i,
  /credentials.*\.json$/i,
  /^\.DS_Store$/i,
  /^yahya-hub-backup-.*\.json$/i,
];

const ALLOWLISTED_DOTFILES = new Set(['.env.example', '.gitignore']);

const SECRET_CONTENT_PATTERNS: RegExp[] = [
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /GEMINI_API_KEY\s*=\s*["']?(?!MY_GEMINI_API_KEY)[A-Za-z0-9_\-]{20,}/,
];

// Precompute standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function shouldIncludeSourcePath(relativePosixPath: string): boolean {
  const normalized = relativePosixPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return false;

  const segments = normalized.split('/');
  for (let i = 0; i < segments.length - 1; i++) {
    if (EXCLUDED_DIRS.has(segments[i])) {
      return false;
    }
  }

  const fileName = segments[segments.length - 1];
  if (EXCLUDED_DIRS.has(fileName)) return false;
  if (ALLOWLISTED_DOTFILES.has(fileName)) return true;

  for (const rx of EXCLUDED_FILE_PATTERNS) {
    if (rx.test(fileName)) return false;
  }

  return true;
}

export function collectCleanSourceFiles(rootDir: string): Array<{
  relPath: string;
  absPath: string;
  content: Buffer;
}> {
  const results: Array<{ relPath: string; absPath: string; content: Buffer }> = [];

  function walk(currentDir: string) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const absPath = path.join(currentDir, entry.name);
      const relPath = path.relative(rootDir, absPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name)) {
          walk(absPath);
        }
        continue;
      }

      if (!entry.isFile()) continue;
      if (!shouldIncludeSourcePath(relPath)) continue;

      const content = fs.readFileSync(absPath);

      // Text-file secret guard
      if (!/\.(png|jpg|jpeg|webp|ico|woff2?)$/i.test(entry.name)) {
        const text = content.toString('utf8');
        for (const secretPattern of SECRET_CONTENT_PATTERNS) {
          if (secretPattern.test(text)) {
            throw new Error(
              `Blocked source archive: potential secret detected in "${relPath}".`
            );
          }
        }
      }

      results.push({ relPath, absPath, content });
    }
  }

  walk(rootDir);
  return results;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((Math.floor(date.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds a standard DEFLATE-compressed PKZIP archive in memory using Node's
 * built-in zlib without modifying any workspace files or needing external tools.
 */
export function buildZipBuffer(
  entries: Array<{ path: string; data: Buffer; mtime?: Date }>
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path.replace(/\\/g, '/'), 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const checksum = crc32(uncompressed);
    const { dosTime, dosDate } = toDosDateTime(entry.mtime || new Date());

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // compression method: DEFLATE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function createProjectSourceZip(rootDir: string): {
  zipBuffer: Buffer;
  fileCount: number;
  files: string[];
  rawBytes: number;
} {
  const collected = collectCleanSourceFiles(rootDir);
  const rawBytes = collected.reduce((sum, f) => sum + f.content.length, 0);
  const entries = collected.map((f) => ({
    path: `yahya-business-hub/${f.relPath}`,
    data: f.content,
    mtime: fs.statSync(f.absPath).mtime,
  }));
  const zipBuffer = buildZipBuffer(entries);
  return {
    zipBuffer,
    fileCount: collected.length,
    files: collected.map((f) => f.relPath),
    rawBytes,
  };
}

// Cached Google public X.509 certificates for Firebase Auth ID token verification
let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Google Firebase public signing certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = {
    certs,
    expiresAtMs: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

export interface VerifiedFirebaseTokenPayload {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export async function verifyBootstrappedOwnerIdToken(params: {
  idToken: string;
  projectId: string;
  ownerEmail: string;
}): Promise<VerifiedFirebaseTokenPayload> {
  const parts = params.idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase ID token format.');
  }
  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid token signature algorithm.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown Firebase signing key ID.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();

  const signature = Buffer.from(sigSeg.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadSeg);

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== params.projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${params.projectId}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired. Please refresh or sign in again.');
  }
  if (payload.email_verified !== true || !payload.email) {
    throw new Error('Verified Google email is required.');
  }
  if (payload.email.toLowerCase() !== params.ownerEmail.toLowerCase()) {
    throw new Error('Only the Bootstrapped Owner account can download source archives.');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: true,
  };
}
