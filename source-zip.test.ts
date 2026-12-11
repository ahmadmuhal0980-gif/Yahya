import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createProjectSourceZip,
  shouldIncludeSourcePath,
  verifyBootstrappedOwnerIdToken,
} from '../server/sourceZip.ts';

test('1. Source ZIP filter strictly excludes secrets, env files, build artifacts, and node_modules', () => {
  assert.equal(shouldIncludeSourcePath('.env'), false);
  assert.equal(shouldIncludeSourcePath('.env.local'), false);
  assert.equal(shouldIncludeSourcePath('.env.production'), false);
  assert.equal(shouldIncludeSourcePath('node_modules/react/index.js'), false);
  assert.equal(shouldIncludeSourcePath('dist/index.html'), false);
  assert.equal(shouldIncludeSourcePath('.git/config'), false);
  assert.equal(shouldIncludeSourcePath('backup.zip'), false);
  assert.equal(shouldIncludeSourcePath('service-account-prod.json'), false);
  assert.equal(shouldIncludeSourcePath('private.pem'), false);
  assert.equal(shouldIncludeSourcePath('yahya-hub-backup-2026-11-26.json'), false);

  assert.equal(shouldIncludeSourcePath('.env.example'), true);
  assert.equal(shouldIncludeSourcePath('.gitignore'), true);
  assert.equal(shouldIncludeSourcePath('package.json'), true);
  assert.equal(shouldIncludeSourcePath('README.md'), true);
  assert.equal(shouldIncludeSourcePath('src/App.tsx'), true);
  assert.equal(shouldIncludeSourcePath('server.ts'), true);
});

test('2. Complete workspace packages into a valid CRC-verified ZIP containing all source, config, tests, and docs', () => {
  const { zipBuffer, fileCount, files, rawBytes } = createProjectSourceZip(process.cwd());

  assert.ok(fileCount >= 35, `Expected full workspace files, got ${fileCount}`);
  assert.ok(rawBytes > 100_000);
  assert.equal(zipBuffer.subarray(0, 4).toString('binary'), 'PK\x03\x04');

  const mustInclude = [
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'eslint.config.js',
    'index.html',
    'metadata.json',
    '.env.example',
    '.gitignore',
    'firebase-applet-config.json',
    'firebase-blueprint.json',
    'firestore.rules',
    'security_spec.md',
    'README.md',
    'server.ts',
    'server/sourceZip.ts',
    'src/App.tsx',
    'src/components/OwnerExportView.tsx',
    'src/services/ownerExportEngine.ts',
    'src/services/ownerExportService.ts',
    'tests/accounting.test.ts',
    'tests/reports.test.ts',
    'tests/rules-audit.test.ts',
    'tests/owner-export.test.ts',
    'tests/source-zip.test.ts',
  ];

  for (const required of mustInclude) {
    assert.ok(files.includes(required), `Expected "${required}" inside source ZIP`);
  }

  for (const f of files) {
    assert.ok(!f.startsWith('node_modules/'));
    assert.ok(!f.startsWith('dist/'));
    assert.ok(!f.startsWith('.git/'));
    assert.notEqual(f, '.env');
  }

  // Write temporarily to OS temp dir and verify with Python's zipfile CRC check
  const tmpZip = path.join(os.tmpdir(), `yahya-test-source-${Date.now()}.zip`);
  try {
    fs.writeFileSync(tmpZip, zipBuffer);
    execFileSync('python3', ['-m', 'zipfile', '-t', tmpZip], { stdio: 'pipe' });
    const listed = execFileSync('python3', ['-m', 'zipfile', '-l', tmpZip], {
      encoding: 'utf8',
    });
    assert.ok(listed.includes('yahya-business-hub/package.json'));
    assert.ok(listed.includes('yahya-business-hub/README.md'));
    assert.ok(listed.includes('yahya-business-hub/src/App.tsx'));
  } finally {
    if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
  }
});

test('3. Owner ID token verification rejects malformed or unauthenticated tokens', async () => {
  await assert.rejects(
    () =>
      verifyBootstrappedOwnerIdToken({
        idToken: 'not-a-jwt',
        projectId: 'gen-lang-client-0343777290',
        ownerEmail: 'yahyahardware2025@gmail.com',
      }),
    /Invalid Firebase ID token format/
  );
});
