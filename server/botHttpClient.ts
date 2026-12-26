import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import {
  type BotPlatform,
  DEFAULT_BOT_BASE_URLS,
  redactBotToken,
} from '../shared/botTypes.ts';

export interface BotInlineButton {
  text: string;
  callback_data: string;
}

export interface BotReplyMarkup {
  inline_keyboard?: BotInlineButton[][];
  keyboard?: Array<Array<{ text: string }>>;
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  remove_keyboard?: boolean;
}

export interface BotUpdateMessage {
  message_id: number;
  date?: number;
  text?: string;
  caption?: string;
  chat: { id: number | string; type?: string; title?: string; username?: string };
  from?: {
    id: number | string;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  photo?: Array<{ file_id: string; file_size?: number; width?: number; height?: number }>;
  document?: {
    file_id: string;
    file_name?: string;
    mime_type?: string;
    file_size?: number;
  };
}

export interface BotCallbackQuery {
  id: string;
  data?: string;
  from: {
    id: number | string;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  message?: BotUpdateMessage;
}

export interface BotUpdate {
  update_id: number;
  message?: BotUpdateMessage;
  callback_query?: BotCallbackQuery;
}

export interface BotApiEnvelope<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
}

export interface BotMeResult {
  id: number | string;
  is_bot?: boolean;
  first_name?: string;
  username?: string;
}

export interface BotFileResult {
  file_id: string;
  file_size?: number;
  file_path?: string;
}

export class BotApiRequestError extends Error {
  httpStatus?: number;
  constructor(message: string, httpStatus?: number) {
    super(message);
    this.name = 'BotApiRequestError';
    this.httpStatus = httpStatus;
  }
}

const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

function isBlockedMetadataHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === '169.254.169.254' || h === 'metadata.google.internal' || h === 'metadata') {
    return true;
  }
  if (h.startsWith('169.254.')) return true;
  return false;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  const m = /^172\.(\d+)\./.exec(h);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

export function validateBotBaseUrl(
  rawUrl: string | undefined,
  platform: BotPlatform,
  options?: { allowLoopbackHttp?: boolean }
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const candidate = (rawUrl || '').trim() || DEFAULT_BOT_BASE_URLS[platform];
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'آدرس پایه API نامعتبر است.' };
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    return { ok: false, error: 'اتصال به آدرس‌های سیستمی metadata مجاز نیست.' };
  }
  const allowLoopbackHttp = Boolean(options?.allowLoopbackHttp);
  if (parsed.protocol === 'http:') {
    const isLoopback =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1';
    if (!allowLoopbackHttp || !isLoopback) {
      return {
        ok: false,
        error: 'آدرس پایه API ربات باید با https:// شروع شود تا توکن به‌صورت امن ارسال گردد.',
      };
    }
  } else if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'پروتکل آدرس پایه API باید https باشد.' };
  }
  if (
    !allowLoopbackHttp &&
    isPrivateOrLoopbackHost(parsed.hostname)
  ) {
    return { ok: false, error: 'آدرس داخلی یا لوکال برای سرویس API ربات مجاز نیست.' };
  }
  // Remove trailing slash and any /bot<token> suffix if mistakenly pasted
  const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/bot[^/]*$/i, '');
  return { ok: true, baseUrl: `${parsed.origin}${cleanPath}` };
}

export function validateProxyUrl(
  rawProxy: string | undefined
): { ok: true; proxyUrl: string } | { ok: false; error: string } {
  const trimmed = (rawProxy || '').trim();
  if (!trimmed) return { ok: true, proxyUrl: '' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'آدرس پروکسی نامعتبر است (مثال: http://127.0.0.1:8080 یا http://user:pass@proxy:3128).',
    };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'در این نسخه فقط پروکسی HTTP و HTTPS پشتیبانی می‌شود (مثال: http://127.0.0.1:8080).',
    };
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    return { ok: false, error: 'آدرس پروکسی مجاز نیست.' };
  }
  return { ok: true, proxyUrl: parsed.toString().replace(/\/+$/, '') };
}

interface HttpRawResponse {
  status: number;
  body: Buffer;
  contentType: string;
}

function buildProxyConnectSocket(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  timeoutMs: number
): Promise<import('node:net').Socket> {
  return new Promise((resolve, reject) => {
    const proxyPort = Number(proxyUrl.port) || (proxyUrl.protocol === 'https:' ? 443 : 80);
    const headers: Record<string, string> = {
      Host: `${targetHost}:${targetPort}`,
    };
    if (proxyUrl.username || proxyUrl.password) {
      const auth = Buffer.from(
        `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`,
        'utf8'
      ).toString('base64');
      headers['Proxy-Authorization'] = `Basic ${auth}`;
    }
    const requester = proxyUrl.protocol === 'https:' ? https.request : http.request;
    const req = requester({
      host: proxyUrl.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers,
      timeout: timeoutMs,
    });

    req.once('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new BotApiRequestError(`Proxy CONNECT failed with HTTP ${res.statusCode}`, res.statusCode));
        return;
      }
      resolve(socket);
    });
    req.once('timeout', () => {
      req.destroy(new BotApiRequestError('Proxy connection timeout'));
    });
    req.once('error', (err) => {
      reject(new BotApiRequestError(`Proxy error: ${err.message}`));
    });
    req.end();
  });
}

async function performHttpRequest(params: {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: Buffer;
  proxyUrl?: string;
  timeoutMs: number;
  maxBytes?: number;
  signal?: AbortSignal;
}): Promise<HttpRawResponse> {
  const target = new URL(params.url);
  const maxBytes = params.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const proxyParsed = params.proxyUrl ? new URL(params.proxyUrl) : null;
  const isHttpsTarget = target.protocol === 'https:';
  const targetPort = Number(target.port) || (isHttpsTarget ? 443 : 80);

  let tunnelSocket: import('node:net').Socket | undefined;
  let createConnection: (() => tls.TLSSocket) | undefined;

  if (proxyParsed && isHttpsTarget) {
    tunnelSocket = await buildProxyConnectSocket(
      proxyParsed,
      target.hostname,
      targetPort,
      params.timeoutMs
    );
    createConnection = () =>
      tls.connect({
        socket: tunnelSocket,
        servername: target.hostname,
      });
  }

  return new Promise<HttpRawResponse>((resolve, reject) => {
    const useProxyDirectHttp = Boolean(proxyParsed && !isHttpsTarget);
    const reqHeaders: Record<string, string> = { ...(params.headers || {}) };
    if (params.body) {
      reqHeaders['Content-Length'] = String(params.body.length);
    }

    let requestOptions: http.RequestOptions | https.RequestOptions;
    let transport: typeof http | typeof https;

    if (useProxyDirectHttp && proxyParsed) {
      transport = proxyParsed.protocol === 'https:' ? https : http;
      if (proxyParsed.username || proxyParsed.password) {
        const auth = Buffer.from(
          `${decodeURIComponent(proxyParsed.username)}:${decodeURIComponent(proxyParsed.password)}`,
          'utf8'
        ).toString('base64');
        reqHeaders['Proxy-Authorization'] = `Basic ${auth}`;
      }
      requestOptions = {
        host: proxyParsed.hostname,
        port: Number(proxyParsed.port) || (proxyParsed.protocol === 'https:' ? 443 : 80),
        path: target.toString(),
        method: params.method,
        headers: { ...reqHeaders, Host: target.host },
        timeout: params.timeoutMs,
      };
    } else {
      transport = isHttpsTarget ? https : http;
      requestOptions = {
        hostname: target.hostname,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        method: params.method,
        headers: reqHeaders,
        timeout: params.timeoutMs,
        ...(createConnection ? { createConnection } : {}),
      };
    }

    const req = transport.request(requestOptions, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          req.destroy(new BotApiRequestError('File size exceeds allowed limit (10MB)'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          body: Buffer.concat(chunks),
          contentType: String(res.headers['content-type'] || ''),
        });
      });
      res.on('error', (err) => reject(err));
    });

    const onAbort = () => {
      req.destroy(new BotApiRequestError('Request aborted'));
    };
    if (params.signal) {
      if (params.signal.aborted) {
        onAbort();
        return;
      }
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    req.once('timeout', () => {
      req.destroy(new BotApiRequestError('Request timeout'));
    });
    req.once('error', (err) => {
      if (tunnelSocket && !tunnelSocket.destroyed) tunnelSocket.destroy();
      reject(err);
    });
    req.once('close', () => {
      if (params.signal) params.signal.removeEventListener('abort', onAbort);
    });

    if (params.body) req.write(params.body);
    req.end();
  });
}

function buildMultipartForm(
  fields: Record<string, string>,
  file: { fieldName: string; fileName: string; contentType: string; content: Buffer }
): { body: Buffer; contentType: string } {
  const boundary = `----MizanBotBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const parts: Buffer[] = [];
  for (const [key, val] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
        'utf8'
      )
    );
  }
  const safeFileName = file.fileName.replace(/["\r\n]/g, '_');
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${safeFileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      'utf8'
    )
  );
  parts.push(file.content);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

export class BotApiClient {
  readonly platform: BotPlatform;
  private baseUrl: string;
  private token: string;
  private proxyUrl?: string;

  constructor(params: {
    platform: BotPlatform;
    baseUrl: string;
    token: string;
    proxyUrl?: string;
  }) {
    this.platform = params.platform;
    this.baseUrl = params.baseUrl.replace(/\/+$/, '');
    this.token = params.token.trim();
    this.proxyUrl = params.proxyUrl?.trim() || undefined;
  }

  private apiUrl(method: string): string {
    return `${this.baseUrl}/bot${this.token}/${method}`;
  }

  private fileUrl(filePath: string): string {
    const clean = filePath.replace(/^\/+/, '');
    return `${this.baseUrl}/file/bot${this.token}/${clean}`;
  }

  private async callMethod<T>(
    method: string,
    payload: Record<string, unknown>,
    timeoutMs = 20_000,
    signal?: AbortSignal
  ): Promise<T> {
    const url = this.apiUrl(method);
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    try {
      const resp = await performHttpRequest({
        url,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        proxyUrl: this.proxyUrl,
        timeoutMs,
        signal,
      });
      const rawText = resp.body.toString('utf8');
      let parsed: BotApiEnvelope<T>;
      try {
        parsed = JSON.parse(rawText) as BotApiEnvelope<T>;
      } catch {
        throw new BotApiRequestError(
          redactBotToken(`Invalid JSON response (HTTP ${resp.status}) from ${method}`, this.token),
          resp.status
        );
      }
      if (!resp.status || resp.status >= 400 || !parsed.ok) {
        const status = parsed.error_code || resp.status;
        const desc = redactBotToken(parsed.description || `HTTP ${status}`, this.token);
        throw new BotApiRequestError(desc, status);
      }
      return parsed.result as T;
    } catch (err) {
      if (err instanceof BotApiRequestError) {
        throw new BotApiRequestError(redactBotToken(err.message, this.token), err.httpStatus);
      }
      const msg = redactBotToken(err instanceof Error ? err.message : String(err), this.token);
      throw new BotApiRequestError(msg);
    }
  }

  async getMe(signal?: AbortSignal): Promise<BotMeResult> {
    return this.callMethod<BotMeResult>('getMe', {}, 15_000, signal);
  }

  async getUpdates(
    params: { offset?: number; limit?: number; timeout?: number },
    signal?: AbortSignal
  ): Promise<BotUpdate[]> {
    const pollTimeoutSec = Math.max(0, Math.min(50, params.timeout ?? 25));
    const result = await this.callMethod<BotUpdate[]>(
      'getUpdates',
      {
        ...(typeof params.offset === 'number' ? { offset: params.offset } : {}),
        limit: params.limit ?? 50,
        timeout: pollTimeoutSec,
      },
      (pollTimeoutSec + 15) * 1000,
      signal
    );
    return Array.isArray(result) ? result : [];
  }

  async sendMessage(params: {
    chatId: string | number;
    text: string;
    replyMarkup?: BotReplyMarkup;
  }): Promise<unknown> {
    const safeText = params.text.slice(0, 4000);
    return this.callMethod('sendMessage', {
      chat_id: params.chatId,
      text: safeText,
      ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
    });
  }

  async editMessageText(params: {
    chatId: string | number;
    messageId: number;
    text: string;
    replyMarkup?: BotReplyMarkup;
  }): Promise<unknown> {
    return this.callMethod('editMessageText', {
      chat_id: params.chatId,
      message_id: params.messageId,
      text: params.text.slice(0, 4000),
      ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
    });
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    try {
      await this.callMethod('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        ...(text ? { text: text.slice(0, 180) } : {}),
      });
    } catch {
      // Non-fatal: some gateways ignore expired callback queries
    }
  }

  async getFile(fileId: string): Promise<BotFileResult> {
    return this.callMethod<BotFileResult>('getFile', { file_id: fileId }, 20_000);
  }

  async downloadFile(filePath: string): Promise<Buffer> {
    const url = this.fileUrl(filePath);
    try {
      const resp = await performHttpRequest({
        url,
        method: 'GET',
        proxyUrl: this.proxyUrl,
        timeoutMs: 30_000,
        maxBytes: MAX_DOWNLOAD_BYTES,
      });
      if (resp.status >= 400) {
        throw new BotApiRequestError(`File download failed (HTTP ${resp.status})`, resp.status);
      }
      return resp.body;
    } catch (err) {
      if (err instanceof BotApiRequestError) {
        throw new BotApiRequestError(redactBotToken(err.message, this.token), err.httpStatus);
      }
      throw new BotApiRequestError(
        redactBotToken(err instanceof Error ? err.message : String(err), this.token)
      );
    }
  }

  async sendDocument(params: {
    chatId: string | number;
    fileName: string;
    contentType: string;
    content: Buffer;
    caption?: string;
  }): Promise<unknown> {
    const { body, contentType } = buildMultipartForm(
      {
        chat_id: String(params.chatId),
        ...(params.caption ? { caption: params.caption.slice(0, 1000) } : {}),
      },
      {
        fieldName: 'document',
        fileName: params.fileName,
        contentType: params.contentType,
        content: params.content,
      }
    );
    const resp = await performHttpRequest({
      url: this.apiUrl('sendDocument'),
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
      proxyUrl: this.proxyUrl,
      timeoutMs: 30_000,
    });
    if (resp.status >= 400) {
      throw new BotApiRequestError(
        redactBotToken(`sendDocument failed (HTTP ${resp.status})`, this.token),
        resp.status
      );
    }
    return JSON.parse(resp.body.toString('utf8'));
  }
}
