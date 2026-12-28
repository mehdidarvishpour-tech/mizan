import {
  BOT_DRAFT_TYPE_LABELS,
  BOT_PAYMENT_METHOD_LABELS,
  type BotCatalogContactSnapshot,
  type BotCatalogProductSnapshot,
  type BotDraftRecord,
  type BotInvoiceDraftItem,
  type BotLinkedUserRecord,
  type BotPaymentMethod,
  type BotPlatform,
  canUserAccessDraftType,
  canUserInquireStock,
} from '../shared/botTypes.ts';
import type { BotApiClient, BotInlineButton, BotReplyMarkup, BotUpdate } from './botHttpClient.ts';
import type { BotStore } from './botStore.ts';
import { buildBotExcelTemplateBuffer, parseBotExcelBuffer } from './botExcel.ts';

type SessionFlow =
  | 'idle'
  | 'inv_contact'
  | 'inv_product'
  | 'inv_qty'
  | 'inv_price'
  | 'inv_more'
  | 'cash_contact'
  | 'cash_amount'
  | 'cash_method'
  | 'cash_notes'
  | 'receipt_img_wait'
  | 'receipt_img_note'
  | 'stock_query'
  | 'excel_wait';

interface ChatSession {
  flow: SessionFlow;
  docType?: 'sale_invoice' | 'purchase_invoice' | 'receipt' | 'payment';
  contactId?: string;
  contactName?: string;
  pendingProduct?: BotCatalogProductSnapshot;
  pendingQty?: number;
  items: BotInvoiceDraftItem[];
  amount?: number;
  paymentMethod?: BotPaymentMethod;
  pendingDraftAttachment?: {
    relPath: string;
    fileName: string;
    mimeType: string;
    size: number;
    caption?: string;
  };
  updatedAt: number;
}

const SESSION_TTL_MS = 30 * 60 * 1000;

function formatToman(n: number): string {
  return `${Math.round(Number(n) || 0).toLocaleString('en-US')} تومان`;
}

function normalizeDigits(input: string): string {
  return input
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٬,،]/g, '')
    .trim();
}

function parsePositiveNumber(input: string): number | null {
  const n = Number(normalizeDigits(input));
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

function buildMainMenuMarkup(user: BotLinkedUserRecord): BotReplyMarkup {
  const rows: BotInlineButton[][] = [];
  const row1: BotInlineButton[] = [];
  if (canUserAccessDraftType(user, 'sale_invoice')) {
    row1.push({ text: '🧾 فاکتور فروش', callback_data: 'menu:sale_invoice' });
  }
  if (canUserAccessDraftType(user, 'purchase_invoice')) {
    row1.push({ text: '🛒 فاکتور خرید', callback_data: 'menu:purchase_invoice' });
  }
  if (row1.length) rows.push(row1);

  const row2: BotInlineButton[] = [];
  if (canUserAccessDraftType(user, 'receipt')) {
    row2.push({ text: '⬇️ دریافت وجه', callback_data: 'menu:receipt' });
  }
  if (canUserAccessDraftType(user, 'payment')) {
    row2.push({ text: '⬆️ پرداخت وجه', callback_data: 'menu:payment' });
  }
  if (row2.length) rows.push(row2);

  const row3: BotInlineButton[] = [];
  if (canUserAccessDraftType(user, 'receipt_image')) {
    row3.push({ text: '📷 تصویر/PDF فاکتور و رسید', callback_data: 'menu:receipt_image' });
  }
  if (canUserInquireStock(user)) {
    row3.push({ text: '📦 استعلام موجودی و قیمت', callback_data: 'menu:stock_inquiry' });
  }
  if (row3.length) rows.push(row3);

  const row4: BotInlineButton[] = [];
  if (canUserAccessDraftType(user, 'excel_batch')) {
    row4.push({ text: '📊 ورود گروهی اکسل', callback_data: 'menu:excel_batch' });
    row4.push({ text: '📥 دریافت قالب اکسل', callback_data: 'menu:excel_template' });
  }
  if (row4.length) rows.push(row4);

  rows.push([{ text: '🔄 نمایش منو اصلی', callback_data: 'nav:menu' }]);
  return { inline_keyboard: rows };
}

function buildCancelKeyboard(extraRow?: BotInlineButton[]): BotReplyMarkup {
  const rows: BotInlineButton[][] = [];
  if (extraRow?.length) rows.push(extraRow);
  rows.push([{ text: '❌ انصراف و بازگشت به منو', callback_data: 'nav:cancel' }]);
  return { inline_keyboard: rows };
}

function externalSenderName(from?: { first_name?: string; last_name?: string; username?: string }): string {
  if (!from) return 'کاربر ناشناس';
  const full = [from.first_name, from.last_name].filter(Boolean).join(' ').trim();
  if (full) return full;
  if (from.username) return `@${from.username}`;
  return 'کاربر بدون نام';
}

export interface LivePermissionResolver {
  (mizanUserId: string): Promise<{ isAdmin: boolean; permissions: Record<string, boolean>; active: boolean; fullName?: string } | null>;
}

export class BotWorkflowEngine {
  private store: BotStore;
  private sessions = new Map<string, ChatSession>();
  private resolveLiveUser?: LivePermissionResolver;
  private onDraftCreated?: (draft: BotDraftRecord) => void;

  constructor(params: {
    store: BotStore;
    resolveLiveUser?: LivePermissionResolver;
    onDraftCreated?: (draft: BotDraftRecord) => void;
  }) {
    this.store = params.store;
    this.resolveLiveUser = params.resolveLiveUser;
    this.onDraftCreated = params.onDraftCreated;
  }

  private sessionKey(platform: BotPlatform, chatId: string): string {
    return `${platform}:${chatId}`;
  }

  private getSession(platform: BotPlatform, chatId: string): ChatSession {
    const k = this.sessionKey(platform, chatId);
    const existing = this.sessions.get(k);
    if (existing && Date.now() - existing.updatedAt < SESSION_TTL_MS) {
      return existing;
    }
    const fresh: ChatSession = { flow: 'idle', items: [], updatedAt: Date.now() };
    this.sessions.set(k, fresh);
    return fresh;
  }

  private resetSession(platform: BotPlatform, chatId: string): ChatSession {
    const fresh: ChatSession = { flow: 'idle', items: [], updatedAt: Date.now() };
    this.sessions.set(this.sessionKey(platform, chatId), fresh);
    return fresh;
  }

  private async getAuthorizedUser(
    platform: BotPlatform,
    chatId: string
  ): Promise<BotLinkedUserRecord | null> {
    const linked = this.store.findLinkedUser(platform, chatId);
    if (!linked) return null;
    if (this.resolveLiveUser) {
      const live = await this.resolveLiveUser(linked.mizanUserId).catch(() => null);
      if (live) {
        if (!live.active) return null;
        this.store.syncLinkedUserPermissions(linked.mizanUserId, {
          isAdmin: live.isAdmin,
          permissions: live.permissions,
          fullName: live.fullName,
        });
        linked.isAdmin = live.isAdmin;
        linked.permissions = live.permissions;
        if (live.fullName) linked.mizanFullName = live.fullName;
      }
    }
    this.store.touchLinkedUser(platform, chatId);
    return linked;
  }

  private async sendMainMenu(client: BotApiClient, chatId: string, user: BotLinkedUserRecord, header?: string): Promise<void> {
    const text =
      (header ? `${header}\n\n` : '') +
      `👤 کاربر متصل: ${user.mizanFullName}\n` +
      'تمام اسناد ثبت‌شده از طریق ربات به‌صورت «پیش‌نویس» ذخیره می‌شوند و تا تأیید در برنامه، موجودی و حسابداری تغییر نمی‌کند.\n\n' +
      'لطفاً یکی از عملیات زیر را انتخاب کنید:';
    await client.sendMessage({
      chatId,
      text,
      replyMarkup: buildMainMenuMarkup(user),
    });
  }

  async handleUpdate(client: BotApiClient, update: BotUpdate): Promise<void> {
    const platform = client.platform;
    if (this.store.hasProcessedUpdate(platform, update.update_id)) {
      return;
    }

    try {
      if (update.callback_query) {
        await this.handleCallback(client, update);
      } else if (update.message) {
        await this.handleMessage(client, update);
      }
    } finally {
      // Persist update_id once handled so reconnects/restarts never double-process
      this.store.markUpdateProcessed(platform, update.update_id);
    }
  }

  private async handleCallback(client: BotApiClient, update: BotUpdate): Promise<void> {
    const cq = update.callback_query!;
    const data = String(cq.data || '').trim();
    const chatId = String(cq.message?.chat?.id ?? cq.from.id);
    const senderName = externalSenderName(cq.from);

    await client.answerCallbackQuery(cq.id);

    const user = await this.getAuthorizedUser(client.platform, chatId);
    if (!user) {
      await client.sendMessage({
        chatId,
        text: '⛔ این حساب به هیچ کاربری در «میزان» متصل نیست.\nلطفاً کد یک‌بارمصرف دریافتی از مدیر را ارسال کنید.',
      });
      this.store.appendAuditLog({
        platform: client.platform,
        updateId: update.update_id,
        chatId,
        senderExternalName: senderName,
        text: `[دکمه] ${data}`,
        action: 'unauthorized_callback',
        result: 'رد شد (کاربر متصل نیست)',
        ok: false,
      });
      return;
    }

    const session = this.getSession(client.platform, chatId);
    session.updatedAt = Date.now();

    if (data === 'nav:menu' || data === 'nav:cancel') {
      this.resetSession(client.platform, chatId);
      await this.sendMainMenu(
        client,
        chatId,
        user,
        data === 'nav:cancel' ? 'عملیات لغو شد.' : undefined
      );
      return;
    }

    if (data === 'menu:excel_template') {
      if (!canUserAccessDraftType(user, 'excel_batch')) {
        await client.sendMessage({ chatId, text: '⛔ شما مجوز ورود گروهی اکسل را ندارید.' });
        return;
      }
      const buf = buildBotExcelTemplateBuffer();
      await client.sendDocument({
        chatId,
        fileName: 'mizan-bot-template.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        content: buf,
        caption: 'قالب نمونه ورود گروهی اکسل. پس از تکمیل، فایل .xlsx را برای ربات بفرستید.',
      });
      this.store.appendAuditLog({
        platform: client.platform,
        updateId: update.update_id,
        chatId,
        senderExternalName: senderName,
        mizanUsername: user.mizanUsername,
        mizanFullName: user.mizanFullName,
        text: 'دریافت قالب اکسل',
        action: 'excel_template',
        result: 'قالب اکسل ارسال شد',
        ok: true,
      });
      return;
    }

    if (data === 'menu:sale_invoice' || data === 'menu:purchase_invoice') {
      const docType = data === 'menu:sale_invoice' ? 'sale_invoice' : 'purchase_invoice';
      if (!canUserAccessDraftType(user, docType)) {
        await client.sendMessage({
          chatId,
          text: `⛔ شما مجوز ثبت ${BOT_DRAFT_TYPE_LABELS[docType]} را ندارید.`,
        });
        return;
      }
      const next = this.resetSession(client.platform, chatId);
      next.flow = 'inv_contact';
      next.docType = docType;
      await this.promptContactSelection(client, chatId, docType);
      return;
    }

    if (data === 'menu:receipt' || data === 'menu:payment') {
      const docType = data === 'menu:receipt' ? 'receipt' : 'payment';
      if (!canUserAccessDraftType(user, docType)) {
        await client.sendMessage({
          chatId,
          text: `⛔ شما مجوز ثبت ${BOT_DRAFT_TYPE_LABELS[docType]} را ندارید.`,
        });
        return;
      }
      const next = this.resetSession(client.platform, chatId);
      next.flow = 'cash_contact';
      next.docType = docType;
      await this.promptContactSelection(client, chatId, docType);
      return;
    }

    if (data === 'menu:receipt_image') {
      if (!canUserAccessDraftType(user, 'receipt_image')) {
        await client.sendMessage({ chatId, text: '⛔ شما مجوز ثبت تصویر رسید را ندارید.' });
        return;
      }
      const next = this.resetSession(client.platform, chatId);
      next.flow = 'receipt_img_wait';
      await client.sendMessage({
        chatId,
        text: '📷 لطفاً تصویر رسید (عکس یا فایل تصویر/PDF) را ارسال کنید:',
        replyMarkup: buildCancelKeyboard(),
      });
      return;
    }

    if (data === 'menu:stock_inquiry') {
      if (!canUserInquireStock(user)) {
        await client.sendMessage({ chatId, text: '⛔ شما مجوز استعلام موجودی و قیمت را ندارید.' });
        return;
      }
      const next = this.resetSession(client.platform, chatId);
      next.flow = 'stock_query';
      await client.sendMessage({
        chatId,
        text: '🔎 نام، کد کالا (SKU) یا بارکد را برای استعلام موجودی و قیمت تایپ کنید:',
        replyMarkup: buildCancelKeyboard(),
      });
      return;
    }

    if (data === 'menu:excel_batch') {
      if (!canUserAccessDraftType(user, 'excel_batch')) {
        await client.sendMessage({ chatId, text: '⛔ شما مجوز ورود گروهی اکسل را ندارید.' });
        return;
      }
      const next = this.resetSession(client.platform, chatId);
      next.flow = 'excel_wait';
      await client.sendMessage({
        chatId,
        text: '📊 فایل اکسل (.xlsx) تکمیل‌شده طبق قالب نمونه را ارسال کنید.\nاگر قالب را ندارید روی دکمه «دریافت قالب اکسل» بزنید.',
        replyMarkup: buildCancelKeyboard([{ text: '📥 دریافت قالب اکسل', callback_data: 'menu:excel_template' }]),
      });
      return;
    }

    // Contact pick button
    if (data.startsWith('contact:')) {
      const targetId = data.slice('contact:'.length);
      const catalog = this.store.getCatalogSnapshot();
      const contact = catalog.contacts.find((c) => c.id === targetId);
      const name = targetId === '__walkin__' ? 'مشتری رهگذر' : contact?.name || targetId;
      session.contactId = contact?.id;
      session.contactName = name;
      if (session.flow === 'inv_contact') {
        session.flow = 'inv_product';
        await this.promptProductSelection(client, chatId);
      } else if (session.flow === 'cash_contact') {
        session.flow = 'cash_amount';
        await client.sendMessage({
          chatId,
          text: `طرف‌حساب: ${name}\n💰 مبلغ را به تومان وارد کنید (مثلاً 250000):`,
          replyMarkup: buildCancelKeyboard(),
        });
      }
      return;
    }

    // Product pick button
    if (data.startsWith('prod:') && session.flow === 'inv_product') {
      const pid = data.slice('prod:'.length);
      const prod = this.store.getCatalogSnapshot().products.find((p) => p.id === pid);
      if (!prod) {
        await client.sendMessage({ chatId, text: 'کالا در کاتالوگ یافت نشد. نام یا بارکد را تایپ کنید.' });
        return;
      }
      session.pendingProduct = prod;
      session.flow = 'inv_qty';
      await client.sendMessage({
        chatId,
        text: `📦 کالا: ${prod.name}\nموجودی فعلی: ${prod.stock} ${prod.unit}\nتعداد را وارد کنید:`,
        replyMarkup: buildCancelKeyboard(),
      });
      return;
    }

    // Default price confirmation
    if (data === 'inv:default_price' && session.flow === 'inv_price' && session.pendingProduct) {
      const defaultPrice =
        session.docType === 'purchase_invoice'
          ? session.pendingProduct.purchasePrice || session.pendingProduct.salePrice
          : session.pendingProduct.salePrice;
      await this.commitInvoiceItemStep(client, chatId, session, defaultPrice);
      return;
    }

    if (data === 'inv:add_more' && session.flow === 'inv_more') {
      session.flow = 'inv_product';
      await this.promptProductSelection(client, chatId);
      return;
    }

    if (data === 'inv:submit' && session.flow === 'inv_more' && session.docType && session.items.length > 0) {
      const totalAmount = session.items.reduce((s, it) => s + it.lineTotal, 0);
      const label = BOT_DRAFT_TYPE_LABELS[session.docType];
      const summary = `${label} - ${session.contactName || 'نامشخص'} (${session.items.length} قلم - ${formatToman(totalAmount)})`;
      const draft = this.store.createDraft({
        type: session.docType,
        platform: client.platform,
        chatId,
        senderExternalUserId: String(cq.from.id),
        senderExternalName: senderName,
        mizanUserId: user.mizanUserId,
        mizanUsername: user.mizanUsername,
        mizanFullName: user.mizanFullName,
        summary,
        payload: {
          contactId: session.contactId,
          contactName: session.contactName || 'نامشخص',
          items: session.items,
          totalAmount,
          date: new Date().toISOString().slice(0, 10),
        },
      });
      this.onDraftCreated?.(draft);
      this.store.appendAuditLog({
        platform: client.platform,
        updateId: update.update_id,
        chatId,
        senderExternalName: senderName,
        mizanUsername: user.mizanUsername,
        mizanFullName: user.mizanFullName,
        text: summary,
        action: `draft_${session.docType}`,
        result: `پیش‌نویس ثبت شد: ${draft.draftCode}`,
        draftCode: draft.draftCode,
        ok: true,
      });
      this.resetSession(client.platform, chatId);
      await this.sendMainMenu(
        client,
        chatId,
        user,
        `✅ پیش‌نویس ثبت شد.\nکد پیش‌نویس: ${draft.draftCode}\nنوع: ${label}\nمبلغ کل: ${formatToman(totalAmount)}\n\nتا تأیید در برنامه، موجودی و حسابداری تغییر نمی‌کند. نتیجه تأیید یا رد به همین چت ارسال خواهد شد.`
      );
      return;
    }

    if (data.startsWith('pay:') && session.flow === 'cash_method') {
      const method = data.slice('pay:'.length) as BotPaymentMethod;
      if (!BOT_PAYMENT_METHOD_LABELS[method]) return;
      session.paymentMethod = method;
      session.flow = 'cash_notes';
      await client.sendMessage({
        chatId,
        text: `روش: ${BOT_PAYMENT_METHOD_LABELS[method]}\nتوضیحات یا شماره پیگیری را وارد کنید (یا دکمه «ثبت بدون توضیح» را بزنید):`,
        replyMarkup: buildCancelKeyboard([{ text: '✅ ثبت پیش‌نویس بدون توضیح', callback_data: 'cash:submit_empty' }]),
      });
      return;
    }

    if (data === 'cash:submit_empty' && session.flow === 'cash_notes') {
      await this.finalizeCashDraft(client, chatId, user, senderName, String(cq.from.id), update.update_id, session, '');
      return;
    }

    if (data === 'img:submit_empty' && session.flow === 'receipt_img_note') {
      await this.finalizeReceiptImageDraft(
        client,
        chatId,
        user,
        senderName,
        String(cq.from.id),
        update.update_id,
        session,
        session.pendingDraftAttachment?.caption || ''
      );
    }
  }

  private async handleMessage(client: BotApiClient, update: BotUpdate): Promise<void> {
    const msg = update.message!;
    const chatId = String(msg.chat.id);
    const senderId = String(msg.from?.id ?? chatId);
    const senderName = externalSenderName(msg.from);
    const text = (msg.text || msg.caption || '').trim();

    // Check pairing command or code entry for unlinked users
    const user = await this.getAuthorizedUser(client.platform, chatId);
    if (!user) {
      const pairMatch = /^\/pair\s+([A-Za-z0-9]{6,12})$/i.exec(text) || (/^[A-Za-z0-9]{8}$/.exec(text) ? [text, text] : null);
      if (pairMatch) {
        const res = this.store.consumePairingCode({
          code: pairMatch[1],
          platform: client.platform,
          chatId,
          externalUserId: senderId,
          externalUsername: msg.from?.username,
          externalFullName: senderName,
        });
        if (!res.ok) {
          await client.sendMessage({ chatId, text: `⛔ ${res.error}` });
          this.store.appendAuditLog({
            platform: client.platform,
            updateId: update.update_id,
            chatId,
            senderExternalName: senderName,
            text: '[تلاش اتصال با کد]',
            action: 'pairing_failed',
            result: res.error,
            ok: false,
          });
          return;
        }
        this.store.appendAuditLog({
          platform: client.platform,
          updateId: update.update_id,
          chatId,
          senderExternalName: senderName,
          mizanUsername: res.linkedUser.mizanUsername,
          mizanFullName: res.linkedUser.mizanFullName,
          text: '/pair [کد یک‌بارمصرف]',
          action: 'pairing_success',
          result: `اتصال موفق به کاربر ${res.linkedUser.mizanFullName}`,
          ok: true,
        });
        await this.sendMainMenu(
          client,
          chatId,
          res.linkedUser,
          `✅ اتصال حساب شما با کاربر «${res.linkedUser.mizanFullName}» با موفقیت انجام شد.`
        );
        return;
      }

      await client.sendMessage({
        chatId,
        text:
          '👋 به ربات «میزان» خوش آمدید.\n' +
          '⛔ این حساب هنوز مجاز نیست.\n\n' +
          'برای اتصال:\n۱) از مدیر سیستم در بخش «ربات بله و تلگرام» یک کد اتصال یک‌بارمصرف دریافت کنید.\n۲) کد ۸ کاراکتری را همین‌جا ارسال نمایید.',
      });
      this.store.appendAuditLog({
        platform: client.platform,
        updateId: update.update_id,
        chatId,
        senderExternalName: senderName,
        text: text || '[پیام غیرمتنی]',
        action: 'unauthorized_message',
        result: 'رد شد (نیاز به کد یک‌بارمصرف)',
        ok: false,
      });
      return;
    }

    if (text === '/start' || text === '/menu' || text === 'منو') {
      this.resetSession(client.platform, chatId);
      await this.sendMainMenu(client, chatId, user);
      return;
    }

    if (text === '/cancel' || text === 'انصراف') {
      this.resetSession(client.platform, chatId);
      await this.sendMainMenu(client, chatId, user, 'عملیات لغو شد.');
      return;
    }

    const session = this.getSession(client.platform, chatId);
    session.updatedAt = Date.now();

    // Handle Excel document upload (works directly or inside excel_wait flow)
    if (msg.document && (session.flow === 'excel_wait' || /\.xlsx?$/i.test(msg.document.file_name || ''))) {
      await this.handleExcelUpload(client, msg.document, chatId, senderId, senderName, user, update.update_id);
      return;
    }

    // Handle receipt/supplier invoice upload (photo or image/pdf document directly or inside flow)
    const isInvoiceOrReceiptDoc = Boolean(
      msg.document &&
        (session.flow === 'receipt_img_wait' ||
          msg.document.mime_type === 'application/pdf' ||
          (msg.document.mime_type || '').startsWith('image/') ||
          /\.(pdf|jpe?g|png|webp)$/i.test(msg.document.file_name || ''))
    );
    if (msg.photo?.length || isInvoiceOrReceiptDoc) {
      await this.handleReceiptImageUpload(client, update, chatId, senderId, senderName, user, session);
      return;
    }

    // Step-by-step text inputs
    if (session.flow === 'stock_query') {
      await this.handleStockInquiry(client, chatId, text, user, senderName, update.update_id);
      return;
    }

    if (session.flow === 'inv_contact' || session.flow === 'cash_contact') {
      const contactQuery = text.trim();
      if (!contactQuery) {
        await client.sendMessage({ chatId, text: 'لطفاً نام طرف‌حساب را وارد کنید.' });
        return;
      }
      const matches = this.store
        .getCatalogSnapshot()
        .contacts.filter((c) => c.name.toLowerCase().includes(contactQuery.toLowerCase()))
        .slice(0, 6);
      if (matches.length > 0 && matches[0].name.toLowerCase() !== contactQuery.toLowerCase()) {
        await client.sendMessage({
          chatId,
          text: `نتایج جستجو برای «${contactQuery}» را انتخاب کنید یا برای ثبت نام جدید روی آن بزنید:`,
          replyMarkup: buildCancelKeyboard(
            matches.map((c) => ({ text: c.name.slice(0, 28), callback_data: `contact:${c.id}` })).slice(0, 2)
          ),
        });
        session.contactName = contactQuery;
        if (matches.length === 1) {
          session.contactId = matches[0].id;
          session.contactName = matches[0].name;
          if (session.flow === 'inv_contact') {
            session.flow = 'inv_product';
            await this.promptProductSelection(client, chatId);
          } else {
            session.flow = 'cash_amount';
            await client.sendMessage({
              chatId,
              text: `طرف‌حساب: ${session.contactName}\n💰 مبلغ را به تومان وارد کنید:`,
              replyMarkup: buildCancelKeyboard(),
            });
          }
          return;
        }
        // Let user proceed by exact text if they want
      }
      session.contactId = matches[0]?.id;
      session.contactName = matches[0]?.name || contactQuery;
      if (session.flow === 'inv_contact') {
        session.flow = 'inv_product';
        await this.promptProductSelection(client, chatId);
      } else {
        session.flow = 'cash_amount';
        await client.sendMessage({
          chatId,
          text: `طرف‌حساب: ${session.contactName}\n💰 مبلغ را به تومان وارد کنید:`,
          replyMarkup: buildCancelKeyboard(),
        });
      }
      return;
    }

    if (session.flow === 'inv_product') {
      const q = normalizeDigits(text).toLowerCase();
      const products = this.store.getCatalogSnapshot().products;
      const matches = products.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && normalizeDigits(p.barcode) === q)
      );
      if (matches.length === 0) {
        await client.sendMessage({
          chatId,
          text: `کالایی با عبارت «${text}» در فهرست پیدا نشد. نام یا بارکد دقیق‌تری وارد کنید:`,
          replyMarkup: buildCancelKeyboard(),
        });
        return;
      }
      if (matches.length === 1) {
        session.pendingProduct = matches[0];
        session.flow = 'inv_qty';
        await client.sendMessage({
          chatId,
          text: `📦 کالا: ${matches[0].name}\nموجودی فعلی: ${matches[0].stock} ${matches[0].unit}\nتعداد را وارد کنید:`,
          replyMarkup: buildCancelKeyboard(),
        });
        return;
      }
      const rows = matches.slice(0, 6).map((p) => [
        { text: `${p.name.slice(0, 30)} (${formatToman(p.salePrice)})`, callback_data: `prod:${p.id}` },
      ]);
      rows.push([{ text: '❌ انصراف', callback_data: 'nav:cancel' }]);
      await client.sendMessage({
        chatId,
        text: 'چند کالا پیدا شد؛ لطفاً انتخاب کنید:',
        replyMarkup: { inline_keyboard: rows },
      });
      return;
    }

    if (session.flow === 'inv_qty' && session.pendingProduct) {
      const qty = parsePositiveNumber(text);
      if (!qty) {
        await client.sendMessage({ chatId, text: 'لطفاً تعداد را به‌صورت عدد مثبت وارد کنید (مثلاً 2 یا 1.5):' });
        return;
      }
      session.pendingQty = Number(qty.toFixed(3));
      session.flow = 'inv_price';
      const defaultPrice =
        session.docType === 'purchase_invoice'
          ? session.pendingProduct.purchasePrice || session.pendingProduct.salePrice
          : session.pendingProduct.salePrice;
      await client.sendMessage({
        chatId,
        text: `تعداد: ${session.pendingQty} ${session.pendingProduct.unit}\nقیمت واحد را به تومان وارد کنید یا روی قیمت پیش‌فرض بزنید:`,
        replyMarkup: buildCancelKeyboard([
          { text: `قیمت پیش‌فرض: ${formatToman(defaultPrice)}`, callback_data: 'inv:default_price' },
        ]),
      });
      return;
    }

    if (session.flow === 'inv_price' && session.pendingProduct) {
      const price = parsePositiveNumber(text);
      if (!price) {
        await client.sendMessage({ chatId, text: 'لطفاً قیمت واحد را به‌صورت عدد مثبت وارد کنید:' });
        return;
      }
      await this.commitInvoiceItemStep(client, chatId, session, Math.round(price));
      return;
    }

    if (session.flow === 'cash_amount') {
      const amount = parsePositiveNumber(text);
      if (!amount) {
        await client.sendMessage({ chatId, text: 'لطفاً مبلغ را به‌صورت عدد مثبت وارد کنید:' });
        return;
      }
      session.amount = Math.round(amount);
      session.flow = 'cash_method';
      await client.sendMessage({
        chatId,
        text: `مبلغ: ${formatToman(session.amount)}\nروش ${session.docType === 'receipt' ? 'دریافت' : 'پرداخت'} را انتخاب کنید:`,
        replyMarkup: {
          inline_keyboard: [
            [
              { text: 'نقدی', callback_data: 'pay:cash' },
              { text: 'کارت‌خوان', callback_data: 'pay:pos' },
            ],
            [
              { text: 'کارت‌به‌کارت', callback_data: 'pay:card_to_card' },
              { text: 'چک', callback_data: 'pay:check' },
            ],
            [{ text: '❌ انصراف', callback_data: 'nav:cancel' }],
          ],
        },
      });
      return;
    }

    if (session.flow === 'cash_notes') {
      await this.finalizeCashDraft(client, chatId, user, senderName, senderId, update.update_id, session, text);
      return;
    }

    if (session.flow === 'receipt_img_note') {
      await this.finalizeReceiptImageDraft(client, chatId, user, senderName, senderId, update.update_id, session, text);
      return;
    }

    await this.sendMainMenu(client, chatId, user);
  }

  private async promptContactSelection(
    client: BotApiClient,
    chatId: string,
    docType: 'sale_invoice' | 'purchase_invoice' | 'receipt' | 'payment'
  ): Promise<void> {
    const contacts: BotCatalogContactSnapshot[] = this.store.getCatalogSnapshot().contacts;
    const rows: BotInlineButton[][] = [];
    if (docType === 'sale_invoice' || docType === 'receipt') {
      rows.push([{ text: 'مشتری رهگذر', callback_data: 'contact:__walkin__' }]);
    }
    const subset = contacts.slice(0, 6);
    for (let i = 0; i < subset.length; i += 2) {
      const pair: BotInlineButton[] = [
        { text: subset[i].name.slice(0, 24), callback_data: `contact:${subset[i].id}` },
      ];
      if (subset[i + 1]) {
        pair.push({ text: subset[i + 1].name.slice(0, 24), callback_data: `contact:${subset[i + 1].id}` });
      }
      rows.push(pair);
    }
    rows.push([{ text: '❌ انصراف', callback_data: 'nav:cancel' }]);
    await client.sendMessage({
      chatId,
      text: `📋 شروع ثبت پیش‌نویس «${BOT_DRAFT_TYPE_LABELS[docType]}»\nطرف‌حساب را از دکمه‌های زیر انتخاب کنید یا نامش را تایپ نمایید:`,
      replyMarkup: { inline_keyboard: rows },
    });
  }

  private async promptProductSelection(client: BotApiClient, chatId: string): Promise<void> {
    const products = this.store.getCatalogSnapshot().products.slice(0, 6);
    const rows: BotInlineButton[][] = products.map((p) => [
      { text: `${p.name.slice(0, 28)} | ${formatToman(p.salePrice)}`, callback_data: `prod:${p.id}` },
    ]);
    rows.push([{ text: '❌ انصراف', callback_data: 'nav:cancel' }]);
    await client.sendMessage({
      chatId,
      text: '📦 کالا را از لیست زیر انتخاب کنید یا نام/بارکد/SKU را تایپ کنید:',
      replyMarkup: { inline_keyboard: rows },
    });
  }

  private async commitInvoiceItemStep(
    client: BotApiClient,
    chatId: string,
    session: ChatSession,
    unitPrice: number
  ): Promise<void> {
    const prod = session.pendingProduct!;
    const qty = session.pendingQty || 1;
    const lineTotal = Math.round(qty * unitPrice);
    session.items.push({
      productId: prod.id,
      productName: prod.name,
      sku: prod.sku,
      barcode: prod.barcode,
      unit: prod.unit,
      quantity: qty,
      unitPrice,
      lineTotal,
    });
    session.pendingProduct = undefined;
    session.pendingQty = undefined;
    session.flow = 'inv_more';

    const total = session.items.reduce((s, it) => s + it.lineTotal, 0);
    const lines = session.items
      .map((it, idx) => `${idx + 1}) ${it.productName} × ${it.quantity} = ${formatToman(it.lineTotal)}`)
      .join('\n');
    await client.sendMessage({
      chatId,
      text: `✅ قلم اضافه شد.\n\n${lines}\n\nجمع کل پیش‌نویس: ${formatToman(total)}`,
      replyMarkup: {
        inline_keyboard: [
          [{ text: '➕ افزودن کالای دیگر', callback_data: 'inv:add_more' }],
          [{ text: '📝 ثبت پیش‌نویس', callback_data: 'inv:submit' }],
          [{ text: '❌ انصراف', callback_data: 'nav:cancel' }],
        ],
      },
    });
  }

  private async finalizeCashDraft(
    client: BotApiClient,
    chatId: string,
    user: BotLinkedUserRecord,
    senderName: string,
    senderId: string,
    updateId: number,
    session: ChatSession,
    notes: string
  ): Promise<void> {
    const docType = session.docType === 'payment' ? 'payment' : 'receipt';
    const method = session.paymentMethod || 'cash';
    const amount = session.amount || 0;
    const label = BOT_DRAFT_TYPE_LABELS[docType];
    const summary = `${label} - ${session.contactName || 'نامشخص'} (${formatToman(amount)} - ${BOT_PAYMENT_METHOD_LABELS[method]})`;
    const draft = this.store.createDraft({
      type: docType,
      platform: client.platform,
      chatId,
      senderExternalUserId: senderId,
      senderExternalName: senderName,
      mizanUserId: user.mizanUserId,
      mizanUsername: user.mizanUsername,
      mizanFullName: user.mizanFullName,
      summary,
      payload: {
        contactId: session.contactId,
        contactName: session.contactName || 'نامشخص',
        amount,
        paymentMethod: method,
        date: new Date().toISOString().slice(0, 10),
        notes: notes.trim() || undefined,
      },
    });
    this.onDraftCreated?.(draft);
    this.store.appendAuditLog({
      platform: client.platform,
      updateId,
      chatId,
      senderExternalName: senderName,
      mizanUsername: user.mizanUsername,
      mizanFullName: user.mizanFullName,
      text: summary,
      action: `draft_${docType}`,
      result: `پیش‌نویس ثبت شد: ${draft.draftCode}`,
      draftCode: draft.draftCode,
      ok: true,
    });
    this.resetSession(client.platform, chatId);
    await this.sendMainMenu(
      client,
      chatId,
      user,
      `✅ پیش‌نویس ثبت شد.\nکد پیش‌نویس: ${draft.draftCode}\nنوع: ${label}\nمبلغ: ${formatToman(amount)}`
    );
  }

  private async handleReceiptImageUpload(
    client: BotApiClient,
    update: BotUpdate,
    chatId: string,
    senderId: string,
    senderName: string,
    user: BotLinkedUserRecord,
    session: ChatSession
  ): Promise<void> {
    if (!canUserAccessDraftType(user, 'receipt_image')) {
      await client.sendMessage({ chatId, text: '⛔ شما مجوز ثبت تصویر رسید را ندارید.' });
      return;
    }
    const msg = update.message!;
    const photoArr = msg.photo;
    const fileId = photoArr?.length ? photoArr[photoArr.length - 1].file_id : msg.document?.file_id;
    const origName = msg.document?.file_name || 'receipt.jpg';
    const rawMime = (msg.document?.mime_type || '').toLowerCase().trim();
    const isPdfDoc = rawMime === 'application/pdf' || /\.pdf$/i.test(origName);
    const mimeType = isPdfDoc
      ? 'application/pdf'
      : rawMime.startsWith('image/')
        ? rawMime
        : /\.png$/i.test(origName)
          ? 'image/png'
          : /\.webp$/i.test(origName)
            ? 'image/webp'
            : 'image/jpeg';
    if (!fileId) {
      await client.sendMessage({ chatId, text: 'فایل تصویری یا PDF معتبر یافت نشد.' });
      return;
    }
    const fileInfo = await client.getFile(fileId);
    if (!fileInfo.file_path) {
      await client.sendMessage({ chatId, text: 'دریافت مسیر فایل از پیام‌رسان ناموفق بود.' });
      return;
    }
    const content = await client.downloadFile(fileInfo.file_path);
    const maxBytes = 10 * 1024 * 1024;
    if (content.length > maxBytes) {
      await client.sendMessage({
        chatId,
        text: '⛔ حجم فایل بیش از ۱۰ مگابایت است. لطفاً فایل کم‌حجم‌تر یا تصویر واضح‌تری ارسال کنید.',
      });
      return;
    }
    const relPath = this.store.saveAttachmentBuffer(content, origName);
    session.pendingDraftAttachment = {
      relPath,
      fileName: origName,
      mimeType,
      size: content.length,
      caption: msg.caption?.trim() || undefined,
    };
    session.flow = 'receipt_img_note';
    if (msg.caption?.trim()) {
      await this.finalizeReceiptImageDraft(
        client,
        chatId,
        user,
        senderName,
        senderId,
        update.update_id,
        session,
        msg.caption.trim()
      );
      return;
    }
    const label = isPdfDoc ? 'فایل PDF فاکتور' : 'تصویر فاکتور/رسید';
    await client.sendMessage({
      chatId,
      text: `📎 ${label} دریافت شد. نام تأمین‌کننده یا توضیح کوتاهی بنویسید (یا دکمه زیر را بزنید؛ سپس در نرم‌افزار از بخش «فاکتور خرید ← عکس / PDF / بله» قابل استخراج و ثبت است):`,
      replyMarkup: buildCancelKeyboard([
        { text: '✅ ثبت پیش‌نویس فایل', callback_data: 'img:submit_empty' },
      ]),
    });
  }

  private async finalizeReceiptImageDraft(
    client: BotApiClient,
    chatId: string,
    user: BotLinkedUserRecord,
    senderName: string,
    senderId: string,
    updateId: number,
    session: ChatSession,
    notes: string
  ): Promise<void> {
    const att = session.pendingDraftAttachment;
    if (!att) {
      await this.sendMainMenu(client, chatId, user);
      return;
    }
    const summary = `تصویر رسید${notes ? ` - ${notes.slice(0, 60)}` : ''}`;
    const draft = this.store.createDraft({
      type: 'receipt_image',
      platform: client.platform,
      chatId,
      senderExternalUserId: senderId,
      senderExternalName: senderName,
      mizanUserId: user.mizanUserId,
      mizanUsername: user.mizanUsername,
      mizanFullName: user.mizanFullName,
      summary,
      payload: {
        attachmentFileName: att.fileName,
        attachmentMimeType: att.mimeType,
        attachmentSize: att.size,
        caption: notes.trim() || undefined,
        notes: notes.trim() || undefined,
        date: new Date().toISOString().slice(0, 10),
      },
      attachmentRelPath: att.relPath,
    });
    this.onDraftCreated?.(draft);
    this.store.appendAuditLog({
      platform: client.platform,
      updateId,
      chatId,
      senderExternalName: senderName,
      mizanUsername: user.mizanUsername,
      mizanFullName: user.mizanFullName,
      text: summary,
      action: 'draft_receipt_image',
      result: `پیش‌نویس تصویر رسید ثبت شد: ${draft.draftCode}`,
      draftCode: draft.draftCode,
      ok: true,
    });
    this.resetSession(client.platform, chatId);
    await this.sendMainMenu(
      client,
      chatId,
      user,
      `✅ تصویر رسید به‌صورت پیش‌نویس ثبت شد.\nکد پیش‌نویس: ${draft.draftCode}`
    );
  }

  private async handleStockInquiry(
    client: BotApiClient,
    chatId: string,
    query: string,
    user: BotLinkedUserRecord,
    senderName: string,
    updateId: number
  ): Promise<void> {
    if (!canUserInquireStock(user)) {
      await client.sendMessage({ chatId, text: '⛔ شما مجوز استعلام موجودی را ندارید.' });
      return;
    }
    const q = normalizeDigits(query).toLowerCase();
    const products = this.store.getCatalogSnapshot().products;
    const matches = products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && normalizeDigits(p.barcode) === q)
      )
      .slice(0, 8);

    const reply =
      matches.length === 0
        ? `کالایی با عبارت «${query}» یافت نشد.`
        : matches
            .map(
              (p) =>
                `📦 ${p.name}\nکد: ${p.sku}${p.barcode ? ` | بارکد: ${p.barcode}` : ''}\nقیمت فروش: ${formatToman(p.salePrice)}\nموجودی: ${p.stock} ${p.unit}`
            )
            .join('\n\n────────────\n\n');

    this.store.appendAuditLog({
      platform: client.platform,
      updateId,
      chatId,
      senderExternalName: senderName,
      mizanUsername: user.mizanUsername,
      mizanFullName: user.mizanFullName,
      text: `استعلام: ${query}`,
      action: 'stock_inquiry',
      result: `${matches.length} کالا یافت شد`,
      ok: true,
    });

    await client.sendMessage({
      chatId,
      text: reply,
      replyMarkup: buildCancelKeyboard([{ text: '🔎 استعلام جدید', callback_data: 'menu:stock_inquiry' }]),
    });
  }

  private async handleExcelUpload(
    client: BotApiClient,
    doc: { file_id: string; file_name?: string; mime_type?: string },
    chatId: string,
    senderId: string,
    senderName: string,
    user: BotLinkedUserRecord,
    updateId: number
  ): Promise<void> {
    if (!canUserAccessDraftType(user, 'excel_batch')) {
      await client.sendMessage({ chatId, text: '⛔ شما مجوز ورود گروهی اکسل را ندارید.' });
      return;
    }
    const fileInfo = await client.getFile(doc.file_id);
    if (!fileInfo.file_path) {
      await client.sendMessage({ chatId, text: 'دریافت فایل اکسل از پیام‌رسان ناموفق بود.' });
      return;
    }
    const buf = await client.downloadFile(fileInfo.file_path);
    const parsed = parseBotExcelBuffer(buf, user);
    if (!parsed.ok) {
      await client.sendMessage({ chatId, text: `⛔ ${parsed.error}` });
      this.store.appendAuditLog({
        platform: client.platform,
        updateId,
        chatId,
        senderExternalName: senderName,
        mizanUsername: user.mizanUsername,
        mizanFullName: user.mizanFullName,
        text: doc.file_name || 'excel.xlsx',
        action: 'excel_parse_failed',
        result: parsed.error,
        ok: false,
      });
      return;
    }
    if (parsed.validRows.length === 0) {
      const sampleErr = parsed.invalidRows
        .slice(0, 5)
        .map((e) => `سطر ${e.rowNumber}: ${e.reason}`)
        .join('\n');
      await client.sendMessage({
        chatId,
        text: `⛔ هیچ سطر معتبری در فایل اکسل یافت نشد.\n\n${sampleErr}`,
      });
      return;
    }

    const relPath = this.store.saveAttachmentBuffer(buf, doc.file_name || 'batch.xlsx');
    const summary = `اکسل گروهی: ${parsed.validRows.length} سطر معتبر${parsed.invalidRows.length ? ` و ${parsed.invalidRows.length} سطر نامعتبر` : ''}`;
    const draft = this.store.createDraft({
      type: 'excel_batch',
      platform: client.platform,
      chatId,
      senderExternalUserId: senderId,
      senderExternalName: senderName,
      mizanUserId: user.mizanUserId,
      mizanUsername: user.mizanUsername,
      mizanFullName: user.mizanFullName,
      summary,
      payload: {
        excelFileName: doc.file_name || 'batch.xlsx',
        rows: parsed.validRows,
        invalidRows: parsed.invalidRows,
        date: new Date().toISOString().slice(0, 10),
      },
      attachmentRelPath: relPath,
    });
    this.onDraftCreated?.(draft);
    this.store.appendAuditLog({
      platform: client.platform,
      updateId,
      chatId,
      senderExternalName: senderName,
      mizanUsername: user.mizanUsername,
      mizanFullName: user.mizanFullName,
      text: doc.file_name || 'batch.xlsx',
      action: 'draft_excel_batch',
      result: `پیش‌نویس اکسل ثبت شد: ${draft.draftCode} (${parsed.validRows.length} سطر)`,
      draftCode: draft.draftCode,
      ok: true,
    });
    this.resetSession(client.platform, chatId);

    const errPreview = parsed.invalidRows.length
      ? `\n\n⚠️ سطرهای ردشده (${parsed.invalidRows.length}):\n` +
        parsed.invalidRows
          .slice(0, 5)
          .map((e) => `• سطر ${e.rowNumber}: ${e.reason}`)
          .join('\n')
      : '';

    await this.sendMainMenu(
      client,
      chatId,
      user,
      `✅ فایل اکسل بررسی و به‌صورت پیش‌نویس ثبت شد.\nکد پیش‌نویس: ${draft.draftCode}\nسطرهای معتبر: ${parsed.validRows.length}${errPreview}`
    );
  }
}
