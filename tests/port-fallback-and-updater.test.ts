import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { listenWithPortFallback } from '../server/portFallback.ts';
import {
  DEFAULT_GITHUB_UPDATE_BRANCH,
  DEFAULT_GITHUB_UPDATE_REPO,
  checkGithubUpdate,
  confirmAndRecordUpdate,
} from '../server/updateManager.ts';

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function listenOnPort(server: http.Server, port: number, host = '127.0.0.1'): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      const addr = server.address();
      resolve(addr && typeof addr === 'object' ? addr.port : port);
    });
  });
}

test('listenWithPortFallback falls back to next free port when preferred port is busy', async () => {
  const blocker = http.createServer();
  const candidate = http.createServer();
  const busyPorts: Array<[number, number]> = [];

  const busyPort = await listenOnPort(blocker, 0);
  try {
    const result = await listenWithPortFallback(candidate, busyPort, '127.0.0.1', {
      maxRetries: 10,
      onPortBusy: (busy, next) => busyPorts.push([busy, next]),
    });

    assert.equal(result.preferredPort, busyPort);
    assert.equal(result.usedFallback, true);
    assert.ok(result.port > busyPort);
    assert.ok(result.triedPorts.includes(busyPort));
    assert.equal(result.triedPorts[result.triedPorts.length - 1], result.port);
    assert.ok(busyPorts.length >= 1);
    assert.equal(busyPorts[0][0], busyPort);
  } finally {
    await Promise.allSettled([closeServer(candidate), closeServer(blocker)]);
  }
});

test('listenWithPortFallback rejects cleanly when retry limit is exhausted', async () => {
  const blocker1 = http.createServer();
  const blocker2 = http.createServer();
  const candidate = http.createServer();

  const port1 = await listenOnPort(blocker1, 0);
  let port2Bound = false;
  try {
    try {
      await listenOnPort(blocker2, port1 + 1);
      port2Bound = true;
    } catch {
      // If port1 + 1 is already occupied by another process, it still blocks port1 + 1.
    }

    await assert.rejects(
      () =>
        listenWithPortFallback(candidate, port1, '127.0.0.1', {
          maxRetries: 1,
        }),
      (err: unknown) => {
        const code = (err as NodeJS.ErrnoException)?.code;
        return code === 'EADDRINUSE' || code === 'EACCES';
      }
    );
  } finally {
    await Promise.allSettled([
      closeServer(blocker1),
      ...(port2Bound ? [closeServer(blocker2)] : []),
    ]);
  }
});

test('updateManager defaults to mehdidarvishpour-tech/mizan on main branch', async () => {
  assert.equal(DEFAULT_GITHUB_UPDATE_REPO, 'mehdidarvishpour-tech/mizan');
  assert.equal(DEFAULT_GITHUB_UPDATE_BRANCH, 'main');

  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  globalThis.fetch = async (input) => {
    calledUrls.push(String(input));
    return new Response(
      JSON.stringify({
        tag_name: 'v2.4.0',
        name: 'نسخه ۲.۴.۰ میزان',
        body: '- بهبود موتور حسابداری\n- افزودن صفحه معرفی',
        published_at: '2026-12-30T10:00:00Z',
        html_url: 'https://github.com/mehdidarvishpour-tech/mizan/releases/tag/v2.4.0',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const res = await checkGithubUpdate({ currentVersion: '1.0.0' });
    assert.equal(res.ok, true);
    assert.equal(res.configured, true);
    assert.equal(res.repo, 'mehdidarvishpour-tech/mizan');
    assert.equal(res.branch, 'main');
    assert.equal(res.hasUpdate, true);
    assert.equal(res.latestVersion, 'v2.4.0');
    assert.equal(res.changelog.length, 2);
    assert.equal(
      calledUrls[0],
      'https://api.github.com/repos/mehdidarvishpour-tech/mizan/releases/latest'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('checkGithubUpdate rejects malformed repo names and invalid branch names', async () => {
  const badRepo = await checkGithubUpdate({ repo: 'not a valid repo!!' });
  assert.equal(badRepo.ok, false);
  assert.equal(badRepo.errorKind, 'validation');

  const badBranch = await checkGithubUpdate({
    repo: 'mehdidarvishpour-tech/mizan',
    branch: 'main..evil',
  });
  assert.equal(badBranch.ok, false);
  assert.equal(badBranch.errorKind, 'validation');
});

test('confirmAndRecordUpdate enforces user backup confirmation and checksum integrity', () => {
  const missingConfirm = confirmAndRecordUpdate({
    backupConfirmed: false,
    backupFilename: 'backup.sql',
    backupChecksum: 'abcdef1234567890',
    backupSizeBytes: 2048,
    version: 'v2.4.0',
  });
  assert.equal(missingConfirm.ok, false);

  const missingChecksum = confirmAndRecordUpdate({
    backupConfirmed: true,
    backupFilename: 'backup.sql',
    backupChecksum: '',
    backupSizeBytes: 2048,
    version: 'v2.4.0',
  });
  assert.equal(missingChecksum.ok, false);

  const valid = confirmAndRecordUpdate({
    backupConfirmed: true,
    backupFilename: 'mizan-backup-v2.4.0.sql',
    backupChecksum: 'sha256-9876543210abcdef',
    backupSizeBytes: 4096,
    preUpdateTotalRecords: 120,
    version: 'v2.4.0',
    releaseName: 'v2.4.0',
    changelog: ['رفع باگ و افزودن قابلیت جدید'],
    htmlUrl: 'https://github.com/mehdidarvishpour-tech/mizan/releases/tag/v2.4.0',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.version, 'v2.4.0');
  assert.equal(valid.backupSizeBytes, 4096);
});
