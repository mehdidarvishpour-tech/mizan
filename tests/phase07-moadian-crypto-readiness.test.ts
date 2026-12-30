import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadPublicMoadianVaultConfig,
  saveMoadianVaultConfig,
  signPayloadWithStoredMoadianKey,
  verifyMoadianPayloadSignature,
} from '../server/moadianCryptoService.ts';
import {
  REQUIRED_SECURITY_TRIGGERS,
  runSqlReadinessDiagnostics,
  type SqlReadinessProbe,
} from '../server/sqlReadinessService.ts';
import { getLatestSchemaVersion } from '../server/sqlMigrations.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
} from '../server/auditChainService.ts';

test('Moadian key vault encrypts RSA private key at rest, never leaks it, and produces verifiable signatures', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-moadian-vault-'));
  try {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    // Invalid inputs rejected
    const badMem = saveMoadianVaultConfig({ memoryId: 'BAD', privateKeyPem: privateKey }, tmpDir);
    assert.equal(badMem.ok, false);

    const badHttp = saveMoadianVaultConfig(
      { memoryId: 'AB12CD', baseUrl: 'http://insecure.example.com', privateKeyPem: privateKey },
      tmpDir
    );
    assert.equal(badHttp.ok, false);

    const badKey = saveMoadianVaultConfig(
      { memoryId: 'AB12CD', privateKeyPem: 'not-a-pem-key' },
      tmpDir
    );
    assert.equal(badKey.ok, false);

    // Save valid encrypted vault config
    const saved = saveMoadianVaultConfig(
      {
        environment: 'sandbox',
        memoryId: 'ab12cd',
        economicCode: '14001234567',
        baseUrl: 'https://sandboxrc.tax.gov.ir/req/api/self-tsp',
        privateKeyPem: privateKey,
      },
      tmpDir
    );
    assert.equal(saved.ok, true);
    if (!saved.ok) return;
    assert.equal(saved.config.memoryId, 'AB12CD');
    assert.equal(saved.config.hasPrivateKey, true);
    assert.equal(saved.config.keyAlgorithm, 'RSA');
    assert.ok(saved.config.keyFingerprintSha256 && saved.config.keyFingerprintSha256.length === 64);

    // Public DTO never exposes private key
    const pubDto = loadPublicMoadianVaultConfig(tmpDir);
    assert.equal(JSON.stringify(pubDto).includes('PRIVATE KEY'), false);
    assert.equal(JSON.stringify(pubDto).includes(privateKey.slice(30, 60)), false);

    // Vault file on disk never stores plaintext private key
    const rawDisk = fs.readFileSync(path.join(tmpDir, 'moadian-vault.json'), 'utf8');
    assert.equal(rawDisk.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(rawDisk.includes(privateKey.slice(40, 80)), false);

    // Real RSA SHA-256 signature succeeds and rejects tampering
    const payload = JSON.stringify({ taxid: 'AB12CD2604010123456789', tbill: '1100000' });
    const sigRes = signPayloadWithStoredMoadianKey(payload, tmpDir);
    assert.equal(sigRes.ok, true);
    if (!sigRes.ok) return;
    assert.equal(verifyMoadianPayloadSignature(payload, sigRes.signatureBase64, publicKey), true);
    assert.equal(
      verifyMoadianPayloadSignature(`${payload} `, sigRes.signatureBase64, publicKey),
      false
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runSqlReadinessDiagnostics reports offline, healthy v6 pass, and security failures accurately', async () => {
  // 1. Offline
  const offline = await runSqlReadinessDiagnostics(null);
  assert.equal(offline.ok, false);
  assert.equal(offline.overallStatus, 'skipped_offline');

  // 2. Healthy live probe
  const validAudit = buildChainedAuditRecord(
    {
      action: 'TEST',
      entityType: 'system',
      summary: 'بررسی سلامت',
      createdAt: '2026-06-01T00:00:00.000Z',
    },
    GENESIS_AUDIT_HASH
  );
  const healthyProbe: SqlReadinessProbe = {
    async getSchemaVersion() { return getLatestSchemaVersion(); },
    async getCurrentSqlLogin() { return 'mizan_app'; },
    async getEnabledTriggers() { return [...REQUIRED_SECURITY_TRIGGERS]; },
    async getMasterTables() { return ['companies', 'company_databases', 'master_audit_logs']; },
    async getAuditRecords() { return [validAudit]; },
  };
  const passReport = await runSqlReadinessDiagnostics(healthyProbe);
  assert.equal(passReport.ok, true);
  assert.equal(passReport.overallStatus, 'pass');
  assert.equal(passReport.checks.every((c) => c.status === 'pass'), true);

  // 3. Compromised / misconfigured probe
  const badAudit = { ...validAudit, summary: 'دستکاری‌شده' };
  const failingProbe: SqlReadinessProbe = {
    async getSchemaVersion() { return 5; },
    async getCurrentSqlLogin() { return 'sa'; },
    async getEnabledTriggers() { return ['TR_invoices_no_delete']; },
    async getMasterTables() { return ['companies']; },
    async getAuditRecords() { return [badAudit]; },
  };
  const failReport = await runSqlReadinessDiagnostics(failingProbe);
  assert.equal(failReport.ok, false);
  assert.equal(failReport.overallStatus, 'fail');
  assert.equal(failReport.checks.find((c) => c.id === 'least_privilege_login')?.status, 'fail');
  assert.equal(failReport.checks.find((c) => c.id === 'security_triggers')?.status, 'fail');
  assert.equal(failReport.checks.find((c) => c.id === 'audit_chain')?.status, 'fail');
});
