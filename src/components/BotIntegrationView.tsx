import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  KeyRound,
  Link2,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { PaymentMethod } from '../types/store';
import {
  BOT_DRAFT_STATUS_LABELS,
  BOT_DRAFT_TYPE_LABELS,
  BOT_PAYMENT_METHOD_LABELS,
  BOT_PLATFORM_LABELS,
  type BotAuditLogEntry,
  type BotDraftPayload,
  type BotDraftRecord,
  type BotErrorRecord,
  type BotLinkedUserRecord,
  type BotPlatform,
  DEFAULT_BOT_BASE_URLS,
  type PublicBotPairingCode,
  type PublicBotPlatformConfig,
} from '../../shared/botTypes';
import { formatNumber, formatToman, todayISODate, toPersianDigits } from '../utils/format';

type BotTab = 'drafts' | 'settings' | 'users' | 'logs' | 'errors';

interface ServerUserOption {
  id: string;
  username: string;
  fullName: string;
  groupName: string;
  isActive: boolean;
}

function mapBotPaymentToStore(m?: string): PaymentMethod {
  if (m === 'pos' || m === 'card_to_card' || m === 'check') {
    return m;
  }
  return 'cash';
}

export interface BotIntegrationViewProps {
  isAdmin?: boolean;
}

export const BotIntegrationView: React.FC<BotIntegrationViewProps> = ({ isAdmin = false }) => {
  const { state, createInvoice, addTransaction, addContact, notify } = useStore();

  const [tab, setTab] = useState<BotTab>('drafts');
  const [loading, setLoading] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);

  const [platforms, setPlatforms] = useState<Record<BotPlatform, PublicBotPlatformConfig> | null>(null);
  const [counts, setCounts] = useState({
    draftPending: 0,
    draftApproved: 0,
    draftRejected: 0,
    linkedUsers: 0,
    errors: 0,
    auditLogs: 0,
  });
  const [authError, setAuthError] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<BotDraftRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('draft');
  const [platformFilter, setPlatformFilter] = useState<string>('all');

  const [pairingCodes, setPairingCodes] = useState<PublicBotPairingCode[]>([]);
  const [linkedUsers, setLinkedUsers] = useState<BotLinkedUserRecord[]>([]);
  const [serverUsers, setServerUsers] = useState<ServerUserOption[]>([]);
  const [pairTargetUserId, setPairTargetUserId] = useState<string>('');
  const [pairScope, setPairScope] = useState<BotPlatform | 'any'>('any');
  const [pairTtl, setPairTtl] = useState<number>(15);
  const [freshPairingCode, setFreshPairingCode] = useState<{ code: string; userName: string; expiresAt: string } | null>(null);

  const [auditLogs, setAuditLogs] = useState<BotAuditLogEntry[]>([]);
  const [botErrors, setBotErrors] = useState<BotErrorRecord[]>([]);
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);

  // Per-platform form state
  const [formState, setFormState] = useState<
    Record<BotPlatform, { enabled: boolean; baseUrl: string; proxyUrl: string; pollTimeoutSec: number; token: string }>
  >({
    bale: {
      enabled: false,
      baseUrl: DEFAULT_BOT_BASE_URLS.bale,
      proxyUrl: '',
      pollTimeoutSec: 25,
      token: '',
    },
    telegram: {
      enabled: false,
      baseUrl: DEFAULT_BOT_BASE_URLS.telegram,
      proxyUrl: '',
      pollTimeoutSec: 25,
      token: '',
    },
  });
  const [savingPlatform, setSavingPlatform] = useState<BotPlatform | null>(null);
  const [testingPlatform, setTestingPlatform] = useState<BotPlatform | null>(null);
  const [pollingPlatform, setPollingPlatform] = useState<BotPlatform | null>(null);

  // Draft edit / reject / preview modals
  const [editingDraft, setEditingDraft] = useState<BotDraftRecord | null>(null);
  const [editSummary, setEditSummary] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editContactName, setEditContactName] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [rejectingDraft, setRejectingDraft] = useState<BotDraftRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [previewDraft, setPreviewDraft] = useState<BotDraftRecord | null>(null);
  const [processingDraftId, setProcessingDraftId] = useState<string | null>(null);

  const botDraftEditPayload = useMemo(
    () => ({
      editingDraftId: editingDraft?.id ?? null,
      editSummary,
      editNotes,
      editContactName,
      editAmount,
    }),
    [editingDraft, editSummary, editNotes, editContactName, editAmount]
  );

  useFormCrashDraft<typeof botDraftEditPayload>({
    formId: 'bot_draft_edit_form',
    view: 'bot_integration',
    label: 'فرم ویرایش پیش‌نویس ربات',
    summary: editSummary.trim().slice(0, 32) || editContactName.trim() || undefined,
    isDirty: Boolean(editingDraft) && (editSummary.trim().length > 0 || editNotes.trim().length > 0 || editAmount.trim().length > 0),
    data: botDraftEditPayload,
    onRestore: (d) => {
      if (!d) return;
      setEditSummary(d.editSummary || '');
      setEditNotes(d.editNotes || '');
      setEditContactName(d.editContactName || '');
      setEditAmount(d.editAmount || '');
    },
  });

  const loadSummaryAndDrafts = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      const [sumRes, drRes] = await Promise.all([
        fetch('/api/bot/summary', { credentials: 'include' }),
        fetch(
          `/api/bot/drafts?status=${encodeURIComponent(statusFilter)}&platform=${encodeURIComponent(platformFilter)}`,
          { credentials: 'include' }
        ),
      ]);
      if (sumRes.status === 401 || sumRes.status === 503) {
        const j = (await sumRes.json().catch(() => ({}))) as { error?: string };
        setAuthError(j.error || 'برای مدیریت ربات بله و تلگرام ابتدا با حساب سرور SQL وارد شوید.');
        return;
      }
      const sumData = (await sumRes.json()) as {
        ok: boolean;
        platforms?: Record<BotPlatform, PublicBotPlatformConfig>;
        counts?: typeof counts;
      };
      if (sumData.ok && sumData.platforms) {
        setPlatforms(sumData.platforms);
        if (sumData.counts) setCounts(sumData.counts);
        setFormState((prev) => ({
          bale: {
            ...prev.bale,
            enabled: sumData.platforms!.bale.enabled,
            baseUrl: sumData.platforms!.bale.baseUrl || DEFAULT_BOT_BASE_URLS.bale,
            proxyUrl: sumData.platforms!.bale.proxyUrl || '',
            pollTimeoutSec: sumData.platforms!.bale.pollTimeoutSec || 25,
          },
          telegram: {
            ...prev.telegram,
            enabled: sumData.platforms!.telegram.enabled,
            baseUrl: sumData.platforms!.telegram.baseUrl || DEFAULT_BOT_BASE_URLS.telegram,
            proxyUrl: sumData.platforms!.telegram.proxyUrl || '',
            pollTimeoutSec: sumData.platforms!.telegram.pollTimeoutSec || 25,
          },
        }));
      }
      const drData = (await drRes.json()) as { ok: boolean; drafts?: BotDraftRecord[] };
      if (drData.ok && Array.isArray(drData.drafts)) {
        setDrafts(drData.drafts);
      }
    } catch {
      setAuthError('ارتباط با سرور میزبان برقرار نشد.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, platformFilter]);

  const loadAdminExtras = useCallback(async () => {
    try {
      if (tab === 'users') {
        const [pcRes, luRes, uRes] = await Promise.all([
          fetch('/api/bot/pairing-codes', { credentials: 'include' }),
          fetch('/api/bot/linked-users', { credentials: 'include' }),
          fetch('/api/auth/users', { credentials: 'include' }),
        ]);
        if (pcRes.ok) {
          const j = (await pcRes.json()) as { codes?: PublicBotPairingCode[] };
          setPairingCodes(j.codes || []);
        }
        if (luRes.ok) {
          const j = (await luRes.json()) as { users?: BotLinkedUserRecord[] };
          setLinkedUsers(j.users || []);
        }
        if (uRes.ok) {
          const j = (await uRes.json()) as { users?: ServerUserOption[] };
          const active = (j.users || []).filter((u) => u.isActive);
          setServerUsers(active);
          if (!pairTargetUserId && active.length > 0) setPairTargetUserId(active[0].id);
        }
      } else if (tab === 'logs') {
        const res = await fetch('/api/bot/audit-logs?limit=200', { credentials: 'include' });
        if (res.ok) {
          const j = (await res.json()) as { logs?: BotAuditLogEntry[] };
          setAuditLogs(j.logs || []);
        }
      } else if (tab === 'errors') {
        const res = await fetch('/api/bot/errors?limit=150', { credentials: 'include' });
        if (res.ok) {
          const j = (await res.json()) as { errors?: BotErrorRecord[] };
          setBotErrors(j.errors || []);
        }
      }
    } catch {
      // ignore non-fatal tab load failure
    }
  }, [tab, pairTargetUserId]);

  useEffect(() => {
    void loadSummaryAndDrafts();
  }, [loadSummaryAndDrafts]);

  useEffect(() => {
    void loadAdminExtras();
  }, [loadAdminExtras]);

  const syncCatalogToBot = useCallback(async () => {
    setSyncingCatalog(true);
    try {
      const resp = await fetch('/api/bot/catalog-sync', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          products: state.products
            .filter((p) => p.isActive !== false)
            .map((p) => ({
              id: p.id,
              sku: p.sku,
              barcode: p.barcode,
              name: p.name,
              unit: p.unit,
              salePrice: p.salePrice,
              purchasePrice: p.purchasePrice,
              stock: p.stock,
            })),
          contacts: state.contacts.map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            role: c.role,
            phone: c.phone,
          })),
        }),
      });
      const j = (await resp.json()) as { ok?: boolean; productsCount?: number; contactsCount?: number; error?: string };
      if (!resp.ok || !j.ok) {
        notify(j.error || 'همگام‌سازی کاتالوگ ناموفق بود.', 'error');
        return;
      }
      notify(
        `کاتالوگ ربات به‌روز شد (${toPersianDigits(j.productsCount || 0)} کالا و ${toPersianDigits(j.contactsCount || 0)} شخص).`,
        'success'
      );
    } catch {
      notify('خطا در ارسال کاتالوگ به سرور.', 'error');
    } finally {
      setSyncingCatalog(false);
    }
  }, [state.products, state.contacts, notify]);

  const handleSavePlatform = async (platform: BotPlatform, clearToken = false) => {
    setSavingPlatform(platform);
    try {
      const f = formState[platform];
      const resp = await fetch(`/api/bot/config/${platform}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: clearToken ? false : f.enabled,
          baseUrl: f.baseUrl,
          proxyUrl: f.proxyUrl,
          pollTimeoutSec: Number(f.pollTimeoutSec) || 25,
          token: clearToken ? undefined : f.token.trim() || undefined,
          clearToken,
        }),
      });
      const j = (await resp.json()) as { ok?: boolean; error?: string; config?: PublicBotPlatformConfig };
      if (!resp.ok || !j.ok) {
        notify(j.error || 'ذخیره تنظیمات ربات ناموفق بود.', 'error');
        return;
      }
      setFormState((prev) => ({
        ...prev,
        [platform]: { ...prev[platform], token: '', enabled: j.config?.enabled ?? prev[platform].enabled },
      }));
      notify(`تنظیمات ${BOT_PLATFORM_LABELS[platform]} با رمزنگاری روی سرور ذخیره شد.`, 'success');
      await loadSummaryAndDrafts();
    } finally {
      setSavingPlatform(null);
    }
  };

  const handleTestPlatform = async (platform: BotPlatform) => {
    setTestingPlatform(platform);
    try {
      const resp = await fetch(`/api/bot/test/${platform}`, {
        method: 'POST',
        credentials: 'include',
      });
      const j = (await resp.json()) as { ok?: boolean; botUsername?: string; error?: string; cause?: string };
      if (!resp.ok || !j.ok) {
        notify(`${j.error || 'خطا در تست اتصال'}${j.cause ? ` — ${j.cause}` : ''}`, 'error');
      } else {
        notify(`اتصال ${BOT_PLATFORM_LABELS[platform]} موفق بود (@${j.botUsername || 'bot'}).`, 'success');
      }
      await loadSummaryAndDrafts();
    } finally {
      setTestingPlatform(null);
    }
  };

  const handleManualPoll = async (platform: BotPlatform) => {
    setPollingPlatform(platform);
    try {
      const resp = await fetch(`/api/bot/poll/${platform}`, {
        method: 'POST',
        credentials: 'include',
      });
      const j = (await resp.json()) as { ok?: boolean; processed?: number; error?: string };
      if (!resp.ok || !j.ok) {
        notify(j.error || 'بررسی پیام‌ها ناموفق بود.', 'error');
      } else {
        notify(`بررسی انجام شد؛ ${toPersianDigits(j.processed || 0)} پیام جدید پردازش شد.`, 'success');
      }
      await loadSummaryAndDrafts();
    } finally {
      setPollingPlatform(null);
    }
  };

  const handleGeneratePairingCode = async () => {
    if (!pairTargetUserId) {
      notify('لطفاً کاربر مقصد را انتخاب کنید.', 'info');
      return;
    }
    const resp = await fetch('/api/bot/pairing-codes', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUserId: pairTargetUserId,
        platformScope: pairScope,
        ttlMinutes: pairTtl,
      }),
    });
    const j = (await resp.json()) as {
      ok?: boolean;
      code?: string;
      record?: PublicBotPairingCode;
      error?: string;
    };
    if (!resp.ok || !j.ok || !j.code || !j.record) {
      notify(j.error || 'ساخت کد اتصال ناموفق بود.', 'error');
      return;
    }
    setFreshPairingCode({
      code: j.code,
      userName: j.record.targetFullName,
      expiresAt: j.record.expiresAt,
    });
    await loadAdminExtras();
  };

  const handleCopy = (text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => notify('در حافظه کپی شد.', 'success'),
      () => notify('امکان کپی خودکار وجود ندارد.', 'info')
    );
  };

  const resolveOrCreateContactId = (name: string, preferredId?: string, role: 'buyer' | 'seller' = 'buyer'): string => {
    if (preferredId && state.contacts.some((c) => c.id === preferredId)) return preferredId;
    const clean = (name || '').trim();
    if (!clean || clean === 'مشتری رهگذر') {
      return state.contacts.find((c) => c.role === 'buyer' || c.role === 'both')?.id || state.contacts[0]?.id || '';
    }
    const existing = state.contacts.find((c) => c.name.trim().toLowerCase() === clean.toLowerCase());
    if (existing) return existing.id;
    const created = addContact({ name: clean, phone: '', role, openingBalance: 0, notes: 'ثبت‌شده از پیش‌نویس ربات' });
    return created.id;
  };

  const handleApproveDraft = async (draft: BotDraftRecord) => {
    setProcessingDraftId(draft.id);
    try {
      let officialDocNum = '';
      const dateIso = draft.payload.date || todayISODate();

      if (draft.type === 'sale_invoice' || draft.type === 'purchase_invoice') {
        const invType = draft.type === 'sale_invoice' ? 'sale' : 'purchase';
        const items = (draft.payload.items || []).map((it) => {
          const matchedProd =
            (it.productId && state.products.find((p) => p.id === it.productId)) ||
            state.products.find(
              (p) =>
                (it.sku && p.sku.toLowerCase() === it.sku.toLowerCase()) ||
                (it.barcode && p.barcode === it.barcode) ||
                p.name.trim().toLowerCase() === it.productName.trim().toLowerCase()
            );
          return matchedProd
            ? {
                productId: matchedProd.id,
                quantity: it.quantity,
                unitPrice: it.unitPrice,
                lineDiscount: it.discount || 0,
              }
            : null;
        });

        if (items.length === 0 || items.some((x) => !x)) {
          notify(
            'یکی یا چند کالا در فهرست میزان یافت نشد. پیش‌نویس را بررسی یا اصلاح کنید.',
            'error'
          );
          return;
        }
        const validItems = items as Array<{ productId: string; quantity: number; unitPrice: number; lineDiscount: number }>;
        const contactId = resolveOrCreateContactId(
          draft.payload.contactName || 'مشتری رهگذر',
          draft.payload.contactId,
          invType === 'purchase' ? 'seller' : 'buyer'
        );
        const total = draft.payload.totalAmount ?? validItems.reduce((s, x) => s + x.quantity * x.unitPrice - x.lineDiscount, 0);
        const res = createInvoice({
          type: invType,
          date: dateIso,
          contactId,
          items: validItems,
          discount: draft.payload.discount || 0,
          taxPercent: state.settings.taxEnabled ? (state.settings.defaultTaxPercent ?? 0) : 0,
          paidAmount: draft.payload.paymentMethod === 'credit' ? 0 : total,
          paymentMethod: mapBotPaymentToStore(draft.payload.paymentMethod),
          notes: `ثبت‌شده از ${BOT_PLATFORM_LABELS[draft.platform]} (${draft.draftCode})${draft.payload.notes ? ` — ${draft.payload.notes}` : ''}`,
        });
        if (!res.ok || !res.invoice) {
          notify(res.error || 'صدور فاکتور در میزان ناموفق بود.', 'error');
          return;
        }
        officialDocNum = res.invoice.invoiceNumber;
      } else if (draft.type === 'receipt' || draft.type === 'payment') {
        const contactId = resolveOrCreateContactId(
          draft.payload.contactName || 'مشتری رهگذر',
          draft.payload.contactId,
          draft.type === 'payment' ? 'seller' : 'buyer'
        );
        const tx = addTransaction({
          type: draft.type,
          date: dateIso,
          contactId,
          amount: Number(draft.payload.amount) || 0,
          method: mapBotPaymentToStore(draft.payload.paymentMethod),
          referenceNumber: draft.payload.referenceNumber,
          description: `ثبت‌شده از ${BOT_PLATFORM_LABELS[draft.platform]} (${draft.draftCode})${draft.payload.notes ? ` — ${draft.payload.notes}` : ''}`,
        });
        if (!tx) {
          notify('ثبت سند دریافت/پرداخت در میزان ناموفق بود.', 'error');
          return;
        }
        officialDocNum = tx.voucherNumber || tx.id;
      } else if (draft.type === 'receipt_image') {
        officialDocNum = `RCP-${draft.draftCode}`;
      } else if (draft.type === 'excel_batch') {
        const rows = draft.payload.rows || [];
        const createdDocs: string[] = [];
        let skipped = 0;
        for (const r of rows) {
          if (r.type === 'sale_invoice' || r.type === 'purchase_invoice') {
            const needle = (r.productNameOrSku || '').trim().toLowerCase();
            const prod = state.products.find(
              (p) =>
                p.sku.toLowerCase() === needle ||
                (p.barcode && p.barcode === needle) ||
                p.name.trim().toLowerCase() === needle
            );
            if (!prod) {
              skipped += 1;
              continue;
            }
            const contactId = resolveOrCreateContactId(
              r.contactName,
              undefined,
              r.type === 'purchase_invoice' ? 'seller' : 'buyer'
            );
            const qty = r.quantity || 1;
            const unitPrice = r.unitPrice || prod.salePrice;
            const res = createInvoice({
              type: r.type === 'sale_invoice' ? 'sale' : 'purchase',
              date: dateIso,
              contactId,
              items: [{ productId: prod.id, quantity: qty, unitPrice, lineDiscount: 0 }],
              discount: 0,
              taxPercent: state.settings.taxEnabled ? (state.settings.defaultTaxPercent ?? 0) : 0,
              paidAmount: r.paymentMethod === 'credit' ? 0 : Math.round(qty * unitPrice),
              paymentMethod: mapBotPaymentToStore(r.paymentMethod),
              notes: `اکسل ربات (${draft.draftCode}) سطر ${r.rowNumber}${r.notes ? ` — ${r.notes}` : ''}`,
            });
            if (res.ok && res.invoice) createdDocs.push(res.invoice.invoiceNumber);
            else skipped += 1;
          } else {
            const contactId = resolveOrCreateContactId(
              r.contactName,
              undefined,
              r.type === 'payment' ? 'seller' : 'buyer'
            );
            const tx = addTransaction({
              type: r.type,
              date: dateIso,
              contactId,
              amount: r.amount || 0,
              method: mapBotPaymentToStore(r.paymentMethod),
              description: `اکسل ربات (${draft.draftCode}) سطر ${r.rowNumber}${r.notes ? ` — ${r.notes}` : ''}`,
            });
            if (tx) createdDocs.push(tx.voucherNumber || tx.id);
            else skipped += 1;
          }
        }
        if (createdDocs.length === 0) {
          notify('هیچ سطری از فایل اکسل قابل ثبت در میزان نبود.', 'error');
          return;
        }
        officialDocNum = `${createdDocs.length} سند (${createdDocs.slice(0, 3).join('، ')})${skipped ? ` | ${skipped} ردشده` : ''}`;
      }

      const approveResp = await fetch(`/api/bot/drafts/${draft.id}/approve`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ officialDocumentNumber: officialDocNum }),
      });
      const j = (await approveResp.json()) as { ok?: boolean; notified?: boolean; error?: string };
      if (!approveResp.ok || !j.ok) {
        notify(j.error || 'تأیید نهایی پیش‌نویس در سرور ناموفق بود.', 'error');
        return;
      }
      notify(
        `پیش‌نویس ${draft.draftCode} تأیید شد (${officialDocNum})${j.notified ? ' و به فرستنده اطلاع داده شد.' : '.'}`,
        'success'
      );
      await loadSummaryAndDrafts();
    } finally {
      setProcessingDraftId(null);
    }
  };

  const handleSaveDraftEdit = async () => {
    if (!editingDraft) return;
    setProcessingDraftId(editingDraft.id);
    try {
      const nextPayload: BotDraftPayload = {
        ...editingDraft.payload,
        notes: editNotes,
        ...(editContactName.trim() ? { contactName: editContactName.trim() } : {}),
        ...(editingDraft.type === 'receipt' || editingDraft.type === 'payment'
          ? { amount: Number(editAmount) || editingDraft.payload.amount }
          : {}),
      };
      const resp = await fetch(`/api/bot/drafts/${editingDraft.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: editSummary,
          payload: nextPayload,
        }),
      });
      const j = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !j.ok) {
        notify(j.error || 'ذخیره اصلاح پیش‌نویس ناموفق بود.', 'error');
        return;
      }
      notify('پیش‌نویس اصلاح شد و تا زمان تأیید تغییری در موجودی ایجاد نشده است.', 'success');
      setEditingDraft(null);
      await loadSummaryAndDrafts();
    } finally {
      setProcessingDraftId(null);
    }
  };

  const handleRejectDraft = async () => {
    if (!rejectingDraft || !rejectReason.trim()) {
      notify('لطفاً دلیل رد پیش‌نویس را وارد کنید.', 'info');
      return;
    }
    setProcessingDraftId(rejectingDraft.id);
    try {
      const resp = await fetch(`/api/bot/drafts/${rejectingDraft.id}/reject`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      const j = (await resp.json()) as { ok?: boolean; notified?: boolean; error?: string };
      if (!resp.ok || !j.ok) {
        notify(j.error || 'رد پیش‌نویس ناموفق بود.', 'error');
        return;
      }
      notify(
        `پیش‌نویس ${rejectingDraft.draftCode} رد شد${j.notified ? ' و دلیل به فرستنده ارسال شد.' : '.'}`,
        'success'
      );
      setRejectingDraft(null);
      setRejectReason('');
      await loadSummaryAndDrafts();
    } finally {
      setProcessingDraftId(null);
    }
  };

  const statusBadge = useMemo(
    () => (s: BotDraftRecord['status']) => {
      if (s === 'approved') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      if (s === 'rejected') return 'bg-rose-50 text-rose-700 border-rose-200';
      return 'bg-amber-50 text-amber-800 border-amber-200';
    },
    []
  );

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <Bot className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">ورود اطلاعات با ربات بله و تلگرام</h1>
            <p className="text-xs text-slate-500">
              دریافت با getUpdates (long polling) • توکن رمزشده فقط در سرور • تمام ورودی‌ها به‌صورت پیش‌نویس تا تأیید در برنامه
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/bot/excel-template"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" />
            دانلود قالب اکسل
          </a>
          <button
            type="button"
            onClick={syncCatalogToBot}
            disabled={syncingCatalog || Boolean(authError)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
          >
            {syncingCatalog ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            همگام‌سازی کالا و اشخاص
          </button>
          <button
            type="button"
            onClick={() => void loadSummaryAndDrafts()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            بروزرسانی
          </button>
        </div>
      </div>

      {authError && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-bold">نیاز به احراز هویت سرور SQL</p>
            <p className="mt-1 text-xs leading-6">{authError}</p>
          </div>
        </div>
      )}

      {/* Status Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">پیش‌نویس‌های منتظر تأیید</p>
          <p className="mt-1 text-2xl font-bold text-amber-600 tabular-nums">
            {toPersianDigits(counts.draftPending)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">کاربران متصل فعال</p>
          <p className="mt-1 text-2xl font-bold text-indigo-600 tabular-nums">
            {toPersianDigits(counts.linkedUsers)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">وضعیت بله</p>
          <p className="mt-1 text-sm font-bold text-slate-800">
            {platforms?.bale.polling
              ? platforms.bale.connected
                ? 'متصل و در حال دریافت'
                : 'فعال (در حال تلاش)'
              : 'غیرفعال'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">وضعیت تلگرام</p>
          <p className="mt-1 text-sm font-bold text-slate-800">
            {platforms?.telegram.polling
              ? platforms.telegram.connected
                ? 'متصل و در حال دریافت'
                : 'فعال (در حال تلاش)'
              : 'غیرفعال'}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'drafts' as BotTab, label: 'پیش‌نویس‌های دریافتی', icon: FileSpreadsheet, show: true },
          { id: 'settings' as BotTab, label: 'تنظیمات اتصال', icon: ShieldCheck, show: isAdmin },
          { id: 'users' as BotTab, label: 'کاربران متصل و کد یک‌بارمصرف', icon: Users, show: isAdmin },
          { id: 'logs' as BotTab, label: 'گزارش کامل پیام‌ها', icon: MessageSquareText, show: isAdmin },
          { id: 'errors' as BotTab, label: `خطاها (${toPersianDigits(counts.errors)})`, icon: AlertTriangle, show: isAdmin },
        ]
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === t.id
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
            </button>
          ))}
      </div>

      {/* TAB 1: DRAFTS */}
      {tab === 'drafts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="draft">فقط پیش‌نویس‌ها</option>
              <option value="approved">تأییدشده‌ها</option>
              <option value="rejected">ردشده‌ها</option>
              <option value="all">همه وضعیت‌ها</option>
            </select>
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="all">بله و تلگرام</option>
              <option value="bale">فقط بله</option>
              <option value="telegram">فقط تلگرام</option>
            </select>
          </div>

          {drafts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              پیش‌نویسی در این فیلتر وجود ندارد.
            </div>
          ) : (
            <div className="space-y-3">
              {drafts.map((d) => (
                <div key={d.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                          {d.draftCode}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {BOT_DRAFT_TYPE_LABELS[d.type]}
                        </span>
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                          {BOT_PLATFORM_LABELS[d.platform]}
                        </span>
                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${statusBadge(d.status)}`}>
                          {BOT_DRAFT_STATUS_LABELS[d.status]}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-slate-800">{d.summary}</p>
                      <p className="text-xs text-slate-500">
                        فرستنده: {d.senderExternalName} (کاربر میزان: {d.mizanFullName}) •{' '}
                        {new Date(d.createdAt).toLocaleString('fa-IR')}
                      </p>
                      {d.officialDocumentNumber && (
                        <p className="text-xs font-semibold text-emerald-700">
                          شماره سند ثبت‌شده: {d.officialDocumentNumber}
                        </p>
                      )}
                      {d.rejectionReason && (
                        <p className="text-xs font-semibold text-rose-700">
                          دلیل رد: {d.rejectionReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewDraft(d)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        جزئیات
                      </button>
                      {d.status === 'draft' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDraft(d);
                              setEditSummary(d.summary);
                              setEditNotes(d.payload.notes || '');
                              setEditContactName(d.payload.contactName || '');
                              setEditAmount(String(d.payload.amount || ''));
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            اصلاح
                          </button>
                          <button
                            type="button"
                            disabled={processingDraftId === d.id}
                            onClick={() => void handleApproveDraft(d)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {processingDraftId === d.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            تأیید و ثبت سند
                          </button>
                          <button
                            type="button"
                            disabled={processingDraftId === d.id}
                            onClick={() => {
                              setRejectingDraft(d);
                              setRejectReason('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            رد
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SETTINGS */}
      {tab === 'settings' && isAdmin && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {(['bale', 'telegram'] as BotPlatform[]).map((platform) => {
            const cfg = platforms?.[platform];
            const f = formState[platform];
            return (
              <div key={platform} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{BOT_PLATFORM_LABELS[platform]}</h2>
                    <p className="text-xs text-slate-500">
                      {cfg?.hasToken
                        ? `توکن رمزشده ذخیره شده: ${cfg.tokenMask}`
                        : 'هنوز توکنی ثبت نشده است'}
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
                    <input
                      type="checkbox"
                      checked={f.enabled}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          [platform]: { ...prev[platform], enabled: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    فعال
                  </label>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">
                      توکن ربات (فقط در سرور و به‌صورت رمزشده ذخیره می‌شود)
                    </label>
                    <input
                      type="password"
                      value={f.token}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          [platform]: { ...prev[platform], token: e.target.value },
                        }))
                      }
                      placeholder={cfg?.hasToken ? 'برای تغییر توکن، مقدار جدید را وارد کنید' : 'مثال: 123456789:ABCDEF...'}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">آدرس پایه API</label>
                    <input
                      type="text"
                      value={f.baseUrl}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          [platform]: { ...prev[platform], baseUrl: e.target.value },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs"
                      dir="ltr"
                    />
                  </div>
                  {platform === 'telegram' && (
                    <div>
                      <label className="mb-1 block font-semibold text-slate-700">
                        آدرس پروکسی HTTP/HTTPS (اختیاری)
                      </label>
                      <input
                        type="text"
                        value={f.proxyUrl}
                        onChange={(e) =>
                          setFormState((prev) => ({
                            ...prev,
                            [platform]: { ...prev[platform], proxyUrl: e.target.value },
                          }))
                        }
                        placeholder="http://127.0.0.1:8080"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs"
                        dir="ltr"
                      />
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">
                      زمان انتظار Long Polling (ثانیه)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={f.pollTimeoutSec}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          [platform]: { ...prev[platform], pollTimeoutSec: Number(e.target.value) || 25 },
                        }))
                      }
                      className="w-32 rounded-xl border border-slate-200 px-3 py-2 text-xs tabular-nums"
                    />
                  </div>
                </div>

                {cfg && (
                  <div className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600 space-y-1">
                    <p>آخرین update_id پردازش‌شده: <strong className="tabular-nums">{cfg.lastUpdateId}</strong></p>
                    {cfg.botUsername && <p>نام کاربری ربات: <strong dir="ltr">@{cfg.botUsername}</strong></p>}
                    {cfg.lastError && (
                      <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-800">
                        <p className="font-bold">{cfg.lastError}</p>
                        {cfg.lastErrorCause && <p className="mt-0.5">علت: {cfg.lastErrorCause}</p>}
                        {cfg.lastErrorSolution && <p className="mt-0.5">راه‌حل: {cfg.lastErrorSolution}</p>}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={savingPlatform === platform}
                    onClick={() => void handleSavePlatform(platform)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {savingPlatform === platform && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    ذخیره تنظیمات
                  </button>
                  <button
                    type="button"
                    disabled={testingPlatform === platform || !cfg?.hasToken}
                    onClick={() => void handleTestPlatform(platform)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {testingPlatform === platform && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    تست اتصال
                  </button>
                  <button
                    type="button"
                    disabled={pollingPlatform === platform || !cfg?.hasToken}
                    onClick={() => void handleManualPoll(platform)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    دریافت فوری پیام‌ها
                  </button>
                  {cfg?.hasToken && (
                    <button
                      type="button"
                      onClick={() => void handleSavePlatform(platform, true)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      حذف توکن
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: USERS & PAIRING */}
      {tab === 'users' && isAdmin && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <KeyRound className="h-4 w-4 text-indigo-600" />
              صدور کد یک‌بارمصرف اتصال کاربر
            </h2>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">کاربر سیستم میزان</label>
                <select
                  value={pairTargetUserId}
                  onChange={(e) => setPairTargetUserId(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                >
                  {serverUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.username} - {u.groupName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">پیام‌رسان مجاز</label>
                <select
                  value={pairScope}
                  onChange={(e) => setPairScope(e.target.value as BotPlatform | 'any')}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="any">بله یا تلگرام</option>
                  <option value="bale">فقط بله</option>
                  <option value="telegram">فقط تلگرام</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">اعتبار (دقیقه)</label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={pairTtl}
                  onChange={(e) => setPairTtl(Number(e.target.value) || 15)}
                  className="w-24 rounded-xl border border-slate-200 px-3 py-2 text-xs tabular-nums"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleGeneratePairingCode()}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                ساخت کد اتصال
              </button>
            </div>

            {freshPairingCode && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <div className="text-xs text-emerald-900">
                  <p className="font-bold">کد یک‌بارمصرف برای {freshPairingCode.userName} (فقط همین یک‌بار نمایش داده می‌شود):</p>
                  <p className="mt-1 font-mono text-lg font-extrabold tracking-widest" dir="ltr">
                    {freshPairingCode.code}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(freshPairingCode.code)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                  کپی کد
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Link2 className="h-4 w-4 text-indigo-600" />
              کاربران متصل ({toPersianDigits(linkedUsers.length)})
            </h2>
            {linkedUsers.length === 0 ? (
              <p className="text-xs text-slate-500">هنوز هیچ کاربری به ربات متصل نشده است.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 px-2">پیام‌رسان</th>
                      <th className="py-2 px-2">کاربر میزان</th>
                      <th className="py-2 px-2">حساب خارجی</th>
                      <th className="py-2 px-2">وضعیت</th>
                      <th className="py-2 px-2">عملیات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linkedUsers.map((u) => (
                      <tr key={u.id} className="border-b border-slate-100">
                        <td className="py-2 px-2 font-semibold">{BOT_PLATFORM_LABELS[u.platform]}</td>
                        <td className="py-2 px-2">{u.mizanFullName} ({u.mizanUsername})</td>
                        <td className="py-2 px-2 font-mono" dir="ltr">{u.externalFullName} / {u.chatId}</td>
                        <td className="py-2 px-2">{u.active ? 'فعال' : 'غیرفعال'}</td>
                        <td className="py-2 px-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                await fetch(`/api/bot/linked-users/${u.id}`, {
                                  method: 'PATCH',
                                  credentials: 'include',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ active: !u.active }),
                                });
                                await loadAdminExtras();
                              }}
                              className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold"
                            >
                              {u.active ? 'مسدودسازی' : 'فعال‌سازی'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await fetch(`/api/bot/linked-users/${u.id}`, {
                                  method: 'DELETE',
                                  credentials: 'include',
                                });
                                await loadAdminExtras();
                              }}
                              className="rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-600"
                            >
                              قطع اتصال
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {pairingCodes.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
              <h3 className="text-xs font-bold text-slate-700">تاریخچه کدهای یک‌بارمصرف</h3>
              {pairingCodes.slice(0, 10).map((pc) => (
                <div key={pc.id} className="flex items-center justify-between border-b border-slate-100 py-1.5 text-xs">
                  <span>
                    {pc.targetFullName} • {pc.usedAt ? 'استفاده‌شده' : pc.active ? 'فعال' : 'منقضی'}
                  </span>
                  {pc.active && (
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/bot/pairing-codes/${pc.id}`, { method: 'DELETE', credentials: 'include' });
                        await loadAdminExtras();
                      }}
                      className="text-rose-600 font-semibold"
                    >
                      ابطال
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: AUDIT LOGS */}
      {tab === 'logs' && isAdmin && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          {auditLogs.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">هنوز پیامی ثبت نشده است.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-2">زمان</th>
                    <th className="py-2 px-2">پیام‌رسان</th>
                    <th className="py-2 px-2">فرستنده</th>
                    <th className="py-2 px-2">متن / عملیات</th>
                    <th className="py-2 px-2">نتیجه</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100">
                      <td className="py-2 px-2 whitespace-nowrap tabular-nums">
                        {new Date(l.createdAt).toLocaleString('fa-IR')}
                      </td>
                      <td className="py-2 px-2">{BOT_PLATFORM_LABELS[l.platform]}</td>
                      <td className="py-2 px-2">
                        {l.senderExternalName}
                        {l.mizanFullName ? ` (${l.mizanFullName})` : ''}
                      </td>
                      <td className="py-2 px-2">{l.text}</td>
                      <td className={`py-2 px-2 font-semibold ${l.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {l.result}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: ERRORS */}
      {tab === 'errors' && isAdmin && (
        <div className="space-y-3">
          {botErrors.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              خطایی در ارتباط با ربات ثبت نشده است.
            </div>
          ) : (
            botErrors.map((err) => {
              const open = expandedErrorId === err.id;
              return (
                <div key={err.id} className="rounded-2xl border border-rose-200 bg-white p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-bold text-rose-700">
                        {err.code}
                      </span>
                      <span className="text-xs font-bold text-slate-900">{err.title}</span>
                      <span className="text-[11px] text-slate-500">{BOT_PLATFORM_LABELS[err.platform]}</span>
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {new Date(err.occurredAt).toLocaleString('fa-IR')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700"><strong>علت:</strong> {err.cause}</p>
                  <p className="text-xs text-slate-700"><strong>راه‌حل:</strong> {err.solution}</p>
                  <button
                    type="button"
                    onClick={() => setExpandedErrorId(open ? null : err.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600"
                  >
                    {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    جزئیات فنی
                  </button>
                  {open && (
                    <pre
                      dir="ltr"
                      className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100"
                    >
                      {err.technicalDetail}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* PREVIEW MODAL */}
      {previewDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                جزئیات پیش‌نویس {previewDraft.draftCode}
              </h3>
              <button type="button" onClick={() => setPreviewDraft(null)} className="rounded-lg p-1 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs text-slate-700">
              <p><strong>نوع:</strong> {BOT_DRAFT_TYPE_LABELS[previewDraft.type]}</p>
              <p><strong>خلاصه:</strong> {previewDraft.summary}</p>
              {previewDraft.payload.contactName && <p><strong>طرف‌حساب:</strong> {previewDraft.payload.contactName}</p>}
              {previewDraft.payload.paymentMethod && (
                <p><strong>روش پرداخت:</strong> {BOT_PAYMENT_METHOD_LABELS[previewDraft.payload.paymentMethod]}</p>
              )}
              {typeof previewDraft.payload.amount === 'number' && (
                <p><strong>مبلغ:</strong> {formatToman(previewDraft.payload.amount)}</p>
              )}
              {previewDraft.payload.notes && <p><strong>توضیحات:</strong> {previewDraft.payload.notes}</p>}
              {previewDraft.payload.items && previewDraft.payload.items.length > 0 && (
                <div className="rounded-xl border border-slate-200 p-3 space-y-1">
                  <p className="font-bold">اقلام فاکتور:</p>
                  {previewDraft.payload.items.map((it, idx) => (
                    <p key={idx} className="tabular-nums">
                      {idx + 1}) {it.productName} × {formatNumber(it.quantity)} × {formatToman(it.unitPrice)} = {formatToman(it.lineTotal)}
                    </p>
                  ))}
                </div>
              )}
              {previewDraft.payload.rows && previewDraft.payload.rows.length > 0 && (
                <div className="rounded-xl border border-slate-200 p-3 space-y-1">
                  <p className="font-bold">سطرهای معتبر اکسل ({previewDraft.payload.rows.length}):</p>
                  {previewDraft.payload.rows.slice(0, 15).map((r) => (
                    <p key={r.rowNumber}>
                      سطر {r.rowNumber}: {BOT_DRAFT_TYPE_LABELS[r.type]} — {r.contactName}{' '}
                      {r.productNameOrSku ? `(${r.productNameOrSku} × ${r.quantity})` : formatToman(r.amount || 0)}
                    </p>
                  ))}
                </div>
              )}
              {previewDraft.hasAttachment && (
                <div className="space-y-2">
                  <a
                    href={`/api/bot/drafts/${previewDraft.id}/attachment`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 font-semibold text-indigo-700"
                  >
                    <Download className="h-4 w-4" />
                    مشاهده / دانلود فایل پیوست
                  </a>
                  {previewDraft.type === 'receipt_image' && (
                    <img
                      src={`/api/bot/drafts/${previewDraft.id}/attachment`}
                      alt="تصویر رسید"
                      className="max-h-72 w-full rounded-xl border border-slate-200 object-contain"
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* EDIT MODAL */}
      {editingDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-3">
            <h3 className="text-sm font-bold text-slate-900">اصلاح پیش‌نویس {editingDraft.draftCode}</h3>
            <div className="space-y-2 text-xs">
              <div>
                <label className="mb-1 block font-semibold">خلاصه</label>
                <input
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </div>
              {editingDraft.payload.contactName !== undefined && (
                <div>
                  <label className="mb-1 block font-semibold">طرف‌حساب</label>
                  <input
                    value={editContactName}
                    onChange={(e) => setEditContactName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2"
                  />
                </div>
              )}
              {(editingDraft.type === 'receipt' || editingDraft.type === 'payment') && (
                <div>
                  <label className="mb-1 block font-semibold">مبلغ (تومان)</label>
                  <input
                    type="number"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 tabular-nums"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block font-semibold">توضیحات</label>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingDraft(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={processingDraftId === editingDraft.id}
                onClick={() => void handleSaveDraftEdit()}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
              >
                ذخیره اصلاح
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REJECT MODAL */}
      {rejectingDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-3">
            <h3 className="text-sm font-bold text-rose-700">رد پیش‌نویس {rejectingDraft.draftCode}</h3>
            <p className="text-xs text-slate-600">
              دلیل رد ثبت شده و برای فرستنده در {BOT_PLATFORM_LABELS[rejectingDraft.platform]} ارسال می‌شود.
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="مثال: قیمت واحد با لیست قیمت روز مطابقت ندارد"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingDraft(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={processingDraftId === rejectingDraft.id}
                onClick={() => void handleRejectDraft()}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
              >
                ثبت رد و ارسال پیام
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
