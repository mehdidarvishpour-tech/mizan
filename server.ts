import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionEntry,
  getRedirectUri,
  getSessionEntry,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionEntry,
} from './server/oauthHelpers.ts';
import {
  SQL_SESSION_COOKIE_NAME,
  type SqlConnectionParams,
  connectSqlOnly,
  disconnectSqlSession,
  executeSqlScriptOnSession,
  getSqlSessionStatus,
  provisionSqlDatabase,
  pullSnapshotFromSql,
  syncChangesToSql,
} from './server/sqlManager.ts';
import type { SqlBatchChange } from './shared/sqlSchema.ts';
import { checkGithubUpdate, confirmAndRecordUpdate } from './server/updateManager.ts';
import { listenWithPortFallback } from './server/portFallback.ts';
import {
  type AdminRemoteCommandType,
  appendNetworkEvent,
  attachNetworkControlWebSocket,
  broadcastDataChanged,
  getNetworkEvents,
  getNetworkSummary,
  ingestClientEventsBatch,
  issueAdminCommand,
  listStations,
  removeStationRecord,
  upsertStationHeartbeat,
} from './server/networkControlManager.ts';
import {
  WP_SESSION_COOKIE_NAME,
  type WpProductSyncItem,
  disconnectWordPressSession,
  fetchOrdersFromWordPress,
  generateWordPressHelperPluginPhp,
  getWordPressSessionStatus,
  syncProductsToWordPress,
  testAndSaveWordPressConnection,
  updateWordPressOrderStatus,
} from './server/wordpressManager.ts';
import {
  AUTH_COOKIE_NAME,
  type PublicUserDto,
  extractAuthTokenFromRequest,
  hasPermission,
} from './server/authService.ts';
import {
  bootSqlServerFromSavedConfig,
  createNativeSqlBackup,
  deleteSqlVerifyTestRows,
  discoverSqlServerDatabases,
  ensureMizanMirrorTables,
  getActiveAuthService,
  getActiveClientRegistry,
  getActiveDocumentCommitService,
  getActiveDocumentReversalService,
  getActiveGovernanceService,
  getActiveCompanyProvisioningService,
  getActiveExactReportsService,
  getActiveMoadianService,
  getActiveBackupDrillService,
  getActiveSqlPool,
  getActiveSyncProcessor,
  getSqlServerStatus,
  getSqlTableRowCounts,
  initializeSqlServerAndMigrate,
  pullSnapshotFromActiveSqlPool,
  resetSelectedSqlData,
  syncChangesToActiveSqlPool,
  testSqlServerConnection,
  verifySqlDatabaseWrite,
} from './server/sqlConnection.ts';
import { GovernanceService } from './server/governanceService.ts';
import { type SqlServerConfigInput, clearSavedSqlPassword } from './server/sqlConfigStore.ts';
import { discoverSqlServersOnNetwork } from './server/sqlServerDiscovery.ts';
import {
  generateLocalTlsCertificate,
  loadNetworkModeConfig,
  loadTlsCredentialsIfAvailable,
  saveNetworkModeConfig,
} from './server/networkModeConfig.ts';
import type { ClientApprovalStatus } from './server/clientRegistryService.ts';
import type { SyncOperationInput } from './server/syncQueueProcessor.ts';
import type { DocumentCommitInput } from './server/documentCommitService.ts';
import sql from 'mssql';
import { ErrorLogService } from './server/errorLogService.ts';
import { classifyAndBuildMizanError } from './shared/mizanErrors.ts';
import {
  getAiServiceStatus,
  parseSmartInvoiceInput,
  testAiServiceConnection,
} from './server/aiSmartEntry.ts';
import { BotStore } from './server/botStore.ts';
import { BotManager } from './server/botManager.ts';
import { buildBotExcelTemplateBuffer } from './server/botExcel.ts';
import {
  BOT_PLATFORMS,
  type BotPlatform,
  canUserAccessDraftType,
} from './shared/botTypes.ts';

import { createDefaultReportEngine } from './server/reporting/index.ts';
import {
  MssqlAccountingConfigService,
  MssqlAdvancedControlStore,
  ReconciliationManager,
  RuleVersioningManager,
  buildControlDashboardSummary,
  buildDefaultOperationRules,
  buildFiscalPeriodClosingAndOpening,
  buildLedgerReportsFromPosted,
  compareSimulationMethods,
  createDefaultAccountingPostingEngine,
  diffRuleVersions,
  getModuleIntegrationMatrix,
  previewOperationRule,
  reconcileAllControlAccounts,
  runAdvancedReconciliation,
  simulateAccountingPosting,
  validateOperationRuleBeforeActivation,
  type PostingStatus,
  type ReconciliationStatus,
  type SavedSimulationScenario,
  type SourceModule,
} from './server/accounting/index.ts';

const errorLogService = new ErrorLogService({
  getPool: () => getActiveSqlPool(),
  sqlLib: sql,
});

const reportEngine = createDefaultReportEngine({
  getPool: () => getActiveSqlPool(),
  sqlLib: sql,
  errorLogService,
});

const accountingPostingEngine = createDefaultAccountingPostingEngine({
  getPool: () => getActiveSqlPool(),
  sqlLib: sql,
  errorLogService,
});

const accountingConfigService = new MssqlAccountingConfigService(
  () => getActiveSqlPool(),
  sql
);

const advancedControlStore = new MssqlAdvancedControlStore(
  () => getActiveSqlPool(),
  sql
);

const ruleVersioningManager = new RuleVersioningManager();
const reconciliationManager = new ReconciliationManager();

const botStore = new BotStore();
const botManager = new BotManager({
  store: botStore,
  resolveLiveUser: async (mizanUserId) => {
    const authService = getActiveAuthService();
    if (!authService) return null;
    const users = await authService.listUsers();
    const found = users.find((u) => u.id === mizanUserId);
    if (!found) return null;
    return {
      isAdmin: found.isAdmin,
      permissions: found.permissions,
      active: found.isActive,
      fullName: found.fullName,
    };
  },
  onDraftCreated: (draft) => {
    broadcastDataChanged({
      entityType: 'bot_draft',
      entityId: draft.id,
      action: 'create',
      officialNumber: draft.draftCode,
      actorName: draft.mizanFullName,
    });
  },
  onErrorHook: (platform, err) => {
    void errorLogService.recordError(
      {
        code: 'NETWORK_DISCONNECTED',
        stage: `دریافت پیام ربات (${platform})`,
        cause: err.cause,
        technicalDetail: `[${err.code}] ${err.title}: ${err.technicalDetail}`,
      },
      'server'
    );
  },
});

const DROPBOX_AUTHORIZE_URL = 'https://www.dropbox.com/oauth2/authorize';
const DROPBOX_TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';
const DROPBOX_SCOPE = 'files.content.write files.metadata.read account_info.read';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));
app.use(cookieParser());

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

function sanitizeBackupFilename(raw: unknown): string {
  const fallback = `mizan-backup-${new Date().toISOString().slice(0, 10)}.json`;
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);
  if (!cleaned) return fallback;
  if (cleaned.endsWith('.json') || cleaned.endsWith('.sql')) return cleaned;
  return `${cleaned}.json`;
}

function sanitizeBackupFolderPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/MizanBackups';
  const segments = raw
    .split('/')
    .map((seg) =>
      seg
        .trim()
        .replace(/[^a-zA-Z0-9._\-\u0600-\u06FF ]/g, '')
        .replace(/^\.+$/, '')
        .trim()
        .slice(0, 50)
    )
    .filter(Boolean)
    .slice(0, 5);
  return segments.length > 0 ? `/${segments.join('/')}` : '/MizanBackups';
}

interface AuthedRequest extends express.Request {
  mizanUser?: PublicUserDto;
  mizanToken?: string;
}

function getAuthCookieOptions(req: express.Request) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    ...(isHttps ? { partitioned: true } : {}),
    path: '/',
  };
}

function extractClientIpFromReq(req: express.Request): string {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .replace(/^::ffff:/, '')
    .slice(0, 64);
}

function parseCookieHeaderValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  const parts = header.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

function extractWsAuthToken(req: http.IncomingMessage): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }
  const cookieToken = parseCookieHeaderValue(
    typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
    AUTH_COOKIE_NAME
  );
  if (cookieToken) return cookieToken;
  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const qToken = parsedUrl.searchParams.get('token')?.trim();
    if (qToken) return qToken;
  } catch {
    // ignore malformed URL
  }
  return undefined;
}

function verifyMutationCsrfIfCookieAuth(req: express.Request): boolean {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return true;
  }
  if (!req.cookies?.[AUTH_COOKIE_NAME]) {
    return true;
  }
  return isAllowedSqlOrigin(req);
}

async function requireMizanAuth(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const authService = getActiveAuthService();
  if (!authService) {
    res.status(503).json({
      ok: false,
      code: 'SQL_NOT_READY',
      error: 'اتصال SQL Server هنوز راه‌اندازی نشده است. ابتدا تنظیمات اولیه را انجام دهید.',
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && !verifyMutationCsrfIfCookieAuth(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const token = extractAuthTokenFromRequest(req);
  const verified = await authService.verifyToken(token);
  if (!verified) {
    res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'برای دسترسی به این بخش ابتدا وارد سیستم شوید.',
    });
    return;
  }
  req.mizanUser = verified.user;
  req.mizanToken = token;
  next();
}

function requireMizanPermission(permissionKey: string) {
  return (req: AuthedRequest, res: express.Response, next: express.NextFunction): void => {
    const user = req.mizanUser;
    if (!user) {
      res.status(401).json({ ok: false, error: 'ابتدا وارد سیستم شوید.' });
      return;
    }
    if (!hasPermission(user, permissionKey)) {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        error: 'شما مجوز انجام این عملیات را ندارید.',
      });
      return;
    }
    next();
  };
}

function requireMizanAdmin(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
): void {
  const user = req.mizanUser;
  if (!user) {
    res.status(401).json({ ok: false, error: 'ابتدا وارد سیستم شوید.' });
    return;
  }
  if (!user.isAdmin) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN',
      error: 'این عملیات فقط برای مدیر اصلی سیستم مجاز است.',
    });
    return;
  }
  next();
}

async function allowIfUnconfiguredOrAdmin(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const status = await getSqlServerStatus();
  if (!status.configured || !status.connected || !status.hasAdmin) {
    next();
    return;
  }
  await requireMizanAuth(req, res, () => {
    requireMizanAdmin(req, res, next);
  });
}

async function allowIfUnconfiguredOrAuthed(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const status = await getSqlServerStatus();
  if (!status.configured || !status.connected || !status.hasAdmin) {
    next();
    return;
  }
  await requireMizanAuth(req, res, next);
}

// ==================== First-Run SQL Server Setup & Migrations ====================

app.get('/api/setup/status', async (_req, res) => {
  const status = await getSqlServerStatus();
  res.json({ ok: true, ...status });
});

app.post('/api/setup/discover-servers', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const result = await discoverSqlServersOnNetwork({ timeoutMs: 1500 });
  res.json(result);
});

app.post('/api/setup/discover-databases', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as Partial<SqlServerConfigInput>;
  const result = await discoverSqlServerDatabases(body);
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/setup/test-connection', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as Partial<SqlServerConfigInput>;
  const result = await testSqlServerConnection(body);
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/setup/create-database', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as Partial<SqlServerConfigInput>;
  const result = await initializeSqlServerAndMigrate(body);
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/setup/initialize', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as Partial<SqlServerConfigInput>;
  const result = await initializeSqlServerAndMigrate(body);
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/setup/clear-saved-password', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  try {
    clearSavedSqlPassword();
    const status = await getSqlServerStatus();
    res.json({ ok: true, status });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در حذف کلمه عبور ذخیره‌شده.',
    });
  }
});

app.get('/api/setup/migrations', requireMizanAuth, requireMizanAdmin, async (_req, res) => {
  const status = await getSqlServerStatus();
  res.json({
    ok: true,
    schemaVersion: status.schemaVersion,
    latestSchemaVersion: status.latestSchemaVersion,
    migrations: status.migrations,
  });
});

app.get('/api/setup/table-counts', allowIfUnconfiguredOrAdmin, async (_req, res) => {
  const result = await getSqlTableRowCounts();
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/setup/verify-write', allowIfUnconfiguredOrAdmin, async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as { keepRow?: boolean; note?: string };
  const result = await verifySqlDatabaseWrite({
    keepRow: body.keepRow !== false,
    note: typeof body.note === 'string' ? body.note : undefined,
    actor: req.mizanUser?.username || 'admin',
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.delete('/api/setup/verify-write', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const result = await deleteSqlVerifyTestRows();
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/setup/reset-data', allowIfUnconfiguredOrAdmin, async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as { categories?: unknown };
  const result = await resetSelectedSqlData(
    body.categories,
    req.mizanUser?.username || 'admin'
  );
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/setup/backup-sql', allowIfUnconfiguredOrAdmin, async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as { customDirectory?: string };
  const result = await createNativeSqlBackup(
    typeof body.customDirectory === 'string' ? body.customDirectory : undefined
  );
  res.status(result.ok ? 200 : 400).json(result);
});

// ==================== Server-Side Authentication (scrypt) & Users ====================

app.get('/api/auth/status', async (req: AuthedRequest, res) => {
  const sqlStatus = await getSqlServerStatus();
  const authService = getActiveAuthService();
  if (!authService || !sqlStatus.connected) {
    res.json({
      ok: true,
      sqlReady: false,
      hasAdmin: false,
      authenticated: false,
      user: null,
    });
    return;
  }
  const token = extractAuthTokenFromRequest(req);
  const verified = await authService.verifyToken(token);
  res.json({
    ok: true,
    sqlReady: true,
    hasAdmin: sqlStatus.hasAdmin,
    authenticated: Boolean(verified),
    user: verified?.user ?? null,
  });
});

app.post('/api/auth/bootstrap-admin', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const authService = getActiveAuthService();
  if (!authService) {
    res.status(503).json({
      ok: false,
      error: 'ابتدا اتصال SQL Server و ساخت دیتابیس را در راهنمای اولین اجرا تکمیل کنید.',
    });
    return;
  }
  const body = (req.body || {}) as { username?: string; fullName?: string; password?: string };
  const result = await authService.bootstrapFirstAdmin({
    username: String(body.username || ''),
    fullName: String(body.fullName || ''),
    password: String(body.password || ''),
    ipAddress: extractClientIpFromReq(req),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 250),
  });
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.cookie(AUTH_COOKIE_NAME, result.token, {
    ...getAuthCookieOptions(req),
    maxAge: 12 * 60 * 60 * 1000,
  });
  res.status(201).json({
    ok: true,
    user: result.user,
    token: result.token,
    expiresAt: result.expiresAt,
  });
});

app.post('/api/auth/login', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const authService = getActiveAuthService();
  if (!authService) {
    res.status(503).json({
      ok: false,
      error: 'اتصال SQL Server برقرار نیست. ابتدا تنظیمات سرور دیتابیس را بررسی کنید.',
    });
    return;
  }
  const body = (req.body || {}) as {
    username?: string;
    password?: string;
    stationClientId?: string;
  };
  const result = await authService.login({
    username: String(body.username || ''),
    password: String(body.password || ''),
    stationClientId: typeof body.stationClientId === 'string' ? body.stationClientId : undefined,
    ipAddress: extractClientIpFromReq(req),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 250),
  });
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.cookie(AUTH_COOKIE_NAME, result.token, {
    ...getAuthCookieOptions(req),
    maxAge: 12 * 60 * 60 * 1000,
  });
  res.json({
    ok: true,
    user: result.user,
    token: result.token,
    expiresAt: result.expiresAt,
  });
});

app.post('/api/auth/logout', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const authService = getActiveAuthService();
  const token = extractAuthTokenFromRequest(req);
  if (authService && token) {
    await authService.logout(token).catch(() => {});
  }
  res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions(req));
  res.json({ ok: true });
});

app.get('/api/auth/me', requireMizanAuth, (req: AuthedRequest, res) => {
  res.json({ ok: true, user: req.mizanUser });
});

app.post('/api/auth/change-password', requireMizanAuth, async (req: AuthedRequest, res) => {
  const authService = getActiveAuthService();
  if (!authService || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'سرویس احراز هویت در دسترس نیست.' });
    return;
  }
  const body = (req.body || {}) as { currentPassword?: string; newPassword?: string };
  const result = await authService.changePassword(
    req.mizanUser.id,
    String(body.currentPassword || ''),
    String(body.newPassword || ''),
    extractClientIpFromReq(req)
  );
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/auth/users', requireMizanAuth, requireMizanPermission('users_manage'), async (_req, res) => {
  const authService = getActiveAuthService();
  if (!authService) {
    res.status(503).json({ ok: false, error: 'سرویس احراز هویت در دسترس نیست.' });
    return;
  }
  const users = await authService.listUsers();
  res.json({ ok: true, users });
});

app.post('/api/auth/users', requireMizanAuth, requireMizanPermission('users_manage'), async (req: AuthedRequest, res) => {
  const authService = getActiveAuthService();
  if (!authService || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'سرویس احراز هویت در دسترس نیست.' });
    return;
  }
  const result = await authService.createUser(
    req.mizanUser,
    req.body || {},
    extractClientIpFromReq(req)
  );
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.status(201).json({ ok: true, user: result.user });
});

app.put('/api/auth/users/:id', requireMizanAuth, requireMizanPermission('users_manage'), async (req: AuthedRequest, res) => {
  const authService = getActiveAuthService();
  if (!authService || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'سرویس احراز هویت در دسترس نیست.' });
    return;
  }
  const result = await authService.updateUser(
    req.mizanUser,
    String(req.params.id || ''),
    req.body || {},
    extractClientIpFromReq(req)
  );
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.json({ ok: true, user: result.user });
});

// ==================== Health, Server/Client Edition & HTTPS Network Mode ====================

app.get('/api/health', async (_req, res) => {
  const netCfg = loadNetworkModeConfig();
  const pool = getActiveSqlPool();
  let dbConnected = false;
  if (pool && pool.connected) {
    try {
      await pool.request().query('SELECT 1 AS ok');
      dbConnected = true;
    } catch {
      dbConnected = false;
    }
  }
  res.json({
    ok: dbConnected,
    serverUp: true,
    dbConnected,
    edition: netCfg.edition,
    networkEnabled: netCfg.networkEnabled,
    httpsEnabled: netCfg.httpsEnabled,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/server/network-config', requireMizanAuth, requireMizanAdmin, (_req, res) => {
  const cfg = loadNetworkModeConfig();
  res.json({
    ok: true,
    config: {
      edition: cfg.edition,
      networkEnabled: cfg.networkEnabled,
      listenHost: cfg.listenHost,
      port: cfg.port,
      httpsEnabled: cfg.httpsEnabled,
      hasCertificate: Boolean(cfg.tlsCertPath && cfg.tlsKeyPath),
      serverUrl: cfg.serverUrl,
      updatedAt: cfg.updatedAt,
    },
  });
});

app.put('/api/server/network-config', requireMizanAuth, requireMizanAdmin, (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const saved = saveNetworkModeConfig({
      edition: body.edition === 'client' ? 'client' : 'server',
      networkEnabled: body.networkEnabled !== undefined ? Boolean(body.networkEnabled) : undefined,
      listenHost: typeof body.listenHost === 'string' ? body.listenHost : undefined,
      port: body.port !== undefined ? Number(body.port) : undefined,
      httpsEnabled: body.httpsEnabled !== undefined ? Boolean(body.httpsEnabled) : undefined,
      serverUrl: typeof body.serverUrl === 'string' ? body.serverUrl : undefined,
    });
    res.json({
      ok: true,
      restartRequired: true,
      config: {
        edition: saved.edition,
        networkEnabled: saved.networkEnabled,
        listenHost: saved.listenHost,
        port: saved.port,
        httpsEnabled: saved.httpsEnabled,
        hasCertificate: Boolean(saved.tlsCertPath && saved.tlsKeyPath),
        serverUrl: saved.serverUrl,
        updatedAt: saved.updatedAt,
      },
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات شبکه سرور.',
    });
  }
});

app.post('/api/server/tls/generate', requireMizanAuth, requireMizanAdmin, async (req, res) => {
  try {
    const body = (req.body || {}) as { commonName?: string; extraSanIps?: string[]; extraSanDns?: string[] };
    const generated = await generateLocalTlsCertificate({
      commonName: body.commonName,
      extraSanIps: Array.isArray(body.extraSanIps) ? body.extraSanIps : undefined,
      extraSanDns: Array.isArray(body.extraSanDns) ? body.extraSanDns : undefined,
    });
    res.json({
      ok: true,
      restartRequired: true,
      certificate: {
        subject: generated.subject,
        validDays: generated.validDays,
      },
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'تولید گواهی محلی HTTPS ناموفق بود.',
    });
  }
});

// ==================== Client Registration & Admin Approval ====================

app.post('/api/clients/register', requireMizanAuth, async (req: AuthedRequest, res) => {
  const registry = getActiveClientRegistry();
  if (!registry || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'سرویس ثبت کلاینت در دسترس نیست.' });
    return;
  }
  try {
    const body = (req.body || {}) as {
      clientId?: string;
      stationName?: string;
      deviceMode?: 'desktop' | 'mobile';
      appVersion?: string;
    };
    const record = await registry.registerClient({
      clientId: String(body.clientId || ''),
      stationName: body.stationName,
      deviceMode: body.deviceMode === 'mobile' ? 'mobile' : 'desktop',
      appVersion: body.appVersion,
      ipAddress: extractClientIpFromReq(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 250),
      autoApproveIfAdmin: true,
      actor: req.mizanUser,
    });
    broadcastDataChanged({
      entityType: 'registered_clients',
      entityId: record.clientId,
      action: 'update',
      actorName: req.mizanUser.fullName,
    });
    res.json({ ok: true, client: record });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در ثبت کلاینت.',
    });
  }
});

app.get('/api/clients', requireMizanAuth, requireMizanAdmin, async (_req, res) => {
  const registry = getActiveClientRegistry();
  if (!registry) {
    res.status(503).json({ ok: false, error: 'سرویس مدیریت کلاینت‌ها در دسترس نیست.' });
    return;
  }
  res.json({ ok: true, clients: await registry.listClients() });
});

app.post('/api/clients/:clientId/approve', requireMizanAuth, requireMizanAdmin, async (req: AuthedRequest, res) => {
  const registry = getActiveClientRegistry();
  if (!registry || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'سرویس مدیریت کلاینت‌ها در دسترس نیست.' });
    return;
  }
  const result = await registry.setClientStatus(req.mizanUser, String(req.params.clientId || ''), 'approved', {
    expectedRowVersionHex: typeof req.body?.rowVersionHex === 'string' ? req.body.rowVersionHex : undefined,
  });
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  broadcastDataChanged({
    entityType: 'registered_clients',
    entityId: result.client.clientId,
    action: 'approved',
    actorName: req.mizanUser.fullName,
  });
  res.json({ ok: true, client: result.client });
});

app.post('/api/clients/:clientId/status', requireMizanAuth, requireMizanAdmin, async (req: AuthedRequest, res) => {
  const registry = getActiveClientRegistry();
  if (!registry || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'سرویس مدیریت کلاینت‌ها در دسترس نیست.' });
    return;
  }
  const body = (req.body || {}) as {
    status?: ClientApprovalStatus;
    reason?: string;
    rowVersionHex?: string;
  };
  const result = await registry.setClientStatus(
    req.mizanUser,
    String(req.params.clientId || ''),
    body.status as ClientApprovalStatus,
    {
      expectedRowVersionHex: body.rowVersionHex,
      reason: body.reason,
    }
  );
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  broadcastDataChanged({
    entityType: 'registered_clients',
    entityId: result.client.clientId,
    action: 'update',
    actorName: req.mizanUser.fullName,
  });
  res.json({ ok: true, client: result.client });
});

// ==================== Idempotent Offline Queue Sync & Catalog ====================

async function requireApprovedClient(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const registry = getActiveClientRegistry();
  if (!registry) {
    res.status(503).json({ ok: false, error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const clientId = String(
    req.headers['x-mizan-client-id'] || req.body?.clientId || req.query?.clientId || ''
  ).trim();
  if (!clientId) {
    res.status(400).json({ ok: false, error: 'شناسه کلاینت ارسال نشده است.' });
    return;
  }
  const approval = await registry.isClientApproved(clientId);
  if (!approval.approved) {
    res.status(403).json({
      ok: false,
      code: approval.status === 'pending' ? 'CLIENT_PENDING_APPROVAL' : 'CLIENT_NOT_APPROVED',
      error: approval.reason || 'این کلاینت توسط مدیر تأیید نشده است.',
    });
    return;
  }
  next();
}

app.get('/api/sync/catalog', requireMizanAuth, requireApprovedClient, async (_req, res) => {
  const processor = getActiveSyncProcessor();
  if (!processor) {
    res.status(503).json({ ok: false, error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const snapshot = await processor.getCatalogSnapshot();
  res.json({ ok: true, ...snapshot });
});

app.post('/api/sync/operation', requireMizanAuth, requireApprovedClient, async (req: AuthedRequest, res) => {
  const processor = getActiveSyncProcessor();
  if (!processor || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const receipt = await processor.processOne(req.mizanUser, (req.body || {}) as Partial<SyncOperationInput>);
  if (receipt.status === 'committed') {
    broadcastDataChanged({
      entityType: receipt.entityType || 'document',
      entityId: receipt.entityId,
      action: 'sync',
      officialNumber: receipt.officialNumber,
      actorName: req.mizanUser.fullName,
    });
  }
  const statusCode =
    receipt.status === 'committed' || receipt.status === 'duplicate'
      ? 200
      : receipt.errorCode === 'DB_ERROR'
        ? 503
        : 409;
  res.status(statusCode).json({ ok: receipt.status !== 'rejected', receipt });
});

app.post('/api/sync/batch', requireMizanAuth, requireApprovedClient, async (req: AuthedRequest, res) => {
  const processor = getActiveSyncProcessor();
  if (!processor || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const ops = Array.isArray(req.body?.operations)
    ? (req.body.operations as Array<Partial<SyncOperationInput>>)
    : [];
  const receipts = await processor.processBatch(req.mizanUser, ops);
  const committed = receipts.filter((r) => r.status === 'committed');
  for (const r of committed) {
    broadcastDataChanged({
      entityType: r.entityType || 'document',
      entityId: r.entityId,
      action: 'sync',
      officialNumber: r.officialNumber,
      actorName: req.mizanUser.fullName,
    });
  }
  res.json({ ok: true, receipts });
});

app.post('/api/sync/rejected/delete-audit', requireMizanAuth, requireMizanAdmin, async (req: AuthedRequest, res) => {
  const processor = getActiveSyncProcessor();
  if (!processor || !req.mizanUser) {
    res.status(503).json({ ok: false, error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const body = (req.body || {}) as {
    operationId?: string;
    clientId?: string;
    tempNumber?: string;
    opType?: string;
    rejectionReason?: string;
  };
  const result = await processor.deleteRejectedWithAudit(req.mizanUser, {
    operationId: String(body.operationId || ''),
    clientId: String(body.clientId || ''),
    tempNumber: body.tempNumber,
    opType: String(body.opType || 'unknown'),
    rejectionReason: body.rejectionReason,
  });
  res.status(result.ok ? 200 : result.status).json(result);
});

// ==================== Atomic Document Commit Pipeline (8 Real Steps) ====================

app.get('/api/documents/commit-status/:operationId', requireMizanAuth, async (req: AuthedRequest, res) => {
  const service = getActiveDocumentCommitService();
  if (!service) {
    res.status(503).json({
      ok: false,
      found: false,
      status: 'not_found',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const operationId = String(req.params.operationId || '').trim();
  if (!operationId || operationId.length > 120) {
    res.status(400).json({ ok: false, error: 'شناسه عملیات نامعتبر است.' });
    return;
  }
  try {
    const statusResult = await service.getCommitStatus(operationId);
    res.json({ ok: true, ...statusResult });
  } catch (err) {
    res.status(503).json({
      ok: false,
      found: false,
      error: err instanceof Error ? err.message : 'خطا در بررسی وضعیت ثبت سند در SQL Server.',
    });
  }
});

app.post('/api/documents/commit', requireMizanAuth, async (req: AuthedRequest, res) => {
  const service = getActiveDocumentCommitService();
  if (!service || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      status: 'failed',
      rolledBack: false,
      numbersFinalized: false,
      errorCode: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }

  // Enforce RBAC for sale/purchase invoices
  const rawBody = (req.body || {}) as Partial<DocumentCommitInput>;
  const docType = String(rawBody.docType || '');
  if (docType === 'sale_invoice' && !hasPermission(req.mizanUser, 'sales_create') && !req.mizanUser.isAdmin) {
    res.status(403).json({ ok: false, status: 'failed', rolledBack: false, numbersFinalized: false, error: 'مجوز ثبت فاکتور فروش را ندارید.' });
    return;
  }
  if (docType === 'purchase_invoice' && !hasPermission(req.mizanUser, 'purchases_create') && !req.mizanUser.isAdmin) {
    res.status(403).json({ ok: false, status: 'failed', rolledBack: false, numbersFinalized: false, error: 'مجوز ثبت فاکتور خرید را ندارید.' });
    return;
  }

  // If client header is supplied, verify approval status in server registry
  const clientId = String(req.headers['x-mizan-client-id'] || rawBody.clientId || '').trim();
  if (clientId) {
    const registry = getActiveClientRegistry();
    if (registry) {
      const approval = await registry.isClientApproved(clientId);
      if (!approval.approved) {
        res.status(403).json({
          ok: false,
          status: 'failed',
          rolledBack: false,
          numbersFinalized: false,
          errorCode: approval.status === 'pending' ? 'CLIENT_PENDING_APPROVAL' : 'CLIENT_NOT_APPROVED',
          error: approval.reason || 'این کلاینت هنوز توسط مدیر تأیید نشده است.',
        });
        return;
      }
    }
  }

  const result = await service.commitDocument(req.mizanUser, rawBody);
  if (result.ok && result.status === 'committed' && result.verified) {
    broadcastDataChanged({
      entityType: result.verified.invoiceId
        ? 'invoice'
        : result.verified.journalVoucherId
          ? 'journal_voucher'
          : 'document',
      entityId: result.verified.invoiceId || result.verified.journalVoucherId,
      action: 'create',
      officialNumber:
        result.verified.invoiceNumber ||
        result.verified.inventoryVoucherNumber ||
        result.verified.journalVoucherNumber,
      actorName: req.mizanUser.fullName,
    });
  } else if (!result.ok) {
    const structured =
      result.structuredError ??
      classifyAndBuildMizanError(result.error || 'خطای ثبت سند', {
        userId: req.mizanUser.id,
        userName: req.mizanUser.fullName,
        clientId: clientId || undefined,
        documentId: result.operationId || undefined,
        operationId: result.operationId || undefined,
        errorCodeHint: result.errorCode,
      });
    void errorLogService.recordError(structured, 'server').catch(() => {});
  }

  const httpStatus = result.ok
    ? 200
    : result.errorCode === 'INVALID_OPERATION_ID' ||
        result.errorCode === 'INVALID_DOC_TYPE' ||
        result.errorCode === 'MISSING_CONTACT' ||
        result.errorCode === 'EMPTY_ITEMS' ||
        result.errorCode === 'INVALID_ITEM' ||
        result.errorCode === 'INVALID_JOURNAL' ||
        result.errorCode === 'UNBALANCED_JOURNAL'
      ? 400
      : 409;
  res.status(httpStatus).json(result);
});

app.post('/api/documents/reverse-journal', requireMizanAuth, async (req: AuthedRequest, res) => {
  const reversalService = getActiveDocumentReversalService();
  if (!reversalService || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const result = await reversalService.reverseJournalVoucher(
    {
      user: req.mizanUser,
      clientId: String(req.headers['x-mizan-client-id'] || body.clientId || '').trim() || undefined,
      ipAddress: extractClientIpFromReq(req),
      correlationId: String(body.correlationId || crypto.randomUUID()).trim().slice(0, 120),
    },
    {
      originalVoucherId: String(body.originalVoucherId || ''),
      reason: String(body.reason || ''),
      reversalDate: body.reversalDate ? String(body.reversalDate) : undefined,
      hasAuthorizedPeriodOverride: Boolean(req.mizanUser.isAdmin && body.hasAuthorizedPeriodOverride),
      overrideAuditId: body.overrideAuditId ? String(body.overrideAuditId) : undefined,
    }
  );
  if (result.ok) {
    broadcastDataChanged({
      entityType: 'journal_voucher',
      entityId: result.newJournalVoucherId,
      action: 'create',
      officialNumber: result.newJournalVoucherNumber,
      actorName: req.mizanUser.fullName,
    });
  }
  res.status(result.status).json(result);
});

app.post('/api/documents/adjust-journal', requireMizanAuth, async (req: AuthedRequest, res) => {
  const reversalService = getActiveDocumentReversalService();
  if (!reversalService || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const rawLines = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : [];
  const result = await reversalService.adjustJournalVoucher(
    {
      user: req.mizanUser,
      clientId: String(req.headers['x-mizan-client-id'] || body.clientId || '').trim() || undefined,
      ipAddress: extractClientIpFromReq(req),
      correlationId: String(body.correlationId || crypto.randomUUID()).trim().slice(0, 120),
    },
    {
      originalVoucherId: String(body.originalVoucherId || ''),
      reason: String(body.reason || ''),
      adjustmentDate: body.adjustmentDate ? String(body.adjustmentDate) : undefined,
      lines: rawLines.map((l) => ({
        accountCode: String(l.accountCode || ''),
        accountName: String(l.accountName || ''),
        debit: String(l.debit ?? '0'),
        credit: String(l.credit ?? '0'),
        description: l.description ? String(l.description) : undefined,
      })),
      hasAuthorizedPeriodOverride: Boolean(req.mizanUser.isAdmin && body.hasAuthorizedPeriodOverride),
      overrideAuditId: body.overrideAuditId ? String(body.overrideAuditId) : undefined,
    }
  );
  if (result.ok) {
    broadcastDataChanged({
      entityType: 'journal_voucher',
      entityId: result.newJournalVoucherId,
      action: 'create',
      officialNumber: result.newJournalVoucherNumber,
      actorName: req.mizanUser.fullName,
    });
  }
  res.status(result.status).json(result);
});

app.post('/api/documents/reverse-invoice', requireMizanAuth, async (req: AuthedRequest, res) => {
  const reversalService = getActiveDocumentReversalService();
  if (!reversalService || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const result = await reversalService.reverseInvoice(
    {
      user: req.mizanUser,
      clientId: String(req.headers['x-mizan-client-id'] || body.clientId || '').trim() || undefined,
      ipAddress: extractClientIpFromReq(req),
      correlationId: String(body.correlationId || crypto.randomUUID()).trim().slice(0, 120),
    },
    {
      originalInvoiceId: String(body.originalInvoiceId || ''),
      reason: String(body.reason || ''),
      reversalDate: body.reversalDate ? String(body.reversalDate) : undefined,
      hasAuthorizedPeriodOverride: Boolean(req.mizanUser.isAdmin && body.hasAuthorizedPeriodOverride),
      overrideAuditId: body.overrideAuditId ? String(body.overrideAuditId) : undefined,
    }
  );
  if (result.ok) {
    broadcastDataChanged({
      entityType: 'invoice',
      entityId: result.newDocumentId,
      action: 'create',
      officialNumber: result.newDocumentNumber,
      actorName: req.mizanUser.fullName,
    });
  }
  res.status(result.status).json(result);
});

// ==================== Enterprise Governance (Fiscal Periods, Tax Rules, Audit Chain, Multi-Company) ====================

app.get('/api/governance/overview', requireMizanAuth, async (req: AuthedRequest, res) => {
  const svc = getActiveGovernanceService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const overview = await svc.getOverview(req.mizanUser);
    res.json(overview);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در دریافت اطلاعات حاکمیتی.' });
  }
});

app.post('/api/governance/fiscal-periods', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveGovernanceService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const result = await svc.createFiscalPeriod(req.mizanUser, {
    code: body.code ? String(body.code) : undefined,
    title: body.title ? String(body.title) : undefined,
    startDate: body.startDate ? String(body.startDate) : undefined,
    endDate: body.endDate ? String(body.endDate) : undefined,
  });
  res.status(result.ok ? 201 : result.status).json(result);
});

app.post('/api/governance/fiscal-periods/:id/status', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveGovernanceService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const result = await svc.transitionFiscalPeriodStatus(req.mizanUser, {
    id: String(req.params.id || ''),
    targetStatus: body.targetStatus ? String(body.targetStatus) : undefined,
    reason: body.reason ? String(body.reason) : undefined,
  });
  res.status(result.ok ? 200 : result.status).json(result);
});

app.post('/api/governance/tax-rules', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveGovernanceService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const result = await svc.createTaxRule(req.mizanUser, {
    ruleCode: body.ruleCode ? String(body.ruleCode) : undefined,
    effectiveFrom: body.effectiveFrom ? String(body.effectiveFrom) : undefined,
    effectiveTo: body.effectiveTo ? String(body.effectiveTo) : undefined,
    vatPercent: body.vatPercent !== undefined ? String(body.vatPercent) : undefined,
    verifiedByAdmin: Boolean(body.verifiedByAdmin),
    referenceNote: body.referenceNote ? String(body.referenceNote) : undefined,
  });
  res.status(result.ok ? 201 : result.status).json(result);
});

app.get('/api/governance/audit-chain/verify', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveGovernanceService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const limit = Number(req.query.limit) || 500;
  try {
    const result = await svc.verifyAuditLogChain(req.mizanUser, limit);
    res.status(result.status).json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در راستی‌آزمایی زنجیره ممیزی.' });
  }
});

app.post('/api/governance/companies/preview', requireMizanAdmin, (req: AuthedRequest, res) => {
  if (!req.mizanUser) {
    res.status(401).json({ ok: false, error: 'نیاز به ورود به سیستم است.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const svc = getActiveGovernanceService() ?? new GovernanceService({
    listFiscalPeriods: async () => [],
    createFiscalPeriodTx: async () => ({ ok: false, status: 503, code: 'SQL_UNAVAILABLE', error: 'offline' }),
    transitionFiscalPeriodStatusTx: async () => ({ ok: false, status: 503, code: 'SQL_UNAVAILABLE', error: 'offline' }),
    listTaxRules: async () => [],
    createTaxRuleTx: async () => ({ ok: false, status: 503, code: 'SQL_UNAVAILABLE', error: 'offline' }),
    loadChainedAuditRecords: async () => [],
  });
  const result = svc.previewCompanyProvisioning(req.mizanUser, {
    companyCode: body.companyCode ? String(body.companyCode) : undefined,
    companyName: body.companyName ? String(body.companyName) : undefined,
    isSandbox: Boolean(body.isSandbox),
    serverHost: body.serverHost ? String(body.serverHost) : undefined,
    port: Number(body.port) || 1433,
    sqlUsername: body.sqlUsername ? String(body.sqlUsername) : undefined,
    sqlPassword: body.sqlPassword ? String(body.sqlPassword) : undefined,
    encryptTls: Boolean(body.encryptTls),
    trustServerCert: body.trustServerCert !== false,
  });
  res.status(result.status).json(result);
});

app.get('/api/governance/companies', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveCompanyProvisioningService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
      companies: [],
    });
    return;
  }
  try {
    const result = await svc.listCompanies(req.mizanUser);
    res.status(result.status).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در دریافت فهرست شرکت‌های ثبت‌شده.',
      companies: [],
    });
  }
});

app.post('/api/governance/companies/provision', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveCompanyProvisioningService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  try {
    const result = await svc.provisionCompany(req.mizanUser, {
      companyCode: body.companyCode ? String(body.companyCode) : undefined,
      companyName: body.companyName ? String(body.companyName) : undefined,
      nationalId: body.nationalId ? String(body.nationalId) : undefined,
      economicCode: body.economicCode ? String(body.economicCode) : undefined,
      baseCurrency: body.baseCurrency ? String(body.baseCurrency) : undefined,
      isSandbox: Boolean(body.isSandbox),
      serverHost: body.serverHost ? String(body.serverHost) : undefined,
      instanceName: body.instanceName ? String(body.instanceName) : undefined,
      port: Number(body.port) || 1433,
      sqlUsername: body.sqlUsername ? String(body.sqlUsername) : undefined,
      sqlPassword: body.sqlPassword ? String(body.sqlPassword) : undefined,
      encryptTls: Boolean(body.encryptTls),
      trustServerCert: body.trustServerCert !== false,
      runPhysicalProvision: Boolean(body.runPhysicalProvision),
    });
    res.status(result.ok ? 201 : result.status).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در ثبت دیتابیس مستقل شرکت.',
    });
  }
});

app.post('/api/governance/companies/:companyId/status', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveCompanyProvisioningService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  try {
    const result = await svc.setCompanyActiveStatus(req.mizanUser, {
      companyId: String(req.params.companyId || ''),
      isActive: Boolean(body.isActive),
      reason: body.reason ? String(body.reason) : undefined,
    });
    res.status(result.ok ? 200 : result.status).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در تغییر وضعیت شرکت.',
    });
  }
});

function canAccessExactReports(user: PublicUserDto): boolean {
  return (
    user.isAdmin ||
    hasPermission(user, 'reports_profit') ||
    hasPermission(user, 'accounting_coding') ||
    hasPermission(user, 'settings_manage')
  );
}

app.get('/api/reports/exact-financial-summary', requireMizanAuth, async (req: AuthedRequest, res) => {
  const svc = getActiveExactReportsService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  if (!canAccessExactReports(req.mizanUser)) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN',
      error: 'شما مجوز دسترسی به گزارش‌های دقیق حسابداری و مالی را ندارید.',
    });
    return;
  }
  try {
    const report = await svc.buildExactFinancialSummary({
      dateFrom: typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : undefined,
    });
    res.json(report);
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در محاسبه گزارش‌های دقیق مالی.',
    });
  }
});

// ==================== Centralized Report Engine (PROMPT 04) ====================

app.get('/api/reports/engine/registry', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser) {
    res.status(401).json({ ok: false, code: 'UNAUTHENTICATED', error: 'ابتدا وارد حساب کاربری شوید.', reports: [] });
    return;
  }
  const reports = reportEngine.listAccessibleReports(req.mizanUser);
  res.json({ ok: true, total: reports.length, reports });
});

app.post('/api/reports/engine/:reportId/execute', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser) {
    res.status(401).json({ ok: false, code: 'UNAUTHENTICATED', error: 'ابتدا وارد حساب کاربری شوید.' });
    return;
  }
  const result = await reportEngine.execute(
    req.mizanUser,
    String(req.params.reportId || ''),
    req.body && typeof req.body === 'object' ? req.body : {}
  );
  if (!result.ok) {
    res.status(result.status).json(result);
    return;
  }
  res.json(result);
});

// ==================== Centralized Accounting Posting Engine (PROMPT 05) ====================

const ALLOWED_SOURCE_MODULES = new Set<SourceModule>([
  'purchases',
  'sales',
  'receipts',
  'payments',
  'contacts',
  'inventory',
]);

const ALLOWED_POSTING_STATUSES = new Set<PostingStatus>([
  'unposted',
  'pending_posting',
  'posted',
  'failed',
  'reversed',
]);

function canManageAccountingPosting(user: PublicUserDto): boolean {
  return (
    user.isAdmin ||
    hasPermission(user, 'accounting_coding') ||
    hasPermission(user, 'reports_profit')
  );
}

app.post('/api/accounting/posting/preview', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN',
      error: 'مجوز پیش‌نمایش سند حسابداری مرکزی را ندارید.',
    });
    return;
  }
  const body = req.body;
  if (!body || typeof body !== 'object' || !ALLOWED_SOURCE_MODULES.has(body.sourceModule)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_SOURCE_MODULE',
      error: 'ماژول مبدأ سند نامعتبر است.',
    });
    return;
  }
  if (!body.sourceDocumentId || typeof body.sourceDocumentId !== 'string') {
    res.status(400).json({
      ok: false,
      code: 'MISSING_DOCUMENT_ID',
      error: 'شناسه سند مبدأ الزامی است.',
    });
    return;
  }
  try {
    const entry = accountingPostingEngine.preview(body);
    res.json({ ok: true, entry });
  } catch (err) {
    res.status(400).json({
      ok: false,
      code: 'PREVIEW_VALIDATION_ERROR',
      error: err instanceof Error ? err.message : 'خطا در تولید پیش‌نمایش سند حسابداری.',
    });
  }
});

app.post('/api/accounting/posting/execute', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN',
      error: 'مجوز ثبت سند حسابداری مرکزی را ندارید.',
    });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const body = req.body;
  if (!body || typeof body !== 'object' || !ALLOWED_SOURCE_MODULES.has(body.sourceModule)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_SOURCE_MODULE',
      error: 'ماژول مبدأ سند نامعتبر است.',
    });
    return;
  }
  if (!body.sourceDocumentId || typeof body.sourceDocumentId !== 'string') {
    res.status(400).json({
      ok: false,
      code: 'MISSING_DOCUMENT_ID',
      error: 'شناسه سند مبدأ الزامی است.',
    });
    return;
  }
  if (!body.postingDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.postingDate))) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_POSTING_DATE',
      error: 'تاریخ ثبت سند باید با قالب YYYY-MM-DD ارسال شود.',
    });
    return;
  }

  try {
    const result = await accountingPostingEngine.post({
      ...body,
      actorUserId: req.mizanUser.id,
      actorName: req.mizanUser.fullName,
    });
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'ACCOUNTING_POSTING_ERROR',
      error: err instanceof Error ? err.message : 'خطا در اجرای ثبت سند حسابداری مرکزی.',
    });
  }
});

app.post('/api/accounting/posting/reverse', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN',
      error: 'مجوز برگشت (معکوس‌سازی) سند حسابداری مرکزی را ندارید.',
    });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
    });
    return;
  }
  const body = req.body;
  if (!body || typeof body !== 'object' || !ALLOWED_SOURCE_MODULES.has(body.sourceModule)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_SOURCE_MODULE',
      error: 'ماژول مبدأ سند نامعتبر است.',
    });
    return;
  }
  if (!body.sourceDocumentId || typeof body.sourceDocumentId !== 'string') {
    res.status(400).json({
      ok: false,
      code: 'MISSING_DOCUMENT_ID',
      error: 'شناسه سند مبدأ الزامی است.',
    });
    return;
  }
  if (!body.reversalDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.reversalDate))) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_REVERSAL_DATE',
      error: 'تاریخ سند معکوس باید با قالب YYYY-MM-DD ارسال شود.',
    });
    return;
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason) {
    res.status(400).json({
      ok: false,
      code: 'MISSING_REASON',
      error: 'ثبت دلیل برگشت سند الزامی است.',
    });
    return;
  }

  try {
    const headerCompanyId = typeof req.headers['x-mizan-company-id'] === 'string' ? req.headers['x-mizan-company-id'].trim() : '';
    const expectedCompanyId = typeof body.companyId === 'string' && body.companyId.trim() ? body.companyId.trim() : headerCompanyId || null;
    const result = await accountingPostingEngine.reverse({
      sourceModule: body.sourceModule,
      sourceDocumentId: body.sourceDocumentId,
      ruleVersion: typeof body.ruleVersion === 'string' ? body.ruleVersion : undefined,
      reversalDate: String(body.reversalDate),
      reason,
      expectedCompanyId,
      actorUserId: req.mizanUser.id,
      actorName: req.mizanUser.fullName,
    });
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(400).json({
      ok: false,
      code: 'ACCOUNTING_REVERSE_ERROR',
      error: err instanceof Error ? err.message : 'خطا در برگشت سند حسابداری مرکزی.',
    });
  }
});

app.get('/api/accounting/source-references', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN',
      error: 'مجوز مشاهده جدول کنترل ارجاعات حسابداری را ندارید.',
      items: [],
    });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({
      ok: false,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال SQL Server برقرار نیست.',
      items: [],
    });
    return;
  }

  const rawModule = typeof req.query.sourceModule === 'string' ? req.query.sourceModule.trim() : '';
  const rawStatus = typeof req.query.postingStatus === 'string' ? req.query.postingStatus.trim() : '';
  const rawLimit = Number(req.query.limit ?? 100);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500) : 100;

  if (rawModule && !ALLOWED_SOURCE_MODULES.has(rawModule as SourceModule)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_SOURCE_MODULE',
      error: 'فیلتر ماژول نامعتبر است.',
      items: [],
    });
    return;
  }
  if (rawStatus && !ALLOWED_POSTING_STATUSES.has(rawStatus as PostingStatus)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_POSTING_STATUS',
      error: 'فیلتر وضعیت ثبت حسابداری نامعتبر است.',
      items: [],
    });
    return;
  }

  try {
    const headerCompanyId = typeof req.headers['x-mizan-company-id'] === 'string' ? req.headers['x-mizan-company-id'].trim() : '';
    const rawCompany = typeof req.query.companyId === 'string' && req.query.companyId.trim() ? req.query.companyId.trim() : headerCompanyId;
    const items = await accountingPostingEngine.listSourceReferences({
      sourceModule: rawModule ? (rawModule as SourceModule) : undefined,
      postingStatus: rawStatus ? (rawStatus as PostingStatus) : undefined,
      companyId: rawCompany || undefined,
      limit,
    });
    res.json({ ok: true, total: items.length, items });
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'SOURCE_REFERENCES_ERROR',
      error: err instanceof Error ? err.message : 'خطا در بازیابی ارجاعات حسابداری.',
      items: [],
    });
  }
});

// ==================== Accounting Configuration Management Panel (PROMPT 07) ====================

app.get('/api/accounting/config/general', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز دسترسی به تنظیمات موتور حسابداری را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const companyId = typeof req.query.companyId === 'string' && req.query.companyId.trim() ? req.query.companyId.trim() : 'default';
    const branchId = typeof req.query.branchId === 'string' && req.query.branchId.trim() ? req.query.branchId.trim() : 'default';
    const config = await accountingConfigService.getGeneralConfig(companyId, branchId);
    res.json({ ok: true, config });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در بازیابی تنظیمات عمومی.' });
  }
});

app.put('/api/accounting/config/general', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز ویرایش تنظیمات موتور حسابداری را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const saved = await accountingConfigService.saveGeneralConfig(req.body, req.mizanUser.fullName);
    res.json({ ok: true, config: saved });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات عمومی.' });
  }
});

app.get('/api/accounting/config/accounts', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده کدینگ حسابداری را ندارید.', accounts: [] });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.', accounts: [] });
    return;
  }
  try {
    const accounts = await accountingConfigService.listAccounts();
    res.json({ ok: true, accounts });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در بازیابی حساب‌ها.', accounts: [] });
  }
});

app.post('/api/accounting/config/accounts', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز ایجاد حساب جدید را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const { code, name, level, category, nature, parentId, isActive, description } = req.body ?? {};
    if (!code || !name) {
      res.status(400).json({ ok: false, error: 'کد و نام حساب الزامی است.' });
      return;
    }
    const created = await accountingConfigService.createAccount(
      { code: String(code), name: String(name), level: Number(level || 1), category: String(category || 'asset'), nature: String(nature || 'both'), parentId: parentId || null, isActive: isActive !== false, description: description ? String(description) : '' },
      req.mizanUser.fullName
    );
    res.json({ ok: true, account: created });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در ایجاد حساب.' });
  }
});

app.put('/api/accounting/config/accounts/:id', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز ویرایش حساب را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const { name, nature, description } = req.body ?? {};
    if (!name) {
      res.status(400).json({ ok: false, error: 'نام حساب الزامی است.' });
      return;
    }
    await accountingConfigService.updateAccount(String(req.params.id), { name: String(name), nature: nature ? String(nature) : undefined, description: description ? String(description) : '' }, req.mizanUser.fullName);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در ویرایش حساب.' });
  }
});

app.post('/api/accounting/config/accounts/:id/toggle', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز تغییر وضعیت حساب را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const { isActive, reason } = req.body ?? {};
    await accountingConfigService.toggleAccountActive(String(req.params.id), Boolean(isActive), String(reason || ''), req.mizanUser.fullName);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در تغییر وضعیت حساب.' });
  }
});

app.get('/api/accounting/config/rules', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده الگوهای عملیات را ندارید.', rules: [] });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.json({ ok: true, offlineFallback: true, rules: buildDefaultOperationRules() });
    return;
  }
  try {
    const rules = await accountingConfigService.listOperationRules();
    res.json({ ok: true, offlineFallback: false, rules: rules.length ? rules : buildDefaultOperationRules() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در بازیابی الگوهای عملیات.', rules: [] });
  }
});

app.post('/api/accounting/config/rules', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز ذخیره الگوهای عملیات را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست؛ برای ذخیره دائمی الگو باید به دیتابیس متصل شوید.' });
    return;
  }
  try {
    const saved = await accountingConfigService.saveOperationRule(req.body, req.mizanUser.fullName);
    res.json({ ok: true, rule: saved });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در ذخیره الگوی عملیات.' });
  }
});

app.post('/api/accounting/config/rules/validate', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز تست و اعتبارسنجی الگو را ندارید.' });
    return;
  }
  try {
    const { rule, accounts: clientAccounts, existingRules: clientRules } = req.body ?? {};
    const pool = getActiveSqlPool();
    const accounts = pool ? await accountingConfigService.listAccounts().catch(() => clientAccounts || []) : (clientAccounts || []);
    const existingRules = pool ? await accountingConfigService.listOperationRules().catch(() => clientRules || []) : (clientRules || []);
    const report = validateOperationRuleBeforeActivation({ rule, existingRules, accounts });
    res.json({ ok: true, report });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در اعتبارسنجی الگو.' });
  }
});

app.post('/api/accounting/config/rules/preview', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز پیش‌نمایش الگوی سند را ندارید.' });
    return;
  }
  try {
    const { rule, vars, accounts } = req.body ?? {};
    const accMap = new Map<string, { name: string; isActive: boolean }>(
      Array.isArray(accounts)
        ? accounts.map((a: { code: string; name: string; isActive?: boolean }) => [String(a.code), { name: String(a.name), isActive: a.isActive !== false }])
        : []
    );
    const preview = previewOperationRule({ rule, vars, accountsByCode: accMap });
    res.json({ ok: true, preview });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در پیش‌نمایش الگو.' });
  }
});

app.get('/api/accounting/config/versions', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده تاریخچه نسخه‌ها را ندارید.', versions: [] });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.', versions: [] });
    return;
  }
  try {
    const versions = await accountingConfigService.listVersions(Number(req.query.limit ?? 100));
    res.json({ ok: true, versions });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در بازیابی نسخه‌ها.', versions: [] });
  }
});

app.get('/api/accounting/config/status-dashboard', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده داشبورد وضعیت موتور حسابداری را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const dashboard = await accountingConfigService.getStatusDashboard();
    res.json({ ok: true, dashboard });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در محاسبه آمار داشبورد وضعیت.' });
  }
});

// ==================== Production Readiness & Finalization (PROMPT 08) ====================

app.get('/api/accounting/readiness/modules', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده وضعیت یکپارچگی ماژول‌ها را ندارید.' });
    return;
  }
  const modules = getModuleIntegrationMatrix();
  res.json({
    ok: true,
    allConnected: modules.every((m) => m.connectedToCentralEngine),
    total: modules.length,
    modules,
  });
});

app.post('/api/accounting/readiness/reconcile-controls', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز اجرای کنترل حساب‌های کنترلی را ندارید.' });
    return;
  }
  try {
    const report = reconcileAllControlAccounts(req.body ?? {});
    res.json({ ok: true, report });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در مغایرت‌گیری حساب‌های کنترلی.' });
  }
});

app.post('/api/accounting/readiness/period-closing-preview', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز پیش‌نمایش سند اختتامیه و افتتاحیه را ندارید.' });
    return;
  }
  try {
    const result = buildFiscalPeriodClosingAndOpening(req.body);
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در محاسبه اسناد اختتامیه و افتتاحیه.' });
  }
});

app.post('/api/accounting/readiness/ledgers', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده دفاتر و صورت‌های مالی را ندارید.' });
    return;
  }
  try {
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const ledgers = buildLedgerReportsFromPosted(entries);
    res.json({ ok: true, ...ledgers });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در تولید دفاتر و صورت‌های مالی.' });
  }
});

// ==================== Advanced Accounting Control & Audit (PROMPT 09) ====================

function canApproveFinancialControls(user: PublicUserDto): boolean {
  return user.isAdmin || hasPermission(user, 'reports_profit');
}

app.post('/api/accounting/control/simulate', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز اجرای شبیه‌ساز سند حسابداری را ندارید.' });
    return;
  }
  try {
    const body = req.body ?? {};
    if (!body.sourceModule || !ALLOWED_SOURCE_MODULES.has(body.sourceModule)) {
      res.status(400).json({ ok: false, error: 'ماژول عملیاتی نامعتبر است.' });
      return;
    }
    const accountsArr = Array.isArray(body.accounts) ? body.accounts : [];
    const lookup = new Map<string, { name: string; isActive: boolean }>(
      accountsArr.map((a: { code: string; name: string; isActive?: boolean }) => [
        String(a.code),
        { name: String(a.name), isActive: a.isActive !== false },
      ])
    );
    const result = simulateAccountingPosting(body, lookup.size > 0 ? lookup : undefined);
    res.status(result.ok ? 200 : 400).json({ ok: result.ok, result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در شبیه‌سازی سند.' });
  }
});

app.post('/api/accounting/control/simulate/compare', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مقایسه روش‌های حسابداری را ندارید.' });
    return;
  }
  try {
    const body = req.body ?? {};
    if (!body.sourceModule || !ALLOWED_SOURCE_MODULES.has(body.sourceModule)) {
      res.status(400).json({ ok: false, error: 'ماژول عملیاتی نامعتبر است.' });
      return;
    }
    const accountsArr = Array.isArray(body.accounts) ? body.accounts : [];
    const lookup = new Map<string, { name: string; isActive: boolean }>(
      accountsArr.map((a: { code: string; name: string; isActive?: boolean }) => [
        String(a.code),
        { name: String(a.name), isActive: a.isActive !== false },
      ])
    );
    const comparison = compareSimulationMethods(body, lookup.size > 0 ? lookup : undefined);
    res.json({ ok: true, comparison });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در مقایسه روش‌های موجودی.' });
  }
});

app.get('/api/accounting/control/scenarios', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده سناریوهای آزمایشی را ندارید.', scenarios: [] });
    return;
  }
  if (!getActiveSqlPool()) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.', scenarios: [] });
    return;
  }
  try {
    const scenarios = await advancedControlStore.listScenarios(Number(req.query.limit ?? 50));
    res.json({ ok: true, scenarios });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در بازیابی سناریوها.', scenarios: [] });
  }
});

app.post('/api/accounting/control/scenarios', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز ذخیره سناریوی آزمایشی را ندارید.' });
    return;
  }
  if (!getActiveSqlPool()) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  try {
    const body = req.body ?? {};
    const title = String(body.title || '').trim();
    if (!title || !body.input || !body.result) {
      res.status(400).json({ ok: false, error: 'عنوان، ورودی و خروجی شبیه‌سازی برای ذخیره سناریو الزامی است.' });
      return;
    }
    const scenario: SavedSimulationScenario = {
      id: `SIMSC-${crypto.randomUUID().slice(0, 8)}`,
      companyId: String(body.input.companyId || 'default'),
      branchId: String(body.input.branchId || 'default'),
      fiscalPeriodId: body.input.fiscalPeriodId ? String(body.input.fiscalPeriodId) : null,
      title,
      sourceModule: body.input.sourceModule,
      operationCode: String(body.input.operation || 'unknown'),
      inventoryMethod: body.input.inventoryMethod === 'periodic' ? 'periodic' : 'perpetual',
      costingMethod: body.input.costingMethod || 'weighted_avg',
      input: body.input,
      result: body.result,
      ruleVersion: String(body.result.ruleVersion || 'unknown'),
      createdBy: req.mizanUser.fullName,
      createdAt: new Date().toISOString(),
    };
    const saved = await advancedControlStore.saveScenario(scenario);
    res.json({ ok: true, scenario: saved });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در ذخیره سناریو.' });
  }
});

app.get('/api/accounting/control/rule-versions', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده نسخه‌های قوانین را ندارید.' });
    return;
  }
  const companyId = typeof req.query.companyId === 'string' && req.query.companyId.trim() ? req.query.companyId.trim() : undefined;
  const ruleCode = typeof req.query.ruleCode === 'string' && req.query.ruleCode.trim() ? req.query.ruleCode.trim() : undefined;
  const versions = ruleVersioningManager.list(companyId, ruleCode);
  const history = ruleVersioningManager.buildChangeHistoryReport(companyId);
  res.json({ ok: true, versions, history });
});

app.post('/api/accounting/control/rule-versions/diff', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مقایسه نسخه‌های قانون را ندارید.' });
    return;
  }
  const { previousVersion, nextVersion } = req.body ?? {};
  if (!nextVersion) {
    res.status(400).json({ ok: false, error: 'نسخه جدید برای مقایسه الزامی است.' });
    return;
  }
  const diff = diffRuleVersions(previousVersion ?? null, nextVersion);
  res.json({ ok: true, diff });
});

app.post('/api/accounting/control/rule-versions', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز ایجاد نسخه جدید قانون را ندارید.' });
    return;
  }
  const body = req.body ?? {};
  const result = ruleVersioningManager.createNewVersion({
    ...body,
    createdBy: req.mizanUser.fullName,
    approverIsFinancialManager: canApproveFinancialControls(req.mizanUser),
    approvedBy: canApproveFinancialControls(req.mizanUser) ? req.mizanUser.fullName : undefined,
    accounts: Array.isArray(body.accounts) ? body.accounts : [],
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/accounting/control/rule-versions/:id/approve', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canApproveFinancialControls(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'تأیید و فعال‌سازی نسخه قانون نیازمند مجوز مدیر مالی است.' });
    return;
  }
  const result = ruleVersioningManager.approveVersion({
    ruleId: String(req.params.id),
    approvedBy: req.mizanUser.fullName,
    isFinancialManager: true,
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/accounting/control/rule-versions/:id/rollback', requireMizanAuth, (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canApproveFinancialControls(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'بازگردانی نسخه قانون نیازمند مجوز مدیر مالی است.' });
    return;
  }
  const body = req.body ?? {};
  const result = ruleVersioningManager.rollbackToVersion({
    targetVersionId: String(req.params.id),
    effectiveFrom: String(body.effectiveFrom || new Date().toISOString().slice(0, 10)),
    reason: String(body.reason || 'بازگردانی کنترل‌شده به نسخه پیشین'),
    actorName: req.mizanUser.fullName,
    isFinancialManager: true,
    accounts: Array.isArray(body.accounts) ? body.accounts : [],
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/accounting/control/reconcile/run', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز اجرای مغایرت‌گیری را ندارید.' });
    return;
  }
  try {
    const results = runAdvancedReconciliation(req.body ?? {});
    const memSaved = reconciliationManager.recordBatch(results);
    let persisted = false;
    let sqlStats: { inserted: number; duplicates: number } | null = null;
    if (getActiveSqlPool()) {
      sqlStats = await advancedControlStore.saveReconciliationResults(results).catch(() => null);
      persisted = Boolean(sqlStats);
    }
    res.json({
      ok: true,
      persisted,
      duplicateCount: sqlStats ? sqlStats.duplicates : memSaved.duplicates.length,
      insertedCount: sqlStats ? sqlStats.inserted : memSaved.saved.length,
      results,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در اجرای مغایرت‌گیری.' });
  }
});

app.get('/api/accounting/control/reconcile/results', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده نتایج مغایرت‌گیری را ندارید.', results: [] });
    return;
  }
  const filters = {
    companyId: typeof req.query.companyId === 'string' && req.query.companyId.trim() ? req.query.companyId.trim() : undefined,
    branchId: typeof req.query.branchId === 'string' && req.query.branchId.trim() ? req.query.branchId.trim() : undefined,
    accountSearch: typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : undefined,
    status: typeof req.query.status === 'string' && req.query.status.trim() ? (req.query.status.trim() as ReconciliationStatus) : undefined,
  };
  try {
    if (getActiveSqlPool()) {
      const results = await advancedControlStore.listReconciliationResults(filters);
      res.json({ ok: true, persisted: true, results });
      return;
    }
    const results = reconciliationManager.list(filters);
    res.json({ ok: true, persisted: false, results });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در بازیابی مغایرت‌ها.', results: [] });
  }
});

app.post('/api/accounting/control/reconcile/:id/resolve', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز بررسی یا اصلاح مغایرت را ندارید.' });
    return;
  }
  const body = req.body ?? {};
  const resolutionType = body.resolutionType as 'adjusting_entry' | 'source_corrected' | 'timing_difference_accepted' | 'note_only';
  const note = String(body.note || '').trim();
  const explicitlyApproved = body.explicitlyApproved === true;
  const hasApprovalPermission = canApproveFinancialControls(req.mizanUser);

  if (getActiveSqlPool()) {
    try {
      const sqlResult = await advancedControlStore.resolveReconciliation({
        reconciliationId: String(req.params.id),
        resolutionType,
        note,
        actorName: req.mizanUser.fullName,
        explicitlyApproved,
        hasApprovalPermission,
      });
      res.status(sqlResult.ok ? 200 : sqlResult.errorCode === 'APPROVAL_REQUIRED' ? 403 : 409).json(sqlResult);
      return;
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در ثبت اصلاح مغایرت.' });
      return;
    }
  }

  const memResult = reconciliationManager.resolve({
    reconciliationId: String(req.params.id),
    resolutionType,
    note,
    actorName: req.mizanUser.fullName,
    explicitlyApproved,
    hasApprovalPermission,
  });
  res.status(memResult.ok ? 200 : memResult.errorCode === 'APPROVAL_REQUIRED' ? 403 : 409).json(memResult);
});

app.get('/api/accounting/control/dashboard', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canManageAccountingPosting(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده داشبورد کنترل مدیریت را ندارید.' });
    return;
  }
  const companyId = typeof req.query.companyId === 'string' && req.query.companyId.trim() ? req.query.companyId.trim() : undefined;
  const branchId = typeof req.query.branchId === 'string' && req.query.branchId.trim() ? req.query.branchId.trim() : undefined;
  const fiscalPeriodId = typeof req.query.fiscalPeriodId === 'string' && req.query.fiscalPeriodId.trim() ? req.query.fiscalPeriodId.trim() : undefined;

  let simulatedOperationsCount = 0;
  let activeRulesCount = buildDefaultOperationRules().filter((r) => r.status === 'active').length;
  let failedVouchersCount = 0;
  let unmappedOperationsCount = 0;
  let reconciliations = reconciliationManager.list({ companyId, branchId });

  if (getActiveSqlPool()) {
    try {
      const [cfgDash, scenarios, sqlRecons] = await Promise.all([
        accountingConfigService.getStatusDashboard().catch(() => null),
        advancedControlStore.listScenarios(200).catch(() => []),
        advancedControlStore.listReconciliationResults({ companyId, branchId }).catch(() => []),
      ]);
      if (cfgDash) {
        activeRulesCount = cfgDash.totalActiveRulesCount;
        failedVouchersCount = cfgDash.failedCount;
        unmappedOperationsCount = cfgDash.missingRuleOperationsCount;
      }
      simulatedOperationsCount = scenarios.filter(
        (s) =>
          (!companyId || s.companyId === companyId) &&
          (!branchId || s.branchId === branchId) &&
          (!fiscalPeriodId || s.fiscalPeriodId === fiscalPeriodId)
      ).length;
      if (sqlRecons.length > 0) reconciliations = sqlRecons;
    } catch {
      // Keep offline metrics if SQL tables are not yet migrated
    }
  }

  const newRuleVersionsCount = ruleVersioningManager.list(companyId).length;
  const summary = buildControlDashboardSummary({
    companyId,
    branchId,
    fiscalPeriodId,
    simulatedOperationsCount,
    activeRulesCount,
    newRuleVersionsCount,
    failedVouchersCount,
    unmappedOperationsCount,
    reconciliations,
  });
  res.json({ ok: true, summary });
});

// ==================== Shared Report Builder Templates (SQL-backed) ====================

const ALLOWED_TEMPLATE_DATA_SOURCES = new Set([
  'invoices',
  'invoice_items',
  'contacts',
  'products',
  'transactions',
  'checks',
  'journal_lines',
  'stock_movements',
]);

app.get('/api/reports/templates', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز مشاهده قالب‌های گزارش‌ساز را ندارید.', templates: [] });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.', templates: [] });
    return;
  }
  try {
    const check = await pool.request().query(
      `SELECT CASE WHEN OBJECT_ID(N'dbo.report_templates', N'U') IS NOT NULL THEN 1 ELSE 0 END AS ok;`
    );
    if (Number(check.recordset?.[0]?.ok) !== 1) {
      res.json({ ok: true, templates: [], migrationPending: true });
      return;
    }
    const r = await pool.request().query(`
      SELECT id, title, description, data_source, config_json, owner_user_id, owner_name, is_shared, created_at, updated_at
      FROM dbo.report_templates
      ORDER BY updated_at DESC;
    `);
    const templates = (r.recordset as Array<Record<string, unknown>>)
      .map((row) => {
        try {
          const parsed = JSON.parse(String(row.config_json || '{}')) as Record<string, unknown>;
          return {
            ...parsed,
            id: String(row.id),
            title: String(row.title),
            description: String(row.description ?? ''),
            dataSource: String(row.data_source),
            ownerName: row.owner_name ? String(row.owner_name) : undefined,
            isShared: Boolean(row.is_shared),
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    res.json({ ok: true, templates });
  } catch (err) {
    void errorLogService
      .recordError(
        {
          code: 'UNKNOWN_ERROR',
          stage: 'خواندن قالب‌های گزارش‌ساز',
          cause: err instanceof Error ? err.message : 'خطا در خواندن قالب‌های گزارش‌ساز.',
          userId: req.mizanUser.id,
          userName: req.mizanUser.fullName,
        },
        'server'
      )
      .catch(() => {});
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در خواندن قالب‌های گزارش‌ساز.',
      templates: [],
    });
  }
});

app.post('/api/reports/templates', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز ذخیره قالب گزارش‌ساز را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const id = String(body.id || '').trim();
  const title = String(body.title || '').trim();
  const description = String(body.description || '').trim();
  const dataSource = String(body.dataSource || '').trim();
  if (!id || !title || !dataSource) {
    res.status(400).json({ ok: false, error: 'شناسه، عنوان و منبع داده قالب گزارش الزامی است.' });
    return;
  }
  if (!ALLOWED_TEMPLATE_DATA_SOURCES.has(dataSource)) {
    res.status(400).json({ ok: false, code: 'INVALID_DATA_SOURCE', error: 'منبع داده انتخاب‌شده برای قالب گزارش مجاز نیست.' });
    return;
  }
  try {
    // Enforce owner or admin check when overwriting an existing template
    const existingReq = pool.request();
    existingReq.input('checkId', sql.NVarChar(64), id.slice(0, 64));
    const existingRes = await existingReq.query(`SELECT owner_user_id FROM dbo.report_templates WHERE id = @checkId;`);
    if (existingRes.recordset.length > 0) {
      const ownerId = String(existingRes.recordset[0]?.owner_user_id ?? '');
      if (ownerId && ownerId !== req.mizanUser.id && !req.mizanUser.isAdmin) {
        res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'فقط سازنده قالب یا مدیر سیستم مجاز به ویرایش این قالب است.' });
        return;
      }
    }

    const configJson = JSON.stringify(body);
    const q = pool.request();
    q.input('id', sql.NVarChar(64), id.slice(0, 64));
    q.input('title', sql.NVarChar(200), title.slice(0, 200));
    q.input('description', sql.NVarChar(500), description.slice(0, 500));
    q.input('dataSource', sql.NVarChar(64), dataSource.slice(0, 64));
    q.input('configJson', sql.NVarChar(sql.MAX), configJson);
    q.input('ownerUserId', sql.NVarChar(64), req.mizanUser.id);
    q.input('ownerName', sql.NVarChar(160), req.mizanUser.fullName);
    await q.query(`
      IF EXISTS (SELECT 1 FROM dbo.report_templates WHERE id = @id)
        UPDATE dbo.report_templates
        SET title = @title,
            description = @description,
            data_source = @dataSource,
            config_json = @configJson,
            updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      ELSE
        INSERT INTO dbo.report_templates (id, title, description, data_source, config_json, owner_user_id, owner_name, is_shared)
        VALUES (@id, @title, @description, @dataSource, @configJson, @ownerUserId, @ownerName, 1);
    `);
    const auditReq = pool.request();
    auditReq.input('actor', sql.NVarChar(64), req.mizanUser.id);
    auditReq.input('entityId', sql.NVarChar(128), id.slice(0, 128));
    auditReq.input('summary', sql.NVarChar(500), `ذخیره قالب گزارش‌ساز: ${title}`.slice(0, 500));
    await auditReq.query(`
      IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NOT NULL
        INSERT INTO dbo.audit_logs (actor_user_id, action, entity_type, entity_id, summary)
        VALUES (@actor, N'report_template_upsert', N'report_template', @entityId, @summary);
    `).catch(() => {});
    res.json({ ok: true, id });
  } catch (err) {
    void errorLogService
      .recordError(
        {
          code: 'UNKNOWN_ERROR',
          stage: 'ذخیره قالب گزارش‌ساز',
          cause: err instanceof Error ? err.message : 'خطا در ذخیره قالب گزارش‌ساز.',
          userId: req.mizanUser.id,
          userName: req.mizanUser.fullName,
          documentId: id.slice(0, 64),
        },
        'server'
      )
      .catch(() => {});
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در ذخیره قالب گزارش‌ساز.',
    });
  }
});

app.delete('/api/reports/templates/:id', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser || !canAccessExactReports(req.mizanUser)) {
    res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'مجوز حذف قالب گزارش‌ساز را ندارید.' });
    return;
  }
  const pool = getActiveSqlPool();
  if (!pool) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const id = String(req.params.id || '').trim();
  if (!id) {
    res.status(400).json({ ok: false, error: 'شناسه قالب نامعتبر است.' });
    return;
  }
  try {
    const existingReq = pool.request();
    existingReq.input('checkId', sql.NVarChar(64), id.slice(0, 64));
    const existingRes = await existingReq.query(`SELECT owner_user_id FROM dbo.report_templates WHERE id = @checkId;`);
    if (existingRes.recordset.length > 0) {
      const ownerId = String(existingRes.recordset[0]?.owner_user_id ?? '');
      if (ownerId && ownerId !== req.mizanUser.id && !req.mizanUser.isAdmin) {
        res.status(403).json({ ok: false, code: 'FORBIDDEN', error: 'فقط سازنده قالب یا مدیر سیستم مجاز به حذف این قالب است.' });
        return;
      }
    }

    const q = pool.request();
    q.input('id', sql.NVarChar(64), id.slice(0, 64));
    await q.query(`DELETE FROM dbo.report_templates WHERE id = @id;`);
    const auditReq = pool.request();
    auditReq.input('actor', sql.NVarChar(64), req.mizanUser.id);
    auditReq.input('entityId', sql.NVarChar(128), id.slice(0, 128));
    auditReq.input('summary', sql.NVarChar(500), `حذف قالب گزارش‌ساز: ${id}`.slice(0, 500));
    await auditReq.query(`
      IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NOT NULL
        INSERT INTO dbo.audit_logs (actor_user_id, action, entity_type, entity_id, summary)
        VALUES (@actor, N'report_template_delete', N'report_template', @entityId, @summary);
    `).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    void errorLogService
      .recordError(
        {
          code: 'UNKNOWN_ERROR',
          stage: 'حذف قالب گزارش‌ساز',
          cause: err instanceof Error ? err.message : 'خطا در حذف قالب گزارش‌ساز.',
          userId: req.mizanUser.id,
          userName: req.mizanUser.fullName,
          documentId: id.slice(0, 64),
        },
        'server'
      )
      .catch(() => {});
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در حذف قالب گزارش‌ساز.',
    });
  }
});

// ==================== Phase 06: Moadian E-Invoicing, Company Switcher & Backup Drill ====================

app.get('/api/moadian/queue', requireMizanAuth, async (req: AuthedRequest, res) => {
  const svc = getActiveMoadianService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.', items: [] });
    return;
  }
  try {
    const items = await svc.listQueue(Number(req.query.limit) || 100);
    res.json({
      ok: true,
      environment: process.env['MIZAN_MOADIAN_ENV'] === 'production' ? 'production' : 'sandbox',
      items,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در دریافت صف سامانه مؤدیان.', items: [] });
  }
});

app.post('/api/moadian/enqueue', requireMizanAuth, async (req: AuthedRequest, res) => {
  const svc = getActiveMoadianService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  try {
    const result = await svc.enqueueInvoice(req.mizanUser, String(body.invoiceId || ''));
    res.status(result.status).json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در ثبت فاکتور در صف سامانه مؤدیان.' });
  }
});

app.post('/api/moadian/queue/:queueId/status', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveMoadianService();
  if (!svc || !req.mizanUser) {
    res.status(503).json({ ok: false, code: 'SQL_UNAVAILABLE', error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const rawStatus = String(body.status || '');
  if (!['sent', 'accepted', 'rejected', 'retry_wait'].includes(rawStatus)) {
    res.status(400).json({ ok: false, error: 'وضعیت ارسال نامعتبر است.' });
    return;
  }
  try {
    const result = await svc.recordManualOrSandboxResult(req.mizanUser, {
      queueId: String(req.params.queueId || ''),
      status: rawStatus as 'sent' | 'accepted' | 'rejected' | 'retry_wait',
      responseRef: body.responseRef ? String(body.responseRef) : undefined,
      errorCause: body.errorCause ? String(body.errorCause) : undefined,
      recoveryHint: body.recoveryHint ? String(body.recoveryHint) : undefined,
    });
    res.status(result.status).json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در به‌روزرسانی وضعیت صف مؤدیان.' });
  }
});

app.get('/api/tenant/accessible-companies', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser) {
    res.status(401).json({ ok: false, companies: [] });
    return;
  }
  const svc = getActiveCompanyProvisioningService();
  if (!svc) {
    res.json({ ok: true, activeCompanyId: 'default', companies: [] });
    return;
  }
  try {
    const listRes = req.mizanUser.isAdmin ? await svc.listCompanies(req.mizanUser) : { ok: true as const, companies: [] };
    const companies = (listRes.companies || []).filter((c) => c.isActive).map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      isSandbox: c.isSandbox,
      databaseName: c.databaseName,
    }));
    res.json({ ok: true, activeCompanyId: req.headers['x-mizan-company-id'] || 'default', companies });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'خطا در دریافت شرکت‌های مجاز.', companies: [] });
  }
});

app.post('/api/tenant/switch-company', requireMizanAuth, async (req: AuthedRequest, res) => {
  if (!req.mizanUser) {
    res.status(401).json({ ok: false, error: 'نیاز به ورود به سیستم است.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const targetCompanyId = String(body.companyId || '').trim();
  if (!targetCompanyId) {
    res.status(400).json({ ok: false, error: 'شناسه شرکت مقصد الزامی است.' });
    return;
  }
  if (!req.mizanUser.isAdmin) {
    res.status(403).json({ ok: false, code: 'TENANT_FORBIDDEN', error: 'دسترسی شما به این شرکت مجاز نیست.' });
    return;
  }
  const svc = getActiveCompanyProvisioningService();
  if (!svc) {
    res.status(503).json({ ok: false, error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const listRes = await svc.listCompanies(req.mizanUser);
  const target = (listRes.companies || []).find((c) => c.id === targetCompanyId);
  if (!target) {
    res.status(404).json({ ok: false, error: 'شرکت انتخاب‌شده در رجیستری مرکزی یافت نشد.' });
    return;
  }
  if (!target.isActive) {
    res.status(403).json({ ok: false, error: 'این شرکت در وضعیت تعلیق است و امکان ورود به آن وجود ندارد.' });
    return;
  }
  res.json({
    ok: true,
    activeCompany: {
      id: target.id,
      code: target.code,
      name: target.name,
      isSandbox: target.isSandbox,
      databaseName: target.databaseName,
    },
  });
});

app.get('/api/backup-drill/history', requireMizanAdmin, (_req: AuthedRequest, res) => {
  const svc = getActiveBackupDrillService();
  res.json({ ok: true, history: svc ? svc.listHistory() : [] });
});

app.post('/api/backup-drill/run', requireMizanAdmin, async (req: AuthedRequest, res) => {
  if (!req.mizanUser) {
    res.status(401).json({ ok: false, error: 'نیاز به ورود به سیستم است.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const { BackupDrillService } = await import('./server/backupDrillService.ts');
  const svc = getActiveBackupDrillService() ?? new BackupDrillService();
  const drillRes = await svc.runDrill(req.mizanUser, {
    databaseName: body.databaseName ? String(body.databaseName) : undefined,
    backupDir: body.backupDir ? String(body.backupDir) : undefined,
    executeLive: Boolean(body.executeLive && getActiveBackupDrillService()),
  });
  res.status(drillRes.status).json(drillRes);
});

// ==================== Phase 07: Moadian Key Vault, Digital Sign & SQL Readiness ====================

app.get('/api/moadian/config', requireMizanAdmin, async (_req: AuthedRequest, res) => {
  const { loadPublicMoadianVaultConfig } = await import('./server/moadianCryptoService.ts');
  res.json({ ok: true, config: loadPublicMoadianVaultConfig() });
});

app.post('/api/moadian/config', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const { saveMoadianVaultConfig } = await import('./server/moadianCryptoService.ts');
  const body = (req.body || {}) as Record<string, unknown>;
  const saved = saveMoadianVaultConfig({
    environment: body.environment === 'production' ? 'production' : 'sandbox',
    memoryId: String(body.memoryId || ''),
    economicCode: body.economicCode ? String(body.economicCode) : undefined,
    baseUrl: body.baseUrl ? String(body.baseUrl) : undefined,
    privateKeyPem: body.privateKeyPem ? String(body.privateKeyPem) : undefined,
  });
  if (!saved.ok) {
    res.status(400).json({ ok: false, error: saved.error });
    return;
  }
  res.json({ ok: true, config: saved.config });
});

app.post('/api/moadian/queue/:queueId/sign', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const svc = getActiveMoadianService();
  if (!svc) {
    res.status(503).json({ ok: false, error: 'اتصال SQL Server برقرار نیست.' });
    return;
  }
  const items = await svc.listQueue(500);
  const item = items.find((q) => q.id === String(req.params.queueId || ''));
  if (!item) {
    res.status(404).json({ ok: false, error: 'ردیف صف مؤدیان یافت نشد.' });
    return;
  }
  const { signPayloadWithStoredMoadianKey } = await import('./server/moadianCryptoService.ts');
  const sigRes = signPayloadWithStoredMoadianKey(item.payloadJson);
  if (!sigRes.ok) {
    res.status(400).json({ ok: false, error: sigRes.error });
    return;
  }
  res.json({
    ok: true,
    queueId: item.id,
    taxId: item.taxId,
    signatureBase64: sigRes.signatureBase64,
    keyFingerprintSha256: sigRes.keyFingerprintSha256,
    keyAlgorithm: sigRes.keyAlgorithm,
    memoryId: sigRes.memoryId,
  });
});

app.get('/api/governance/sql-readiness', requireMizanAdmin, async (_req: AuthedRequest, res) => {
  const { MssqlReadinessProbe, runSqlReadinessDiagnostics } = await import('./server/sqlReadinessService.ts');
  const pool = getActiveSqlPool();
  const report = await runSqlReadinessDiagnostics(pool ? new MssqlReadinessProbe(pool) : null);
  res.json(report);
});

// ==================== In-App Live SQL Diagnostics & Approval-Gated Safe Repair ====================

app.get('/api/db-diagnostics/report', allowIfUnconfiguredOrAdmin, async (_req: AuthedRequest, res) => {
  try {
    const { MssqlDbDiagnosticsProbe, runLiveDbDiagnostics } = await import(
      './server/dbDiagnosticsRepairService.ts'
    );
    const pool = getActiveSqlPool();
    const status = await getSqlServerStatus();
    const probe = pool
      ? new MssqlDbDiagnosticsProbe(pool, {
          databaseName: status.config?.database,
          serverName: status.config?.server,
        })
      : null;
    const report = await runLiveDbDiagnostics(probe);
    res.json(report);
  } catch (err) {
    res.status(500).json({
      ok: false,
      connected: false,
      error: err instanceof Error ? err.message : 'خطا در اجرای آزمایش سلامت دیتابیس.',
    });
  }
});

app.post('/api/db-diagnostics/repair', allowIfUnconfiguredOrAdmin, async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  try {
    const sqlLib = (await import('mssql')).default;
    const {
      MssqlDbDiagnosticsProbe,
      MssqlDbRepairExecutor,
      executeApprovedDbRepairs,
    } = await import('./server/dbDiagnosticsRepairService.ts');
    const pool = getActiveSqlPool();
    const status = await getSqlServerStatus();
    const databaseName = status.config?.database || '';
    const body = (req.body || {}) as Record<string, unknown>;

    const probe = pool
      ? new MssqlDbDiagnosticsProbe(pool, {
          databaseName,
          serverName: status.config?.server,
        })
      : null;
    const executor = pool
      ? new MssqlDbRepairExecutor({
          pool,
          sqlLib,
          databaseName,
          ensureMirrorTablesFn: (p) => ensureMizanMirrorTables(p, { force: true }),
          verifyWriteFn: () =>
            verifySqlDatabaseWrite({
              keepRow: false,
              note: 'تست زنده از بخش آزمایش و اصلاح دیتابیس',
              actor: req.mizanUser?.fullName || 'admin',
            }),
        })
      : null;

    const result = await executeApprovedDbRepairs(probe, executor, {
      confirmed: body.confirmed === true,
      actionIds: body.actionIds,
      actorUserId: req.mizanUser?.id ?? null,
      actorName: req.mizanUser?.fullName || 'مدیر سیستم',
      clientId: String(req.headers['x-mizan-client-id'] || '').trim() || undefined,
      ipAddress: extractClientIpFromReq(req),
    });

    res.status(result.status).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در اجرای اصلاحات تأییدشده دیتابیس.',
    });
  }
});

// ==================== Unified Error Management & Fallback File Logs ====================

app.post('/api/errors/log', async (req: AuthedRequest, res) => {
  try {
    // Allow error logging even when SQL Server is disconnected (falls back to JSONL file).
    // Resolve authenticated user optionally without blocking outage reporting.
    let userId: string | undefined;
    let userName: string | undefined;
    const authService = getActiveAuthService();
    if (authService) {
      const token = extractAuthTokenFromRequest(req);
      const verified = await authService.verifyToken(token).catch(() => null);
      if (verified) {
        userId = verified.user.id;
        userName = verified.user.fullName;
      }
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const rawDetail =
      typeof body.technicalDetail === 'string'
        ? body.technicalDetail
        : typeof body.error === 'string'
          ? body.error
          : typeof body.cause === 'string'
            ? body.cause
            : 'خطای گزارش‌شده از کلاینت';

    const structured = classifyAndBuildMizanError(rawDetail, {
      stage: typeof body.stage === 'string' ? body.stage : undefined,
      userId,
      userName: userName || (typeof body.userName === 'string' ? body.userName : undefined),
      clientId:
        typeof body.clientId === 'string'
          ? body.clientId
          : String(req.headers['x-mizan-client-id'] || '').trim() || undefined,
      documentId: typeof body.documentId === 'string' ? body.documentId : undefined,
      operationId: typeof body.operationId === 'string' ? body.operationId : undefined,
      errorCodeHint: typeof body.code === 'string' ? body.code : undefined,
    });

    const recorded = await errorLogService.recordError(structured, 'client');
    res.json({
      ok: true,
      id: recorded.id,
      persistedTo: recorded.persistedTo,
      code: structured.code,
      displayCode: structured.displayCode,
    });
  } catch {
    res.status(500).json({ ok: false, error: 'ثبت گزارش خطا ناموفق بود.' });
  }
});

app.get('/api/errors/logs', requireMizanAuth, requireMizanAdmin, async (req, res) => {
  const limit = Number(req.query.limit) || 100;
  const { logs, fallbackCount } = await errorLogService.listRecentErrors(limit);
  res.json({ ok: true, logs, fallbackCount });
});

app.post('/api/errors/flush-fallback', requireMizanAuth, requireMizanAdmin, async (_req, res) => {
  const result = await errorLogService.flushFallbackToSql();
  res.status(result.ok ? 200 : 503).json(result);
});

// ==================== Smart Voice & Photo Invoice Data Entry ====================

app.post('/api/ai/parse-invoice-input', async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }

  // Require login when SQL Server authentication is configured and active;
  // allow same-origin requests in standalone/preview mode before SQL setup.
  const sqlStatus = await getSqlServerStatus().catch(() => null);
  const authService = getActiveAuthService();
  if (sqlStatus?.configured && sqlStatus?.connected && sqlStatus?.hasAdmin && authService) {
    const token = extractAuthTokenFromRequest(req);
    const verified = await authService.verifyToken(token).catch(() => null);
    if (!verified) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'برای استفاده از ورود هوشمند صدا و تصویر ابتدا وارد سیستم شوید.',
      });
      return;
    }
    req.mizanUser = verified.user;
  }

  const result = await parseSmartInvoiceInput(req.body || {});
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.json({ ok: true, data: result.data });
});

app.get('/api/ai/status', async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sqlStatus = await getSqlServerStatus().catch(() => null);
  const authService = getActiveAuthService();
  if (sqlStatus?.configured && sqlStatus?.connected && sqlStatus?.hasAdmin && authService) {
    const token = extractAuthTokenFromRequest(req);
    const verified = await authService.verifyToken(token).catch(() => null);
    if (!verified) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'برای مشاهده وضعیت سرویس هوش مصنوعی ابتدا وارد سیستم شوید.',
      });
      return;
    }
    req.mizanUser = verified.user;
  }
  res.json({ ok: true, status: getAiServiceStatus() });
});

app.post('/api/ai/test', async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sqlStatus = await getSqlServerStatus().catch(() => null);
  const authService = getActiveAuthService();
  if (sqlStatus?.configured && sqlStatus?.connected && sqlStatus?.hasAdmin && authService) {
    const token = extractAuthTokenFromRequest(req);
    const verified = await authService.verifyToken(token).catch(() => null);
    if (!verified) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'برای تست اتصال هوش مصنوعی ابتدا وارد سیستم شوید.',
      });
      return;
    }
    if (!verified.user.isAdmin) {
      res.status(403).json({
        ok: false,
        error: 'فقط مدیر سیستم مجاز به اجرای تست اتصال سرویس هوش مصنوعی است.',
      });
      return;
    }
    req.mizanUser = verified.user;
  }
  const result = await testAiServiceConnection(req.body?.provider);
  if (!result.ok) {
    res.status(result.status).json(result);
    return;
  }
  res.json(result);
});

// Protect all remaining /api/* endpoints with server-side authentication
app.use('/api/dropbox', requireMizanAuth);
app.use('/api/sql', requireMizanAuth);
// Read-only GET /api/updates/status is public so the startup splash & landing page can check version;
// mutating POST /api/updates/apply remains authenticated behind requireMizanAuth.
app.use('/api/network', requireMizanAuth);
app.use('/api/wordpress', requireMizanAuth);
app.use('/api/bot', requireMizanAuth);

// 1. Get Dropbox authorization URL and set browser-bound nonce cookie
app.get('/api/dropbox/auth/url', (_req, res) => {
  const clientId = process.env['DROPBOX_CLIENT_ID'];
  if (!clientId) {
    res.status(400).json({
      error: 'متغیر DROPBOX_CLIENT_ID در بخش Settings > Secrets تنظیم نشده است.',
      configured: false,
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: DROPBOX_SCOPE,
    token_access_type: 'online',
    state,
  });

  res.json({ url: `${DROPBOX_AUTHORIZE_URL}?${params.toString()}` });
});

// 2. OAuth callback handler (with and without trailing slash)
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'درخواست اتصال نامعتبر یا منقضی است.'));
    return;
  }

  const clientId = process.env['DROPBOX_CLIENT_ID'] || '';
  const clientSecret = process.env['DROPBOX_CLIENT_SECRET'] || '';
  if (!clientId || !clientSecret) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'تنظیمات اتصال دراپ‌باکس روی سرور ناقص است.'));
    return;
  }

  try {
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
    const tokenResp = await fetch(DROPBOX_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      error_description?: string;
      error?: string;
    };
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    let accountEmail: string | undefined;
    let accountName: string | undefined;
    try {
      const infoResp = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
        },
      });
      if (infoResp.ok) {
        const info = (await infoResp.json()) as {
          email?: string;
          name?: { display_name?: string };
        };
        accountEmail = info.email;
        accountName = info.name?.display_name;
      }
    } catch {
      // Optional metadata fetch
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionEntry(sessionId, {
      accessToken: tokenData.access_token,
      accountEmail,
      accountName,
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('Dropbox OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'تبادل مجوز با دراپ‌باکس ناموفق بود.'));
  }
});

// 3. Dropbox status
app.get('/api/dropbox/status', (req, res) => {
  const configured = Boolean(
    process.env['DROPBOX_CLIENT_ID'] && process.env['DROPBOX_CLIENT_SECRET']
  );
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSessionEntry(sid);
  res.json({
    configured,
    connected: Boolean(session),
    accountEmail: session?.accountEmail,
    accountName: session?.accountName,
  });
});

// 4. Upload backup JSON to Dropbox (Origin-checked CSRF defense)
app.post('/api/dropbox/upload', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSessionEntry(sid);
  if (!session) {
    res.status(401).json({ error: 'اتصال به دراپ‌باکس برقرار نیست. ابتدا متصل شوید.' });
    return;
  }

  const body = req.body as { filename?: unknown; content?: unknown; folderPath?: unknown };
  if (typeof body?.content !== 'string' || body.content.length === 0) {
    res.status(400).json({ error: 'محتوای فایل پشتیبان خالی یا نامعتبر است.' });
    return;
  }

  const safeName = sanitizeBackupFilename(body.filename);
  const safeFolder = sanitizeBackupFolderPath(body.folderPath);
  const dropboxPath = `${safeFolder}/${safeName}`;

  try {
    const uploadResp = await fetch('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          path: dropboxPath,
          mode: 'add',
          autorename: true,
          mute: false,
        }),
      },
      body: Buffer.from(body.content, 'utf8'),
    });

    if (uploadResp.status === 401) {
      deleteSessionEntry(sid);
      res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
      res.status(401).json({ error: 'اعتبار اتصال دراپ‌باکس منقضی شده است. دوباره متصل شوید.' });
      return;
    }

    const result = (await uploadResp.json()) as {
      id?: string;
      name?: string;
      path_display?: string;
      size?: number;
      error_summary?: string;
    };

    if (!uploadResp.ok) {
      res.status(400).json({
        error: result.error_summary || 'ارسال فایل به دراپ‌باکس انجام نشد.',
      });
      return;
    }

    res.json({
      ok: true,
      id: result.id,
      name: result.name || safeName,
      pathDisplay: result.path_display || dropboxPath,
      size: result.size ?? Buffer.byteLength(body.content, 'utf8'),
    });
  } catch (err) {
    console.error('Dropbox upload error:', err);
    res.status(500).json({ error: 'خطا در ارتباط با سرور دراپ‌باکس.' });
  }
});

// 5. Disconnect Dropbox session (Origin-checked CSRF defense)
app.post('/api/dropbox/disconnect', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionEntry(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ==================== SQL Server / PostgreSQL / MySQL Auto-Provision & Sync ====================

const SQL_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
};

function isAllowedSqlOrigin(req: express.Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (isAllowedRequestOrigin(origin)) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const reqHost = String(req.headers.host || '').trim().toLowerCase();
    return Boolean(
      (forwardedHost && originHost === forwardedHost) ||
        (reqHost && originHost === reqHost)
    );
  } catch {
    return false;
  }
}

app.get('/api/sql/status', (req, res) => {
  const sid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
  res.json(getSqlSessionStatus(sid));
});

app.post('/api/sql/connect', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({
      ok: false,
      steps: [],
      diagnosis: {
        code: 'CSRF_ORIGIN',
        title: 'درخواست غیرمجاز',
        step: 'validate',
        cause: 'مبدأ درخواست (Origin) با آدرس برنامه مطابقت ندارد.',
        solutions: ['صفحه برنامه را بازآوری کرده و دوباره تلاش کنید.'],
      },
    });
    return;
  }

  const body = req.body as { connection?: SqlConnectionParams };
  if (!body?.connection || typeof body.connection !== 'object') {
    res.status(400).json({
      ok: false,
      steps: [],
      diagnosis: {
        code: 'BAD_PAYLOAD',
        title: 'اطلاعات اتصال ناقص ارسال شده است',
        step: 'validate',
        cause: 'بدنه درخواست فاقد نام سرور و تنظیمات اتصال SQL است.',
        solutions: ['نام سرور SQL را وارد کرده و مجدداً روی دکمه اتصال کلیک کنید.'],
      },
    });
    return;
  }

  const existingSid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
  const { response, sessionId } = await connectSqlOnly(body.connection, existingSid);

  if (response.ok && sessionId) {
    res.cookie(SQL_SESSION_COOKIE_NAME, sessionId, {
      ...SQL_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json(response);
    return;
  }
  res.status(response.diagnosis?.step === 'validate' ? 400 : 502).json(response);
});

app.post('/api/sql/execute-script', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({
      ok: false,
      steps: [],
      diagnosis: {
        code: 'CSRF_ORIGIN',
        title: 'درخواست غیرمجاز',
        step: 'validate',
        cause: 'مبدأ درخواست (Origin) با آدرس برنامه مطابقت ندارد.',
        solutions: ['صفحه برنامه را بازآوری کرده و دوباره تلاش کنید.'],
      },
    });
    return;
  }

  const sid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
  const body = req.body as {
    mode?: 'schema' | 'custom';
    script?: string;
    snapshot?: Partial<Record<string, unknown>>;
  };
  const mode = body?.mode === 'custom' ? 'custom' : 'schema';
  const response = await executeSqlScriptOnSession(sid, {
    mode,
    script: typeof body?.script === 'string' ? body.script : undefined,
    snapshot: body?.snapshot,
  });

  if (response.ok) {
    res.json(response);
    return;
  }
  const code = response.diagnosis?.code;
  const httpStatus = code === 'NOT_CONNECTED' ? 401 : response.diagnosis?.step === 'validate' ? 400 : 502;
  res.status(httpStatus).json(response);
});

app.post('/api/sql/provision', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({
      ok: false,
      steps: [],
      diagnosis: {
        code: 'CSRF_ORIGIN',
        title: 'درخواست غیرمجاز',
        step: 'validate',
        cause: 'مبدأ درخواست (Origin) با آدرس برنامه مطابقت ندارد.',
        solutions: ['صفحه برنامه را بازآوری کرده و دوباره تلاش کنید.'],
      },
    });
    return;
  }

  const body = req.body as {
    connection?: SqlConnectionParams;
    snapshot?: Partial<Record<string, unknown>>;
  };
  if (!body?.connection || typeof body.connection !== 'object') {
    res.status(400).json({
      ok: false,
      steps: [],
      diagnosis: {
        code: 'BAD_PAYLOAD',
        title: 'اطلاعات اتصال ناقص ارسال شده است',
        step: 'validate',
        cause: 'بدنه درخواست فاقد نام سرور و تنظیمات اتصال SQL است.',
        solutions: ['نام سرور SQL را وارد کرده و مجدداً روی دکمه راه‌اندازی کلیک کنید.'],
      },
    });
    return;
  }

  const existingSid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
  const { response, sessionId } = await provisionSqlDatabase(
    body.connection,
    body.snapshot,
    existingSid
  );

  if (response.ok && sessionId) {
    res.cookie(SQL_SESSION_COOKIE_NAME, sessionId, {
      ...SQL_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json(response);
    return;
  }
  res.status(response.diagnosis?.step === 'validate' ? 400 : 502).json(response);
});

app.post('/api/sql/sync', async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, applied: 0, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
  const body = req.body as { changes?: unknown };
  const changes = Array.isArray(body?.changes) ? (body.changes as SqlBatchChange[]) : [];

  if (getSqlSessionStatus(sid).connected) {
    const result = await syncChangesToSql(sid, changes);
    res.status(result.ok ? 200 : 502).json(result);
    return;
  }

  if (getActiveSqlPool()?.connected) {
    await allowIfUnconfiguredOrAuthed(req, res, async () => {
      const result = await syncChangesToActiveSqlPool(changes);
      res.status(result.ok ? 200 : 502).json(result);
    });
    return;
  }

  const result = await syncChangesToSql(sid, changes);
  res.status(result.ok ? 200 : 502).json(result);
});

app.post('/api/sql/pull', async (req: AuthedRequest, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;

  if (getSqlSessionStatus(sid).connected) {
    const result = await pullSnapshotFromSql(sid);
    res.status(result.ok ? 200 : 502).json(result);
    return;
  }

  if (getActiveSqlPool()?.connected) {
    await allowIfUnconfiguredOrAuthed(req, res, async () => {
      const result = await pullSnapshotFromActiveSqlPool();
      res.status(result.ok ? 200 : 502).json(result);
    });
    return;
  }

  const result = await pullSnapshotFromSql(sid);
  res.status(result.ok ? 200 : 502).json(result);
});

app.post('/api/sql/disconnect', (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
  disconnectSqlSession(sid);
  res.clearCookie(SQL_SESSION_COOKIE_NAME, SQL_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ==================== GitHub Auto-Update Check & Backup-Gated Apply ====================

app.get('/api/updates/status', async (req, res) => {
  const repo = typeof req.query['repo'] === 'string' ? req.query['repo'] : undefined;
  const branch = typeof req.query['branch'] === 'string' ? req.query['branch'] : undefined;
  const currentVersion =
    typeof req.query['currentVersion'] === 'string' ? req.query['currentVersion'] : undefined;
  const lastInstalledTag =
    typeof req.query['lastInstalledTag'] === 'string' ? req.query['lastInstalledTag'] : undefined;

  const result = await checkGithubUpdate({ repo, branch, currentVersion, lastInstalledTag });
  res.status(result.ok ? 200 : 502).json(result);
});

app.post('/api/updates/apply', requireMizanAuth, (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as {
    backupConfirmed?: boolean;
    backupFilename?: string;
    backupChecksum?: string;
    backupSizeBytes?: number;
    preUpdateTotalRecords?: number;
    version?: string;
    releaseName?: string;
    changelog?: string[];
    htmlUrl?: string;
  };
  const result = confirmAndRecordUpdate(body);
  res.status(result.ok ? 200 : 400).json(result);
});

// ==================== Multi-User Network Client Control & Offline Audit ====================

app.get('/api/network/stations', (req, res) => {
  const clientId = typeof req.query['clientId'] === 'string' ? req.query['clientId'] : undefined;
  const limit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 200;
  res.json({
    ok: true,
    stations: listStations(),
    summary: getNetworkSummary(),
    events: getNetworkEvents(Number.isFinite(limit) ? limit : 200, clientId),
  });
});

app.post('/api/network/heartbeat', (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const clientId = typeof body.clientId === 'string' ? body.clientId : '';
  if (!clientId) {
    res.status(400).json({ ok: false, error: 'شناسه کلاینت ارسال نشده است.' });
    return;
  }
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .replace(/^::ffff:/, '')
    .slice(0, 64);
  const ua = String(req.headers['user-agent'] || 'Browser').slice(0, 220);
  const result = upsertStationHeartbeat({
    clientId,
    stationName: typeof body.stationName === 'string' ? body.stationName : undefined,
    userId: typeof body.userId === 'string' ? body.userId : undefined,
    userFullName: typeof body.userFullName === 'string' ? body.userFullName : undefined,
    roleLabel: typeof body.roleLabel === 'string' ? body.roleLabel : undefined,
    deviceMode: body.deviceMode === 'mobile' ? 'mobile' : 'desktop',
    branchName: typeof body.branchName === 'string' ? body.branchName : undefined,
    activeTab: typeof body.activeTab === 'string' ? body.activeTab : undefined,
    appVersion: typeof body.appVersion === 'string' ? body.appVersion : undefined,
    pendingOfflineOps: body.pendingOfflineOps as number | undefined,
    sqlPendingCount: body.sqlPendingCount as number | undefined,
    offlineInvoicesCount: body.offlineInvoicesCount as number | undefined,
    cloudPendingCount: body.cloudPendingCount as number | undefined,
    networkLatencyMs: typeof body.networkLatencyMs === 'number' ? body.networkLatencyMs : null,
    lastSyncAt: typeof body.lastSyncAt === 'string' ? body.lastSyncAt : undefined,
    ipAddress: ip,
    userAgent: ua,
  });
  res.json({
    ok: true,
    stationStatus: result.station.status,
    lockReason: result.station.lockReason,
    queuedCommands: result.queuedCommands,
    summary: getNetworkSummary(),
  });
});

app.post('/api/network/events/batch', (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as { clientId?: unknown; events?: unknown };
  const clientId = typeof body.clientId === 'string' ? body.clientId : '';
  const events = Array.isArray(body.events) ? body.events : [];
  if (!clientId) {
    res.status(400).json({ ok: false, error: 'شناسه کلاینت الزامی است.' });
    return;
  }
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .replace(/^::ffff:/, '')
    .slice(0, 64);
  const accepted = ingestClientEventsBatch(
    clientId,
    events as Parameters<typeof ingestClientEventsBatch>[1],
    ip
  );
  res.json({ ok: true, accepted });
});

app.post('/api/network/command', requireMizanAdmin, (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as {
    targetClientId?: unknown;
    command?: unknown;
    reason?: unknown;
    message?: unknown;
    issuedBy?: unknown;
  };
  const result = issueAdminCommand({
    targetClientId: typeof body.targetClientId === 'string' ? body.targetClientId : '',
    command: (typeof body.command === 'string' ? body.command : '') as AdminRemoteCommandType,
    reason: typeof body.reason === 'string' ? body.reason : undefined,
    message: typeof body.message === 'string' ? body.message : undefined,
    issuedBy: typeof body.issuedBy === 'string' ? body.issuedBy : 'مدیر سیستم',
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.delete('/api/network/stations/:clientId', requireMizanAdmin, (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const ok = removeStationRecord(String(req.params.clientId || ''));
  res.status(ok ? 200 : 400).json({
    ok,
    error: ok ? undefined : 'فقط رکورد سیستم‌های آفلاین قابل حذف است.',
  });
});

// ==================== WordPress / WooCommerce Store Proxy ====================

app.get('/api/wordpress/status', (req, res) => {
  const sid = req.cookies?.[WP_SESSION_COOKIE_NAME] as string | undefined;
  res.json({ ok: true, ...getWordPressSessionStatus(sid) });
});

app.post('/api/wordpress/connect', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as {
    siteUrl?: string;
    consumerKey?: string;
    consumerSecret?: string;
  };
  const existingSid = req.cookies?.[WP_SESSION_COOKIE_NAME] as string | undefined;
  const result = await testAndSaveWordPressConnection(
    {
      siteUrl: String(body.siteUrl || ''),
      consumerKey: body.consumerKey ? String(body.consumerKey) : undefined,
      consumerSecret: body.consumerSecret ? String(body.consumerSecret) : undefined,
    },
    existingSid
  );
  if (result.ok && result.sessionId) {
    res.cookie(WP_SESSION_COOKIE_NAME, result.sessionId, {
      ...SQL_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    appendNetworkEvent({
      clientId: 'server-wp',
      stationName: 'فروشگاه وردپرس',
      userFullName: 'اتصال وب‌سایت',
      kind: 'wp_sync',
      severity: 'ok',
      title: `اتصال فروشگاه وردپرس برقرار شد`,
      detail: result.siteUrl,
    });
    res.json(result);
    return;
  }
  res.status(400).json(result);
});

app.post('/api/wordpress/disconnect', (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[WP_SESSION_COOKIE_NAME] as string | undefined;
  disconnectWordPressSession(sid);
  res.clearCookie(WP_SESSION_COOKIE_NAME, SQL_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.post('/api/wordpress/sync-products', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[WP_SESSION_COOKIE_NAME] as string | undefined;
  const body = (req.body || {}) as { items?: unknown; operator?: unknown };
  const items = Array.isArray(body.items) ? (body.items as WpProductSyncItem[]) : [];
  if (items.length === 0) {
    res.status(400).json({ ok: false, error: 'هیچ کالایی برای ارسال به وردپرس انتخاب نشده است.' });
    return;
  }
  const result = await syncProductsToWordPress(sid, items);
  if (result.ok) {
    appendNetworkEvent({
      clientId: 'server-wp',
      stationName: 'فروشگاه وردپرس',
      userFullName: typeof body.operator === 'string' ? body.operator : 'مدیر سیستم',
      kind: 'wp_sync',
      severity: result.errors.length > 0 ? 'warning' : 'ok',
      title: `همگام‌سازی کالا و قیمت با وردپرس`,
      detail: `ایجاد: ${result.created.length} · به‌روزرسانی: ${result.updated.length} · خطا: ${result.errors.length}`,
    });
  }
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/wordpress/orders', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[WP_SESSION_COOKIE_NAME] as string | undefined;
  const body = (req.body || {}) as { status?: string; perPage?: number };
  const result = await fetchOrdersFromWordPress(sid, {
    status: body.status,
    perPage: body.perPage,
  });
  if (result.ok && result.orders.length > 0) {
    appendNetworkEvent({
      clientId: 'server-wp',
      stationName: 'فروشگاه وردپرس',
      userFullName: 'وب‌سایت ووکامرس',
      kind: 'wp_order_received',
      severity: 'info',
      title: `دریافت ${result.orders.length} سفارش از فروشگاه وردپرس`,
    });
  }
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/wordpress/orders/update-status', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[WP_SESSION_COOKIE_NAME] as string | undefined;
  const body = (req.body || {}) as { wpOrderId?: unknown; status?: unknown };
  const result = await updateWordPressOrderStatus(
    sid,
    Number(body.wpOrderId),
    String(body.status || '')
  );
  res.status(result.ok ? 200 : 400).json(result);
});

app.get('/api/wordpress/plugin.php', (req, res) => {
  const storeName = typeof req.query['storeName'] === 'string' ? req.query['storeName'] : 'میزان';
  const php = generateWordPressHelperPluginPhp(storeName);
  res.setHeader('Content-Type', 'application/x-httpd-php; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mizan-woocommerce-sync.php"');
  res.send(php);
});

// ==================== Bale & Telegram Bot Data Entry ====================

function parseBotPlatformParam(raw: string): BotPlatform | null {
  return BOT_PLATFORMS.includes(raw as BotPlatform) ? (raw as BotPlatform) : null;
}

app.get('/api/bot/summary', (_req, res) => {
  const summary = botStore.getSummary();
  res.json({
    ok: true,
    platforms: botManager.getAllStatuses(),
    counts: summary.counts,
  });
});

app.get('/api/bot/config', requireMizanAdmin, (_req, res) => {
  res.json({ ok: true, platforms: botManager.getAllStatuses() });
});

app.put('/api/bot/config/:platform', requireMizanAdmin, (req, res) => {
  const platform = parseBotPlatformParam(req.params.platform);
  if (!platform) {
    res.status(400).json({ ok: false, error: 'پلتفرم ربات نامعتبر است.' });
    return;
  }
  const body = (req.body || {}) as {
    enabled?: boolean;
    baseUrl?: string;
    proxyUrl?: string;
    pollTimeoutSec?: number;
    token?: string;
    clearToken?: boolean;
  };
  const updated = botStore.updatePlatformConfig(platform, {
    enabled: body.enabled,
    baseUrl: body.baseUrl,
    proxyUrl: body.proxyUrl,
    pollTimeoutSec: body.pollTimeoutSec,
    token: body.token,
    clearToken: body.clearToken,
  });
  if (!updated.ok) {
    res.status(400).json({ ok: false, error: updated.error });
    return;
  }
  botManager.syncPlatformLoop(platform);
  res.json({ ok: true, config: botManager.getPublicPlatformStatus(platform) });
});

app.post('/api/bot/test/:platform', requireMizanAdmin, async (req, res) => {
  const platform = parseBotPlatformParam(req.params.platform);
  if (!platform) {
    res.status(400).json({ ok: false, error: 'پلتفرم ربات نامعتبر است.' });
    return;
  }
  const result = await botManager.testConnection(platform);
  res.status(result.ok ? 200 : 400).json({
    ...result,
    config: botManager.getPublicPlatformStatus(platform),
  });
});

app.post('/api/bot/poll/:platform', requireMizanAdmin, async (req, res) => {
  const platform = parseBotPlatformParam(req.params.platform);
  if (!platform) {
    res.status(400).json({ ok: false, error: 'پلتفرم ربات نامعتبر است.' });
    return;
  }
  const result = await botManager.pollOnce(platform, 0);
  res.status(result.ok ? 200 : 400).json({
    ...result,
    config: botManager.getPublicPlatformStatus(platform),
  });
});

app.post('/api/bot/catalog-sync', (req, res) => {
  const body = (req.body || {}) as {
    products?: Array<Record<string, unknown>>;
    contacts?: Array<Record<string, unknown>>;
  };
  const products = (Array.isArray(body.products) ? body.products : []).slice(0, 5000).map((p) => ({
    id: String(p.id || ''),
    sku: String(p.sku || ''),
    barcode: typeof p.barcode === 'string' ? p.barcode : undefined,
    name: String(p.name || ''),
    unit: String(p.unit || 'عدد'),
    salePrice: Math.max(0, Number(p.salePrice) || 0),
    purchasePrice: Math.max(0, Number(p.purchasePrice) || 0),
    stock: Number(p.stock) || 0,
  })).filter((p) => p.id && p.name);

  const contacts = (Array.isArray(body.contacts) ? body.contacts : []).slice(0, 5000).map((c) => ({
    id: String(c.id || ''),
    code: String(c.code || ''),
    name: String(c.name || ''),
    role: String(c.role || 'customer'),
    phone: typeof c.phone === 'string' ? c.phone : undefined,
  })).filter((c) => c.id && c.name);

  const updatedAt = new Date().toISOString();
  botStore.updateCatalogSnapshot({ products, contacts, updatedAt });
  res.json({ ok: true, productsCount: products.length, contactsCount: contacts.length, updatedAt });
});

app.get('/api/bot/excel-template', (_req, res) => {
  const buf = buildBotExcelTemplateBuffer();
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="mizan-bot-template.xlsx"');
  res.send(buf);
});

app.get('/api/bot/pairing-codes', requireMizanAdmin, (_req, res) => {
  res.json({ ok: true, codes: botStore.listPairingCodes() });
});

app.post('/api/bot/pairing-codes', requireMizanAdmin, async (req: AuthedRequest, res) => {
  const admin = req.mizanUser!;
  const body = (req.body || {}) as {
    targetUserId?: string;
    platformScope?: BotPlatform | 'any';
    ttlMinutes?: number;
  };
  const authService = getActiveAuthService();
  if (!authService) {
    res.status(503).json({ ok: false, error: 'سرویس کاربران در دسترس نیست.' });
    return;
  }
  const users = await authService.listUsers();
  const target = users.find((u) => u.id === String(body.targetUserId || '').trim());
  if (!target || !target.isActive) {
    res.status(404).json({ ok: false, error: 'کاربر فعال انتخاب‌شده یافت نشد.' });
    return;
  }
  const scope: BotPlatform | 'any' =
    body.platformScope === 'bale' || body.platformScope === 'telegram'
      ? body.platformScope
      : 'any';
  const created = botStore.createPairingCode({
    targetUserId: target.id,
    targetUsername: target.username,
    targetFullName: target.fullName,
    isAdmin: target.isAdmin,
    permissions: target.permissions,
    platformScope: scope,
    ttlMinutes: Number(body.ttlMinutes) || 15,
    createdByUserId: admin.id,
    createdByName: admin.fullName,
  });
  res.json({ ok: true, code: created.code, record: created.record });
});

app.delete('/api/bot/pairing-codes/:id', requireMizanAdmin, (req, res) => {
  const ok = botStore.revokePairingCode(req.params.id);
  res.status(ok ? 200 : 404).json({ ok });
});

app.get('/api/bot/linked-users', requireMizanAdmin, (_req, res) => {
  res.json({ ok: true, users: botStore.listLinkedUsers() });
});

app.patch('/api/bot/linked-users/:id', requireMizanAdmin, (req, res) => {
  const body = (req.body || {}) as { active?: boolean };
  const updated = botStore.setLinkedUserActive(req.params.id, Boolean(body.active));
  if (!updated) {
    res.status(404).json({ ok: false, error: 'کاربر متصل یافت نشد.' });
    return;
  }
  res.json({ ok: true, user: updated });
});

app.delete('/api/bot/linked-users/:id', requireMizanAdmin, (req, res) => {
  const ok = botStore.deleteLinkedUser(req.params.id);
  res.status(ok ? 200 : 404).json({ ok });
});

app.get('/api/bot/drafts', (req: AuthedRequest, res) => {
  const user = req.mizanUser!;
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const type = typeof req.query.type === 'string' ? req.query.type : undefined;
  const platform = typeof req.query.platform === 'string' ? req.query.platform : undefined;
  const all = botStore.listDrafts({ status, type, platform });
  const visible = all.filter((d) => canUserAccessDraftType(user, d.type));
  res.json({ ok: true, drafts: visible });
});

app.get('/api/bot/drafts/:id/attachment', (req: AuthedRequest, res) => {
  const user = req.mizanUser!;
  const draft = botStore.getDraftById(req.params.id);
  if (!draft) {
    res.status(404).json({ ok: false, error: 'پیش‌نویس یافت نشد.' });
    return;
  }
  if (!canUserAccessDraftType(user, draft.type)) {
    res.status(403).json({ ok: false, error: 'شما مجوز مشاهده این پیوست را ندارید.' });
    return;
  }
  const att = botStore.getDraftAttachmentInfo(draft.id);
  if (!att) {
    res.status(404).json({ ok: false, error: 'فایل پیوست برای این پیش‌نویس موجود نیست.' });
    return;
  }
  const safeMime = att.mimeType || 'application/octet-stream';
  const isInlineSafe = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(
    safeMime.toLowerCase()
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', safeMime);
  res.setHeader(
    'Content-Disposition',
    `${isInlineSafe ? 'inline' : 'attachment'}; filename="${att.fileName.replace(/["\r\n]/g, '_')}"`
  );
  res.sendFile(att.path);
});

app.post('/api/bot/drafts/:id/parse-invoice', async (req: AuthedRequest, res) => {
  try {
    const user = req.mizanUser!;
    const draft = botStore.getDraftById(req.params.id);
    if (!draft) {
      res.status(404).json({ ok: false, error: 'پیش‌نویس ربات یافت نشد.' });
      return;
    }
    if (!canUserAccessDraftType(user, draft.type)) {
      res.status(403).json({ ok: false, error: 'شما مجوز پردازش این پیش‌نویس را ندارید.' });
      return;
    }
    const att = botStore.getDraftAttachmentInfo(draft.id);
    if (!att) {
      res.status(404).json({ ok: false, error: 'فایل پیوستی (عکس یا PDF) برای این پیش‌نویس یافت نشد.' });
      return;
    }
    const lowerMime = (att.mimeType || '').split(';')[0].trim().toLowerCase();
    const isPdf = lowerMime === 'application/pdf' || /\.pdf$/i.test(att.fileName);
    const resolvedMime = isPdf
      ? 'application/pdf'
      : lowerMime === 'image/jpg'
        ? 'image/jpeg'
        : lowerMime;
    const allowedMimes = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/heic',
      'image/heif',
      'application/pdf',
    ]);
    if (!allowedMimes.has(resolvedMime)) {
      res.status(400).json({
        ok: false,
        error: 'فرمت فایل پیوست ربات پشتیبانی نمی‌شود (فقط عکس JPG/PNG/WEBP یا PDF مجاز است).',
      });
      return;
    }
    const stat = fs.statSync(att.path);
    const maxBytes = 10 * 1024 * 1024;
    if (stat.size > maxBytes) {
      res.status(413).json({
        ok: false,
        error: 'حجم فایل پیوست بیش از حد مجاز (۱۰ مگابایت) است.',
      });
      return;
    }
    const dataBase64 = fs.readFileSync(att.path).toString('base64');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const textInput =
      typeof body.textInput === 'string' && body.textInput.trim()
        ? body.textInput.trim()
        : draft.payload?.caption || draft.payload?.notes || undefined;
    const result = await parseSmartInvoiceInput({
      mode: isPdf ? 'pdf' : 'photo',
      invoiceType: 'purchase',
      mimeType: resolvedMime,
      dataBase64,
      textInput,
      catalog: Array.isArray(body.catalog) ? body.catalog : [],
      contacts: Array.isArray(body.contacts) ? body.contacts : [],
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      data: result.data,
      draft,
      attachmentMeta: {
        fileName: att.fileName,
        mimeType: resolvedMime,
        sizeBytes: stat.size,
      },
    });
  } catch (err) {
    console.error('[Bot Parse Invoice Error]:', err);
    res.status(500).json({ ok: false, error: 'خطای داخلی در پردازش فایل فاکتور ربات رخ داد.' });
  }
});

app.patch('/api/bot/drafts/:id', (req: AuthedRequest, res) => {
  const user = req.mizanUser!;
  const existing = botStore.getDraftById(req.params.id);
  if (!existing) {
    res.status(404).json({ ok: false, error: 'پیش‌نویس یافت نشد.' });
    return;
  }
  if (!canUserAccessDraftType(user, existing.type)) {
    res.status(403).json({ ok: false, error: 'شما مجوز اصلاح این پیش‌نویس را ندارید.' });
    return;
  }
  if (existing.status !== 'draft') {
    res.status(400).json({ ok: false, error: 'فقط پیش‌نویس‌های در انتظار قابل اصلاح هستند.' });
    return;
  }
  const body = (req.body || {}) as { summary?: string; payload?: Record<string, unknown> };
  const updated = botStore.updateDraftContent(existing.id, {
    summary: typeof body.summary === 'string' ? body.summary.slice(0, 300) : existing.summary,
    payload: body.payload ? { ...existing.payload, ...body.payload } : existing.payload,
  });
  if (!updated) {
    res.status(400).json({ ok: false, error: 'اصلاح پیش‌نویس ناموفق بود.' });
    return;
  }
  res.json({ ok: true, draft: updated });
});

app.post('/api/bot/drafts/:id/approve', async (req: AuthedRequest, res) => {
  const user = req.mizanUser!;
  const existing = botStore.getDraftById(req.params.id);
  if (!existing) {
    res.status(404).json({ ok: false, error: 'پیش‌نویس یافت نشد.' });
    return;
  }
  if (!canUserAccessDraftType(user, existing.type)) {
    res.status(403).json({ ok: false, error: 'شما مجوز تأیید این نوع پیش‌نویس را ندارید.' });
    return;
  }
  const body = (req.body || {}) as { officialDocumentNumber?: string };
  const docNum = String(body.officialDocumentNumber || '').trim();
  if (!docNum) {
    res.status(400).json({ ok: false, error: 'شماره سند ثبت‌شده برای تأیید پیش‌نویس الزامی است.' });
    return;
  }
  const updated = botStore.markDraftApproved(existing.id, {
    officialDocumentNumber: docNum.slice(0, 80),
    reviewedByUserId: user.id,
    reviewedByName: user.fullName,
  });
  if (!updated) {
    res.status(400).json({ ok: false, error: 'این پیش‌نویس قبلاً تعیین تکلیف شده است.' });
    return;
  }
  botStore.appendAuditLog({
    platform: updated.platform,
    chatId: updated.chatId,
    senderExternalName: updated.senderExternalName,
    mizanUsername: user.username,
    mizanFullName: user.fullName,
    text: `تأیید پیش‌نویس ${updated.draftCode}`,
    action: 'draft_approved',
    result: `تأیید شد - شماره سند: ${docNum}`,
    draftCode: updated.draftCode,
    ok: true,
  });
  const notifyRes = await botManager.notifyDraftDecision(updated);
  broadcastDataChanged({
    entityType: 'bot_draft',
    entityId: updated.id,
    action: 'approved',
    officialNumber: docNum,
    actorName: user.fullName,
  });
  res.json({ ok: true, draft: botStore.getDraftById(updated.id), notified: notifyRes.ok });
});

app.post('/api/bot/drafts/:id/reject', async (req: AuthedRequest, res) => {
  const user = req.mizanUser!;
  const existing = botStore.getDraftById(req.params.id);
  if (!existing) {
    res.status(404).json({ ok: false, error: 'پیش‌نویس یافت نشد.' });
    return;
  }
  if (!canUserAccessDraftType(user, existing.type)) {
    res.status(403).json({ ok: false, error: 'شما مجوز رد این نوع پیش‌نویس را ندارید.' });
    return;
  }
  const body = (req.body || {}) as { reason?: string };
  const reason = String(body.reason || '').trim();
  if (!reason) {
    res.status(400).json({ ok: false, error: 'لطفاً دلیل رد پیش‌نویس را وارد کنید.' });
    return;
  }
  const updated = botStore.markDraftRejected(existing.id, {
    reason: reason.slice(0, 300),
    reviewedByUserId: user.id,
    reviewedByName: user.fullName,
  });
  if (!updated) {
    res.status(400).json({ ok: false, error: 'این پیش‌نویس قبلاً تعیین تکلیف شده است.' });
    return;
  }
  botStore.appendAuditLog({
    platform: updated.platform,
    chatId: updated.chatId,
    senderExternalName: updated.senderExternalName,
    mizanUsername: user.username,
    mizanFullName: user.fullName,
    text: `رد پیش‌نویس ${updated.draftCode}`,
    action: 'draft_rejected',
    result: `رد شد: ${reason}`,
    draftCode: updated.draftCode,
    ok: true,
  });
  const notifyRes = await botManager.notifyDraftDecision(updated);
  broadcastDataChanged({
    entityType: 'bot_draft',
    entityId: updated.id,
    action: 'update',
    officialNumber: updated.draftCode,
    actorName: user.fullName,
  });
  res.json({ ok: true, draft: botStore.getDraftById(updated.id), notified: notifyRes.ok });
});

app.get('/api/bot/audit-logs', requireMizanAdmin, (req, res) => {
  const limit = Number(req.query.limit) || 150;
  const platform = typeof req.query.platform === 'string' ? req.query.platform : undefined;
  res.json({ ok: true, logs: botStore.listAuditLogs(limit, platform) });
});

app.get('/api/bot/errors', requireMizanAdmin, (req, res) => {
  const limit = Number(req.query.limit) || 100;
  res.json({ ok: true, errors: botStore.listErrors(limit) });
});

app.post('/api/sms/send-reminder', async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      phone?: string;
      message?: string;
      provider?: string;
      senderLine?: string;
      reminderTitle?: string;
    };
    const rawPhone = typeof body.phone === 'string' ? body.phone : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const provider = typeof body.provider === 'string' && body.provider.trim() ? body.provider.trim() : 'کاوه‌نگار';
    const senderLine = typeof body.senderLine === 'string' ? body.senderLine.trim() : '';

    const digits = rawPhone
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[^\d+]/g, '');
    let normalized = digits;
    if (normalized.startsWith('+98')) normalized = `0${normalized.slice(3)}`;
    else if (normalized.startsWith('0098')) normalized = `0${normalized.slice(4)}`;
    else if (normalized.startsWith('98') && normalized.length === 12) normalized = `0${normalized.slice(2)}`;
    else if (normalized.startsWith('9') && normalized.length === 10) normalized = `0${normalized}`;

    if (!/^09\d{9}$/.test(normalized)) {
      res.status(400).json({
        ok: false,
        configured: false,
        error: 'شماره موبایل گیرنده معتبر نیست (مثال: 09123456789).',
      });
      return;
    }
    if (!message) {
      res.status(400).json({
        ok: false,
        configured: false,
        error: 'متن پیامک یادآوری نمی‌تواند خالی باشد.',
      });
      return;
    }

    const smsUri = `sms:${normalized}?body=${encodeURIComponent(message)}`;
    const kavenegarKey = process.env['KAVENEGAR_API_KEY']?.trim();

    if (provider === 'کاوه‌نگار' && kavenegarKey) {
      const params = new URLSearchParams({
        receptor: normalized,
        message,
        ...(senderLine ? { sender: senderLine } : {}),
      });
      const resp = await fetch(
        `https://api.kavenegar.com/v1/${encodeURIComponent(kavenegarKey)}/sms/send.json?${params.toString()}`,
        { method: 'GET' }
      );
      const data = (await resp.json().catch(() => null)) as {
        return?: { status?: number; message?: string };
      } | null;
      if (resp.ok && data?.return?.status === 200) {
        res.json({
          ok: true,
          configured: true,
          provider,
          phone: normalized,
          message: `پیامک یادآوری با موفقیت از طریق ${provider} ارسال شد.`,
        });
        return;
      }
      res.status(502).json({
        ok: false,
        configured: true,
        provider,
        phone: normalized,
        smsUri,
        error: data?.return?.message || `خطا در ارسال پیامک از طریق ${provider}`,
      });
      return;
    }

    // No gateway API key configured on the server — return honest unconfigured state with native sms: fallback
    res.json({
      ok: false,
      configured: false,
      provider,
      phone: normalized,
      smsUri,
      error: `کلید API سامانه پیامک (${provider}) در تنظیمات سرور ثبت نشده است. می‌توانید متن را کپی کرده یا با برنامه پیامک گوشی ارسال کنید.`,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      configured: false,
      error: err instanceof Error ? err.message : 'خطای داخلی در ارسال پیامک یادآوری.',
    });
  }
});

async function startServer() {
  const netCfg = loadNetworkModeConfig();
  const port = Number(process.env['PORT'] || netCfg.port || 3000);
  if (netCfg.edition === 'server') {
    await bootSqlServerFromSavedConfig().catch(() => {
      // Server starts normally in first-run setup mode when SQL config is absent or unreachable
    });
  }
  const tlsCreds = netCfg.edition === 'server' ? loadTlsCredentialsIfAvailable(netCfg) : null;
  const httpServer: http.Server = tlsCreds
    ? https.createServer({ cert: tlsCreds.cert, key: tlsCreds.key }, app)
    : http.createServer(app);
  attachNetworkControlWebSocket(httpServer, {
    verifyUpgrade: async (req) => {
      const authService = getActiveAuthService();
      if (!authService) return null;
      const token = extractWsAuthToken(req);
      const verified = await authService.verifyToken(token);
      if (!verified) return null;
      return {
        userId: verified.user.id,
        username: verified.user.username,
        fullName: verified.user.fullName,
        roleLabel: verified.user.groupName,
        isAdmin: verified.user.isAdmin,
      };
    },
  });
  if (process.env['NODE_ENV'] !== 'production') {
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send('export default function registerDevSW() {}\n');
    });
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  const host =
    process.env['HOST']?.trim() ||
    (netCfg.edition === 'server' && netCfg.networkEnabled ? netCfg.listenHost : '127.0.0.1');
  const proto = tlsCreds ? 'https' : 'http';
  const bindResult = await listenWithPortFallback(httpServer, port, host, {
    maxRetries: 20,
    onPortBusy: (busyPort, nextPort) => {
      console.warn(
        `[Mizan] پورت ${busyPort} در حال استفاده است؛ تلاش خودکار روی پورت ${nextPort}...`
      );
    },
  });
  if (bindResult.usedFallback) {
    console.log(
      `[Mizan] پورت پیش‌فرض ${bindResult.preferredPort} اشغال بود و برنامه روی پورت آزاد ${bindResult.port} اجرا شد.`
    );
  }
  console.log(
    `Server listening on ${proto}://${host}:${bindResult.port} (${netCfg.edition} edition)`
  );
  try {
    botManager.startAllEnabled();
  } catch {
    // Bot startup failure must never interrupt main Mizan server
  }
}

startServer();
