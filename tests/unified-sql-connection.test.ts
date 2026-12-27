import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearSavedSqlPassword,
  loadDecryptedSqlServerConfig,
  loadPublicSqlServerConfig,
  saveSqlServerConfig,
  validateSqlServerConfigInput,
} from '../server/sqlConfigStore.ts';
import { validateCompanyDbSpec } from '../server/masterRegistry.ts';
import {
  filterUserDatabaseRows,
  isNetworkLevelSqlError,
  resolveEffectiveSqlInput,
  sanitizeSqlErrorMessage,
} from '../server/sqlConnection.ts';
import { parseServerHostAndInstance } from '../shared/sqlSchema.ts';

test('validateSqlServerConfigInput با allowSa=true کاربر sa و سایر نام‌های کاربری را می‌پذیرد', () => {
  const saRes = validateSqlServerConfigInput(
    {
      server: '.\\SQLEXPRESS',
      database: 'MizanDB',
      username: 'sa',
      password: 'StrongPassword#1',
    },
    { allowSa: true }
  );
  assert.equal(saRes.ok, true);
  if (saRes.ok) {
    assert.equal(saRes.config.username, 'sa');
    assert.equal(saRes.config.database, 'MizanDB');
    assert.equal(saRes.config.instanceName, 'SQLEXPRESS');
  }

  const customRes = validateSqlServerConfigInput(
    {
      server: '192.168.1.50,1433',
      database: 'Store_Main',
      username: 'accounting_user',
      password: 'StrongPassword#2',
    },
    { allowSa: true }
  );
  assert.equal(customRes.ok, true);
  if (customRes.ok) {
    assert.equal(customRes.config.username, 'accounting_user');
    assert.equal(customRes.config.port, 1433);
  }
});

test('validateSqlServerConfigInput به‌صورت پیش‌فرض و validateCompanyDbSpec همچنان sa را برای دیتابیس شرکت‌ها مسدود می‌کنند', () => {
  const defaultRes = validateSqlServerConfigInput({
    server: '192.168.1.10',
    database: 'MizanDB',
    username: 'sa',
    password: 'StrongPassword#1',
  });
  assert.equal(defaultRes.ok, false);
  if (!defaultRes.ok) {
    assert.equal(defaultRes.code, 'FORBIDDEN_SA_USER');
  }

  const tenantCheck = validateCompanyDbSpec({
    companyId: 'cmp-01',
    companyCode: 'MAIN',
    isSandbox: false,
    serverHost: '192.168.1.10',
    port: 1433,
    databaseName: 'Mizan_Company1',
    sqlUsername: 'sa',
    sqlPassword: 'StrongPassword#1',
    encryptTls: false,
    trustServerCert: true,
  });
  assert.equal(tenantCheck.ok, false);
});

test('ذخیره رمزنگاری‌شده، بازیابی و حذف کلمه عبور sa روی سرور بدون افشای رمز ساده کار می‌کند', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-sa-store-'));
  try {
    const validated = validateSqlServerConfigInput(
      {
        server: '.\\SQLEXPRESS',
        database: 'MizanDB',
        username: 'sa',
        password: 'SuperSecretSa#2026!',
      },
      { allowSa: true }
    );
    assert.equal(validated.ok, true);
    if (!validated.ok) return;

    const savedPub = await saveSqlServerConfig(validated.config, { configDir: tmpDir });
    assert.equal(savedPub.username, 'sa');
    assert.equal(savedPub.hasSavedPassword, true);
    assert.equal(JSON.stringify(savedPub).includes('SuperSecretSa#2026!'), false);

    const diskContent = fs.readFileSync(savedPub.configPath, 'utf8');
    assert.equal(diskContent.includes('SuperSecretSa#2026!'), false);

    const loadedPub = loadPublicSqlServerConfig({ configDir: tmpDir });
    assert.equal(loadedPub?.hasSavedPassword, true);

    const decrypted = await loadDecryptedSqlServerConfig({ configDir: tmpDir });
    assert.equal(decrypted?.username, 'sa');
    assert.equal(decrypted?.password, 'SuperSecretSa#2026!');

    const cleared = clearSavedSqlPassword({ configDir: tmpDir });
    assert.equal(cleared?.hasSavedPassword, false);
    assert.equal(await loadDecryptedSqlServerConfig({ configDir: tmpDir }), null);

    const savedNoPwd = await saveSqlServerConfig(validated.config, {
      configDir: tmpDir,
      omitPassword: true,
    });
    assert.equal(savedNoPwd.hasSavedPassword, false);
    assert.equal(await loadDecryptedSqlServerConfig({ configDir: tmpDir }), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveEffectiveSqlInput رمز ذخیره‌شده را فقط برای همان سرور و نام کاربری استفاده می‌کند', async () => {
  const saved = {
    server: '.\\SQLEXPRESS',
    host: '.',
    instanceName: 'SQLEXPRESS',
    port: 1433,
    database: 'MizanDB',
    username: 'sa',
    password: 'SavedSaPassword!',
    encrypt: false,
    trustServerCertificate: true,
  };

  const matched = await resolveEffectiveSqlInput(
    { server: '.\\sqlexpress', username: 'SA', database: 'OtherDB', password: '' },
    saved
  );
  assert.equal(matched.password, 'SavedSaPassword!');

  const diffHost = await resolveEffectiveSqlInput(
    { server: '192.168.1.99', username: 'sa', database: 'MizanDB', password: '' },
    saved
  );
  assert.equal(diffHost.password, '');

  const diffUser = await resolveEffectiveSqlInput(
    { server: '.\\SQLEXPRESS', username: 'other_user', database: 'MizanDB', password: '' },
    saved
  );
  assert.equal(diffUser.password, '');

  const optedOut = await resolveEffectiveSqlInput(
    {
      server: '.\\SQLEXPRESS',
      username: 'sa',
      database: 'MizanDB',
      password: '',
      useSavedPassword: false,
    },
    saved
  );
  assert.equal(optedOut.password, '');
});

test('filterUserDatabaseRows دیتابیس‌های سیستمی را حذف و دیتابیس‌های کاربری را یکتا برمی‌گرداند', () => {
  const filtered = filterUserDatabaseRows([
    { name: 'master', state_desc: 'ONLINE' },
    { name: 'Model', state_desc: 'ONLINE' },
    { name: 'msdb', state_desc: 'ONLINE' },
    { name: 'tempdb', state_desc: 'ONLINE' },
    { name: 'MizanDB', state_desc: 'ONLINE' },
    { name: 'mizandb', state_desc: 'ONLINE' },
    { name: ' StoreArchive ', state_desc: 'ONLINE' },
    { name: '   ', state_desc: 'ONLINE' },
  ]);
  assert.deepEqual(filtered, [
    { name: 'MizanDB', state: 'ONLINE' },
    { name: 'StoreArchive', state: 'ONLINE' },
  ]);
});

test('خطاهای شبکه/تایم‌اوت سریع تشخیص داده می‌شوند و پیام راهنمای دقیق نمایش می‌دهند', () => {
  assert.equal(parseServerHostAndInstance('(local)\\SQLEXPRESS')?.host, 'localhost');
  assert.equal(parseServerHostAndInstance('(local)')?.host, 'localhost');
  assert.equal(isNetworkLevelSqlError({ code: 'ETIMEDOUT', message: 'Connection timed out' }), true);
  assert.equal(isNetworkLevelSqlError({ code: 'ELOGIN', message: 'Login failed for user sa' }), false);

  const safeLocal = sanitizeSqlErrorMessage(
    { code: 'ETIMEDOUT', message: 'Connection timed out for secret123' },
    'secret123',
    'localhost'
  );
  assert.equal(safeLocal.message.includes('secret123'), false);
  assert.equal(safeLocal.message.includes('مهلت اتصال'), true);
});
