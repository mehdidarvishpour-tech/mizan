import {
  BOT_DRAFT_TYPE_LABELS,
  BOT_PLATFORMS,
  type BotDraftRecord,
  type BotPlatform,
  type PublicBotPlatformConfig,
  classifyBotError,
  redactBotToken,
} from '../shared/botTypes.ts';
import { BotApiClient, BotApiRequestError } from './botHttpClient.ts';
import type { BotStore } from './botStore.ts';
import { BotWorkflowEngine, type LivePermissionResolver } from './botWorkflowEngine.ts';

interface PlatformRuntimeState {
  running: boolean;
  connected: boolean;
  abortController: AbortController | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export class BotManager {
  readonly store: BotStore;
  readonly engine: BotWorkflowEngine;
  private runtimes: Record<BotPlatform, PlatformRuntimeState>;
  private onErrorHook?: (platform: BotPlatform, error: { code: string; title: string; cause: string; technicalDetail: string }) => void;
  private started = false;

  constructor(params: {
    store: BotStore;
    resolveLiveUser?: LivePermissionResolver;
    onDraftCreated?: (draft: BotDraftRecord) => void;
    onErrorHook?: (platform: BotPlatform, error: { code: string; title: string; cause: string; technicalDetail: string }) => void;
  }) {
    this.store = params.store;
    this.onErrorHook = params.onErrorHook;
    this.engine = new BotWorkflowEngine({
      store: params.store,
      resolveLiveUser: params.resolveLiveUser,
      onDraftCreated: params.onDraftCreated,
    });
    this.runtimes = {
      bale: { running: false, connected: false, abortController: null, timer: null },
      telegram: { running: false, connected: false, abortController: null, timer: null },
    };
  }

  startAllEnabled(): void {
    this.started = true;
    for (const p of BOT_PLATFORMS) {
      this.syncPlatformLoop(p);
    }
  }

  stopAll(): void {
    this.started = false;
    for (const p of BOT_PLATFORMS) {
      this.stopPlatformLoop(p);
    }
  }

  syncPlatformLoop(platform: BotPlatform): void {
    let runtimeCfg: ReturnType<BotStore['getDecryptedRuntimeConfig']>;
    try {
      runtimeCfg = this.store.getDecryptedRuntimeConfig(platform);
    } catch (err) {
      this.stopPlatformLoop(platform);
      const classified = classifyBotError(platform, err);
      this.store.recordBotError(platform, {
        ...classified,
        technicalDetail: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    if (!this.started || !runtimeCfg.enabled || !runtimeCfg.token) {
      this.stopPlatformLoop(platform);
      return;
    }
    this.stopPlatformLoop(platform);
    this.runtimes[platform].running = true;
    this.scheduleNextPoll(platform, 50);
  }

  private stopPlatformLoop(platform: BotPlatform): void {
    const rt = this.runtimes[platform];
    rt.running = false;
    rt.connected = false;
    if (rt.timer) {
      clearTimeout(rt.timer);
      rt.timer = null;
    }
    if (rt.abortController) {
      rt.abortController.abort();
      rt.abortController = null;
    }
  }

  private scheduleNextPoll(platform: BotPlatform, delayMs: number): void {
    const rt = this.runtimes[platform];
    if (!rt.running) return;
    if (rt.timer) clearTimeout(rt.timer);
    rt.timer = setTimeout(() => {
      void this.pollTick(platform);
    }, delayMs);
    rt.timer.unref?.();
  }

  private buildClient(platform: BotPlatform): BotApiClient {
    const cfg = this.store.getDecryptedRuntimeConfig(platform);
    if (!cfg.token) {
      throw new Error('توکن ربات تنظیم نشده است.');
    }
    return new BotApiClient({
      platform,
      baseUrl: cfg.baseUrl,
      token: cfg.token,
      proxyUrl: cfg.proxyUrl || undefined,
    });
  }

  private async pollTick(platform: BotPlatform): Promise<void> {
    const rt = this.runtimes[platform];
    if (!rt.running) return;

    const controller = new AbortController();
    rt.abortController = controller;
    let nextDelayMs = 400;

    try {
      const cfg = this.store.getDecryptedRuntimeConfig(platform);
      if (!cfg.enabled || !cfg.token) {
        this.stopPlatformLoop(platform);
        return;
      }
      const client = this.buildClient(platform);
      const offset = cfg.lastUpdateId > 0 ? cfg.lastUpdateId + 1 : undefined;
      const updates = await client.getUpdates(
        { offset, limit: 50, timeout: cfg.pollTimeoutSec },
        controller.signal
      );

      rt.connected = true;
      this.store.recordPollHeartbeat(platform, true);

      for (const update of updates) {
        if (!rt.running) break;
        try {
          await this.engine.handleUpdate(client, update);
        } catch (handleErr) {
          const classified = classifyBotError(
            platform,
            handleErr,
            handleErr instanceof BotApiRequestError ? handleErr.httpStatus : undefined
          );
          this.store.recordBotError(
            platform,
            {
              ...classified,
              technicalDetail: redactBotToken(
                handleErr instanceof Error ? handleErr.message : String(handleErr),
                cfg.token
              ),
            },
            cfg.token
          );
        }
      }
    } catch (err) {
      if (!rt.running) return;
      rt.connected = false;
      const rawCfg = (() => {
        try {
          return this.store.getDecryptedRuntimeConfig(platform);
        } catch {
          return null;
        }
      })();
      const classified = classifyBotError(
        platform,
        err,
        err instanceof BotApiRequestError ? err.httpStatus : undefined
      );
      const detail = redactBotToken(err instanceof Error ? err.message : String(err), rawCfg?.token);
      this.store.recordBotError(
        platform,
        {
          ...classified,
          technicalDetail: detail,
        },
        rawCfg?.token
      );
      this.onErrorHook?.(platform, {
        code: classified.code,
        title: classified.title,
        cause: classified.cause,
        technicalDetail: detail,
      });

      const pub = this.store.getPublicConfig(platform);
      const failures = Math.max(1, pub.consecutiveFailures);
      const backoffSteps = [2000, 5000, 10000, 30000, 60000];
      nextDelayMs = backoffSteps[Math.min(failures - 1, backoffSteps.length - 1)];
    } finally {
      if (rt.abortController === controller) {
        rt.abortController = null;
      }
      if (rt.running) {
        this.scheduleNextPoll(platform, nextDelayMs);
      }
    }
  }

  /**
   * Executes a single non-blocking poll cycle (useful for manual refresh & automated tests).
   */
  async pollOnce(platform: BotPlatform, timeoutOverrideSec = 0): Promise<{
    ok: boolean;
    processed: number;
    error?: string;
    cause?: string;
    solution?: string;
  }> {
    let tokenForRedact = '';
    try {
      const cfg = this.store.getDecryptedRuntimeConfig(platform);
      tokenForRedact = cfg.token;
      if (!cfg.token) {
        return { ok: false, processed: 0, error: 'توکن ربات ذخیره نشده است.' };
      }
      const client = this.buildClient(platform);
      const offset = cfg.lastUpdateId > 0 ? cfg.lastUpdateId + 1 : undefined;
      const updates = await client.getUpdates({
        offset,
        limit: 50,
        timeout: timeoutOverrideSec,
      });
      this.runtimes[platform].connected = true;
      this.store.recordPollHeartbeat(platform, true);

      let processed = 0;
      for (const upd of updates) {
        if (this.store.hasProcessedUpdate(platform, upd.update_id)) continue;
        await this.engine.handleUpdate(client, upd);
        processed += 1;
      }
      return { ok: true, processed };
    } catch (err) {
      this.runtimes[platform].connected = false;
      const classified = classifyBotError(
        platform,
        err,
        err instanceof BotApiRequestError ? err.httpStatus : undefined
      );
      this.store.recordBotError(
        platform,
        {
          ...classified,
          technicalDetail: err instanceof Error ? err.message : String(err),
        },
        tokenForRedact
      );
      return {
        ok: false,
        processed: 0,
        error: classified.title,
        cause: classified.cause,
        solution: classified.solution,
      };
    }
  }

  async testConnection(platform: BotPlatform): Promise<{
    ok: boolean;
    botUsername?: string;
    botDisplayName?: string;
    error?: string;
    cause?: string;
    solution?: string;
  }> {
    let tokenForRedact = '';
    try {
      const cfg = this.store.getDecryptedRuntimeConfig(platform);
      tokenForRedact = cfg.token;
      const client = this.buildClient(platform);
      const me = await client.getMe();
      this.store.recordBotIdentity(platform, {
        username: me.username,
        displayName: me.first_name,
      });
      this.runtimes[platform].connected = true;
      return {
        ok: true,
        botUsername: me.username,
        botDisplayName: me.first_name,
      };
    } catch (err) {
      this.runtimes[platform].connected = false;
      const classified = classifyBotError(
        platform,
        err,
        err instanceof BotApiRequestError ? err.httpStatus : undefined
      );
      this.store.recordBotError(
        platform,
        {
          ...classified,
          technicalDetail: err instanceof Error ? err.message : String(err),
        },
        tokenForRedact
      );
      return {
        ok: false,
        error: classified.title,
        cause: classified.cause,
        solution: classified.solution,
      };
    }
  }

  async notifyDraftDecision(draft: BotDraftRecord): Promise<{ ok: boolean; error?: string }> {
    try {
      const client = this.buildClient(draft.platform);
      const label = BOT_DRAFT_TYPE_LABELS[draft.type];
      const text =
        draft.status === 'approved'
          ? `✅ پیش‌نویس ${draft.draftCode} (${label}) تأیید شد.\nشماره سند ثبت‌شده: ${draft.officialDocumentNumber || '—'}\nتأییدکننده: ${draft.reviewedByName || 'مدیر سیستم'}`
          : `❌ پیش‌نویس ${draft.draftCode} (${label}) رد شد.\nدلیل رد: ${draft.rejectionReason || 'ذکر نشده'}\nبررسی‌کننده: ${draft.reviewedByName || 'مدیر سیستم'}`;
      await client.sendMessage({ chatId: draft.chatId, text });
      this.store.markDraftNotificationResult(draft.id, true);
      return { ok: true };
    } catch (err) {
      const msg = redactBotToken(err instanceof Error ? err.message : String(err));
      this.store.markDraftNotificationResult(draft.id, false, msg);
      return { ok: false, error: msg };
    }
  }

  getPublicPlatformStatus(platform: BotPlatform): PublicBotPlatformConfig {
    const rt = this.runtimes[platform];
    return this.store.getPublicConfig(platform, {
      polling: rt.running,
      connected: rt.connected,
    });
  }

  getAllStatuses(): Record<BotPlatform, PublicBotPlatformConfig> {
    return {
      bale: this.getPublicPlatformStatus('bale'),
      telegram: this.getPublicPlatformStatus('telegram'),
    };
  }
}
