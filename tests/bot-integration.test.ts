import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { BotStore } from '../server/botStore.ts';
import { BotManager } from '../server/botManager.ts';
import { buildBotExcelTemplateBuffer, parseBotExcelBuffer } from '../server/botExcel.ts';
import { redactBotToken } from '../shared/botTypes.ts';
import type { BotUpdate } from '../server/botHttpClient.ts';

const tempDirs: string[] = [];
const serversToClose: http.Server[] = [];

after(async () => {
  for (const s of serversToClose) {
    await new Promise<void>((r) => s.close(() => r()));
  }
  for (const d of tempDirs) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-bot-test-'));
  tempDirs.push(dir);
  return dir;
}

async function startMockBotApiServer(initialUpdates: BotUpdate[]) {
  let queue = [...initialUpdates];
  const sentMessages: Array<{ chat_id: string | number; text: string; reply_markup?: unknown }> = [];
  const sentDocs: string[] = [];
  const requestedOffsets: Array<number | undefined> = [];
  const sampleFileBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url.includes('/file/bot')) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      res.end(sampleFileBytes);
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (url.endsWith('/getMe')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { id: 99, is_bot: true, username: 'mizan_test_bot', first_name: 'میزان تست' } }));
        return;
      }
      if (url.endsWith('/getUpdates')) {
        const body = JSON.parse(bodyStr || '{}') as { offset?: number };
        requestedOffsets.push(body.offset);
        const filtered = typeof body.offset === 'number'
          ? queue.filter((u) => u.update_id >= body.offset!)
          : queue;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: filtered }));
        return;
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(bodyStr || '{}') as { chat_id: string | number; text: string; reply_markup?: unknown };
        sentMessages.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { message_id: sentMessages.length } }));
        return;
      }
      if (url.endsWith('/answerCallbackQuery')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: true }));
        return;
      }
      if (url.endsWith('/getFile')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { file_id: 'f1', file_path: 'photos/receipt1.jpg', file_size: sampleFileBytes.length } }));
        return;
      }
      if (url.endsWith('/sendDocument')) {
        sentDocs.push(bodyStr.slice(0, 200));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { message_id: 999 } }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, description: 'Not found' }));
    });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  serversToClose.push(server);
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    pushUpdates(list: BotUpdate[]) {
      queue.push(...list);
    },
    sentMessages,
    sentDocs,
    requestedOffsets,
  };
}

describe('Bale & Telegram Bot Integration', () => {
  it('encrypts bot token on disk and never exposes plaintext token in public config or errors', () => {
    const dir = makeTempDir();
    const store = new BotStore({ configDir: dir, allowLoopbackHttp: true });
    const rawToken = '123456789:ABCDEFGH_super_secret_token_987654321';

    const saveRes = store.updatePlatformConfig('bale', {
      enabled: true,
      baseUrl: 'https://tapi.bale.ai',
      token: rawToken,
    });
    assert.equal(saveRes.ok, true);
    if (!saveRes.ok) return;

    assert.equal(saveRes.config.hasToken, true);
    assert.ok(!saveRes.config.tokenMask.includes('super_secret'));

    const rawFile = fs.readFileSync(store.configPath, 'utf8');
    assert.ok(!rawFile.includes(rawToken), 'config.json must never contain plaintext token');

    const dec = store.getDecryptedRuntimeConfig('bale');
    assert.equal(dec.token, rawToken);

    const err = store.recordBotError(
      'bale',
      {
        code: 'TEST',
        title: 'خطای تست',
        cause: 'علت',
        solution: 'راه‌حل',
        technicalDetail: `POST https://tapi.bale.ai/bot${rawToken}/getUpdates failed`,
      },
      rawToken
    );
    assert.ok(!err.technicalDetail.includes(rawToken), 'error log must redact token');
    assert.ok(!redactBotToken(`bot${rawToken}`).includes(rawToken));
  });

  it('enforces one-time pairing codes, hashes them on disk, blocks replay, and respects platform scope', () => {
    const dir = makeTempDir();
    const store = new BotStore({ configDir: dir, allowLoopbackHttp: true });
    const { code } = store.createPairingCode({
      targetUserId: 'usr-1',
      targetUsername: 'ali',
      targetFullName: 'علی رضایی',
      isAdmin: false,
      permissions: { sales_create: true, inventory_view: true },
      platformScope: 'bale',
      ttlMinutes: 15,
      createdByUserId: 'usr-admin',
      createdByName: 'مدیر',
    });

    const stateFileRaw = fs.readFileSync(store.statePath, 'utf8');
    assert.ok(!stateFileRaw.includes(code), 'pairing code must be hashed on disk');

    // Wrong platform rejected
    const wrongPlatform = store.consumePairingCode({
      code,
      platform: 'telegram',
      chatId: '501',
      externalUserId: '501',
      externalFullName: 'Ali',
    });
    assert.equal(wrongPlatform.ok, false);

    // Valid consume succeeds
    const okRes = store.consumePairingCode({
      code,
      platform: 'bale',
      chatId: '501',
      externalUserId: '501',
      externalFullName: 'Ali',
    });
    assert.equal(okRes.ok, true);

    // Replay rejected
    const replay = store.consumePairingCode({
      code,
      platform: 'bale',
      chatId: '999',
      externalUserId: '999',
      externalFullName: 'Intruder',
    });
    assert.equal(replay.ok, false);
  });

  it('runs step-by-step Bale flow, prevents duplicate update_id across restarts, enforces permissions, and notifies on approve/reject', async () => {
    const dir = makeTempDir();
    const mock = await startMockBotApiServer([]);
    const store = new BotStore({ configDir: dir, allowLoopbackHttp: true });
    store.updatePlatformConfig('bale', {
      enabled: true,
      baseUrl: mock.baseUrl,
      token: '111222333:TEST_TOKEN_ABCDEFGHIJKLMNOP',
      pollTimeoutSec: 1,
    });
    store.updateCatalogSnapshot({
      products: [
        { id: 'p-1', sku: 'SKU-101', barcode: '626111', name: 'شیر کم‌چرب', unit: 'عدد', salePrice: 40000, purchasePrice: 30000, stock: 25 },
      ],
      contacts: [
        { id: 'c-1', code: 'C1', name: 'فروشگاه بهار', role: 'customer' },
      ],
      updatedAt: new Date().toISOString(),
    });

    const { code } = store.createPairingCode({
      targetUserId: 'u-cashier',
      targetUsername: 'cashier',
      targetFullName: 'صندوق‌دار فروش',
      isAdmin: false,
      permissions: { sales_create: true, inventory_view: true },
      platformScope: 'bale',
      createdByUserId: 'u-admin',
      createdByName: 'مدیر',
    });

    const manager = new BotManager({ store });

    // 1) Unauthorized message blocked
    mock.pushUpdates([
      {
        update_id: 100,
        message: { message_id: 1, chat: { id: 777 }, from: { id: 777, first_name: 'ناشناس' }, text: 'سلام' },
      },
    ]);
    await manager.pollOnce('bale', 0);
    assert.match(mock.sentMessages[0].text, /مجاز نیست/);

    // 2) Pair user with one-time code
    mock.pushUpdates([
      {
        update_id: 101,
        message: { message_id: 2, chat: { id: 777 }, from: { id: 777, first_name: 'محمد' }, text: code },
      },
    ]);
    await manager.pollOnce('bale', 0);
    assert.ok(store.findLinkedUser('bale', '777'));

    // 3) Permission denied for purchase_invoice
    mock.pushUpdates([
      {
        update_id: 102,
        callback_query: { id: 'cq1', from: { id: 777, first_name: 'محمد' }, message: { message_id: 3, chat: { id: 777 } }, data: 'menu:purchase_invoice' },
      },
    ]);
    await manager.pollOnce('bale', 0);
    assert.ok(mock.sentMessages.some((m) => m.text.includes('مجوز ثبت فاکتور خرید را ندارید')));

    // 4) Step-by-step sales invoice -> draft
    mock.pushUpdates([
      { update_id: 103, callback_query: { id: 'cq2', from: { id: 777, first_name: 'محمد' }, message: { message_id: 4, chat: { id: 777 } }, data: 'menu:sale_invoice' } },
      { update_id: 104, callback_query: { id: 'cq3', from: { id: 777, first_name: 'محمد' }, message: { message_id: 5, chat: { id: 777 } }, data: 'contact:c-1' } },
      { update_id: 105, callback_query: { id: 'cq4', from: { id: 777, first_name: 'محمد' }, message: { message_id: 6, chat: { id: 777 } }, data: 'prod:p-1' } },
      { update_id: 106, message: { message_id: 7, chat: { id: 777 }, from: { id: 777, first_name: 'محمد' }, text: '۳' } },
      { update_id: 107, callback_query: { id: 'cq5', from: { id: 777, first_name: 'محمد' }, message: { message_id: 8, chat: { id: 777 } }, data: 'inv:default_price' } },
      { update_id: 108, callback_query: { id: 'cq6', from: { id: 777, first_name: 'محمد' }, message: { message_id: 9, chat: { id: 777 } }, data: 'inv:submit' } },
    ]);
    await manager.pollOnce('bale', 0);

    const drafts = store.listDrafts({ status: 'draft' });
    assert.equal(drafts.length, 1);
    assert.match(drafts[0].draftCode, /^BOT-/);
    assert.equal(drafts[0].payload.totalAmount, 120000);

    // 5) Simulate restart and replay already-processed update_id 108 -> zero duplicate drafts!
    const storeRestarted = new BotStore({ configDir: dir, allowLoopbackHttp: true });
    const managerRestarted = new BotManager({ store: storeRestarted });
    assert.equal(storeRestarted.getLastUpdateId('bale'), 108);
    await managerRestarted.pollOnce('bale', 0);
    assert.equal(storeRestarted.listDrafts().length, 1);

    // 6) Approve draft -> sender receives official doc number
    const approved = storeRestarted.markDraftApproved(drafts[0].id, {
      officialDocumentNumber: 'INV-1405-0555',
      reviewedByUserId: 'u-admin',
      reviewedByName: 'مدیر کل',
    });
    assert.ok(approved);
    const notifyRes = await managerRestarted.notifyDraftDecision(approved!);
    assert.equal(notifyRes.ok, true);
    assert.ok(mock.sentMessages.some((m) => m.text.includes('INV-1405-0555')));

    // 7) Receipt image upload + rejection notification
    mock.pushUpdates([
      {
        update_id: 109,
        message: {
          message_id: 10,
          chat: { id: 777 },
          from: { id: 777, first_name: 'محمد' },
          photo: [{ file_id: 'f1', file_size: 1200 }],
          caption: 'رسید واریزی ۵۰۰ هزار تومان',
        },
      },
    ]);
    await managerRestarted.pollOnce('bale', 0);
    const imgDraft = storeRestarted.listDrafts({ type: 'receipt_image' })[0];
    assert.ok(imgDraft);
    assert.equal(imgDraft.hasAttachment, true);

    const rejected = storeRestarted.markDraftRejected(imgDraft.id, {
      reason: 'تصویر رسید ناخوانا است',
      reviewedByUserId: 'u-admin',
      reviewedByName: 'مدیر کل',
    });
    assert.ok(rejected);
    await managerRestarted.notifyDraftDecision(rejected!);
    assert.ok(mock.sentMessages.some((m) => m.text.includes('تصویر رسید ناخوانا است')));

    // 8) Audit log captured sender, text, and result
    const logs = storeRestarted.listAuditLogs(50);
    assert.ok(logs.length >= 4);
    assert.ok(logs.some((l) => l.draftCode === drafts[0].draftCode));
  });

  it('builds valid sample Excel template and parses rows while enforcing row-level permissions', () => {
    const buf = buildBotExcelTemplateBuffer();
    assert.ok(buf.length > 100);

    // Admin sees all 4 sample rows valid
    const adminParsed = parseBotExcelBuffer(buf, { isAdmin: true, permissions: {} });
    assert.equal(adminParsed.ok, true);
    if (!adminParsed.ok) return;
    assert.equal(adminParsed.validRows.length, 4);
    assert.equal(adminParsed.invalidRows.length, 0);

    // Sales-only user gets 1 valid row and 3 permission-denied rows
    const salesParsed = parseBotExcelBuffer(buf, { isAdmin: false, permissions: { sales_create: true } });
    assert.equal(salesParsed.ok, true);
    if (!salesParsed.ok) return;
    assert.equal(salesParsed.validRows.length, 1);
    assert.equal(salesParsed.validRows[0].type, 'sale_invoice');
    assert.equal(salesParsed.invalidRows.length, 3);
  });

  it('isolates bot connectivity failures without crashing and logs cause and solution', async () => {
    const dir = makeTempDir();
    const store = new BotStore({ configDir: dir, allowLoopbackHttp: true });
    store.updatePlatformConfig('telegram', {
      enabled: true,
      baseUrl: 'http://127.0.0.1:1', // closed port
      token: '999888777:UNREACHABLE_TOKEN_1234567890',
    });
    const manager = new BotManager({ store });
    const res = await manager.pollOnce('telegram', 0);
    assert.equal(res.ok, false);
    assert.ok(res.cause);
    assert.ok(res.solution);

    const errors = store.listErrors(10);
    assert.equal(errors.length, 1);
    assert.ok(!errors[0].technicalDetail.includes('UNREACHABLE_TOKEN'));
  });
});
