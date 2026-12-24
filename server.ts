import crypto from 'node:crypto';
import http from 'node:http';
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
  return cleaned.endsWith('.json') ? cleaned : `${cleaned}.json`;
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

app.post('/api/sql/sync', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, applied: 0, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
  const body = req.body as { changes?: unknown };
  const changes = Array.isArray(body?.changes) ? (body.changes as SqlBatchChange[]) : [];
  const result = await syncChangesToSql(sid, changes);
  res.status(result.ok ? 200 : 502).json(result);
});

app.post('/api/sql/pull', async (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const sid = req.cookies?.[SQL_SESSION_COOKIE_NAME] as string | undefined;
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

app.post('/api/updates/apply', (req, res) => {
  if (!isAllowedSqlOrigin(req)) {
    res.status(403).json({ ok: false, error: 'درخواست غیرمجاز (Origin نامعتبر).' });
    return;
  }
  const body = (req.body || {}) as {
    backupConfirmed?: boolean;
    backupFilename?: string;
    version?: string;
    releaseName?: string;
    changelog?: string[];
    htmlUrl?: string;
  };
  const result = confirmAndRecordUpdate(body);
  res.status(result.ok ? 200 : 400).json(result);
});

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  const httpServer = http.createServer(app);
  if (process.env['NODE_ENV'] !== 'production') {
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
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
