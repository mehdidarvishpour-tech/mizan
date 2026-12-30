import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Clock,
  Layers,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { Modal } from './Modal';
import type { OpenWorkspaceTab } from './WorkspaceTabsBar';
import type { DirtyFormInfo } from '../context/CrashRecoveryContext';
import {
  formatRecoveryTimestamp,
  type RecoveredFormDraft,
  type RecoveredTabDescriptor,
  type RecoveryDetectionResult,
} from '../utils/crashRecovery';
import { toPersianDigits } from '../utils/format';

interface TabCloseConfirmModalProps {
  open: boolean;
  mode: 'single' | 'others';
  tabsToClose: OpenWorkspaceTab[];
  dirtyForms: DirtyFormInfo[];
  onSaveAndClose: () => void;
  onDiscardAndClose: () => void;
  onCancel: () => void;
}

export const TabCloseConfirmModal: React.FC<TabCloseConfirmModalProps> = ({
  open,
  mode,
  tabsToClose,
  dirtyForms,
  onSaveAndClose,
  onDiscardAndClose,
  onCancel,
}) => {
  const dirtyByTab = useMemo(() => {
    const map = new Map<string, DirtyFormInfo[]>();
    for (const f of dirtyForms) {
      const list = map.get(f.tabKey) ?? [];
      list.push(f);
      map.set(f.tabKey, list);
    }
    return map;
  }, [dirtyForms]);

  const affectedDirtyForms = useMemo(() => {
    const keys = new Set(tabsToClose.map((t) => t.key));
    return dirtyForms.filter((f) => keys.has(f.tabKey));
  }, [tabsToClose, dirtyForms]);

  const hasDirty = affectedDirtyForms.length > 0;

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={
        mode === 'others'
          ? 'تأیید ذخیره قبل از بستن سایر تب‌ها'
          : 'تأیید ذخیره قبل از بستن تب'
      }
      subtitle={
        hasDirty
          ? 'اطلاعات ذخیره‌نشده در فرم‌های باز شناسایی شد.'
          : 'قبل از بستن پنجره‌های باز، وضعیت ذخیره را انتخاب کنید.'
      }
      size="md"
    >
      <div className="space-y-4">
        <div
          className={`flex items-start gap-3 p-3.5 rounded-xl border text-xs leading-6 ${
            hasDirty
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <AlertTriangle
            className={`w-5 h-5 shrink-0 mt-0.5 ${
              hasDirty ? 'text-amber-600' : 'text-slate-500'
            }`}
          />
          <div className="space-y-1">
            {hasDirty ? (
              <p>
                در حال بستن{' '}
                <strong className="tabular-nums">{toPersianDigits(tabsToClose.length)}</strong> تب
                هستید که دارای{' '}
                <strong className="tabular-nums">
                  {toPersianDigits(affectedDirtyForms.length)}
                </strong>{' '}
                فرم با تغییرات ذخیره‌نشده می‌باشند. می‌توانید قبل از بستن، اطلاعات را در حافظه موقت
                ذخیره کنید تا در باز شدن مجدد قابل بازیابی باشند.
              </p>
            ) : (
              <p>
                شما قصد بستن{' '}
                <strong className="tabular-nums">{toPersianDigits(tabsToClose.length)}</strong> تب
                از چندین پنجره باز را دارید. آیا مایل هستید وضعیت فعلی در حافظه موقت ثبت و سپس بسته
                شود؟
              </p>
            )}
          </div>
        </div>

        <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
          {tabsToClose.map((tab) => {
            const tabDirty = dirtyByTab.get(tab.key) ?? [];
            return (
              <div
                key={tab.key}
                className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold text-slate-800 flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        tabDirty.length > 0 ? 'bg-amber-500' : 'bg-slate-300'
                      }`}
                    />
                    <span className="truncate">{tab.label}</span>
                  </div>
                  {tabDirty.map((df) => (
                    <div
                      key={`${df.tabKey}-${df.formId}`}
                      className="text-[11px] text-amber-800 pr-4"
                    >
                      {df.label}
                      {df.summary ? ` — ${df.summary}` : ''}
                    </div>
                  ))}
                </div>
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    tabDirty.length > 0 ? 'text-amber-700' : 'text-slate-400'
                  }`}
                >
                  {tabDirty.length > 0 ? 'دارای تغییرات ذخیره‌نشده' : 'بدون تغییر'}
                </span>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onSaveAndClose}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-teal-800 hover:bg-teal-900 text-white transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>{hasDirty ? 'ذخیره در حافظه موقت و بستن' : 'تأیید و بستن تب'}</span>
          </button>
          {hasDirty && (
            <button
              type="button"
              onClick={onDiscardAndClose}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              <span>بستن بدون ذخیره</span>
            </button>
          )}
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <X className="w-4 h-4" />
            <span>انصراف</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};

interface CrashRecoveryModalProps {
  open: boolean;
  recovery: RecoveryDetectionResult | null;
  onRestore: (selectedDrafts: RecoveredFormDraft[], reopenTabs: RecoveredTabDescriptor[]) => void;
  onKeepForLater: () => void;
  onDiscardAll: () => void;
}

export const CrashRecoveryModal: React.FC<CrashRecoveryModalProps> = ({
  open,
  recovery,
  onRestore,
  onKeepForLater,
  onDiscardAll,
}) => {
  const [selectedDraftIds, setSelectedDraftIds] = useState<Set<string>>(new Set());
  const [restoreTabsChecked, setRestoreTabsChecked] = useState<boolean>(true);
  const [confirmDiscard, setConfirmDiscard] = useState<boolean>(false);

  useEffect(() => {
    if (open && recovery) {
      setSelectedDraftIds(new Set(recovery.drafts.map((d) => d.id)));
      setRestoreTabsChecked(recovery.openTabs.length > 1);
      setConfirmDiscard(false);
    }
  }, [open, recovery]);

  if (!recovery) return null;

  const isUnclean = recovery.reason === 'unclean_shutdown';
  const hasDrafts = recovery.drafts.length > 0;
  const hasMultiTabs = recovery.openTabs.length > 1;

  const toggleDraft = (id: string) => {
    setSelectedDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRestoreClick = () => {
    const pickedDrafts = recovery.drafts.filter((d) => selectedDraftIds.has(d.id));
    const tabsToOpen = restoreTabsChecked ? recovery.openTabs : [];
    onRestore(pickedDrafts, tabsToOpen);
  };

  return (
    <Modal
      open={open}
      onClose={onKeepForLater}
      title={
        isUnclean
          ? 'هشدار خاموش شدن ناگهانی و بازیابی فرم‌های ذخیره‌نشده'
          : 'پیش‌نویس‌های ذخیره‌شده در حافظه موقت'
      }
      subtitle={`آخرین ثبت در حافظه موقت: ${formatRecoveryTimestamp(recovery.lastHeartbeatAt)}`}
      size="lg"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 leading-6">
          <ArchiveRestore className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            {isUnclean ? (
              <p className="font-semibold">
                نشست قبلی برنامه به‌صورت عادی بسته نشده است (مانند خاموش شدن ناگهانی سیستم، قطعی برق
                یا هنگ کردن ویندوز). اطلاعات و فرم‌های باز در حافظه موقت نگهداری شده‌اند تا هیچ
                اطلاعاتی از بین نرود.
              </p>
            ) : (
              <p className="font-semibold">
                تعدادی فرم و پیش‌نویس ذخیره‌نشده از نشست قبلی در حافظه موقت موجود است. می‌توانید
                آن‌ها را مجدداً باز کرده و ادامه کار را ثبت نهایی کنید.
              </p>
            )}
          </div>
        </div>

        {hasDrafts && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-800">
                فرم‌های دارای اطلاعات ذخیره‌نشده ({toPersianDigits(recovery.drafts.length)} مورد)
              </span>
              <button
                type="button"
                onClick={() => {
                  if (selectedDraftIds.size === recovery.drafts.length) {
                    setSelectedDraftIds(new Set());
                  } else {
                    setSelectedDraftIds(new Set(recovery.drafts.map((d) => d.id)));
                  }
                }}
                className="text-teal-700 hover:text-teal-900 font-semibold"
              >
                {selectedDraftIds.size === recovery.drafts.length ? 'لغو انتخاب همه' : 'انتخاب همه'}
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
              {recovery.drafts.map((d) => {
                const checked = selectedDraftIds.has(d.id);
                return (
                  <label
                    key={d.id}
                    className={`flex items-start gap-3 px-3.5 py-3 cursor-pointer transition-colors ${
                      checked ? 'bg-teal-50/40' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDraft(d.id)}
                      className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                      <div className="font-bold text-slate-900">{d.label}</div>
                      {d.summary && <div className="text-slate-600">{d.summary}</div>}
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <Clock className="w-3 h-3" />
                        <span className="tabular-nums">{formatRecoveryTimestamp(d.updatedAt)}</span>
                        {d.compacted && (
                          <span className="text-amber-700">
                            (پیوست‌های سنگین برای حفظ حافظه فشرده‌سازی شدند)
                          </span>
                        )}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {hasMultiTabs && (
          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer text-xs text-slate-800">
            <input
              type="checkbox"
              checked={restoreTabsChecked}
              onChange={(e) => setRestoreTabsChecked(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <Layers className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              بازگردانی همه تب‌های باز نشست قبلی (
              <strong className="tabular-nums">{toPersianDigits(recovery.openTabs.length)}</strong>{' '}
              تب): {recovery.openTabs.map((t) => t.label).join('، ')}
            </span>
          </label>
        )}

        {confirmDiscard ? (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-950">
            <span>آیا از حذف کامل تمام پیش‌نویس‌های ذخیره‌نشده اطمینان دارید؟</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onDiscardAll}
                className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold"
              >
                بله، پاک‌سازی شود
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-900 font-semibold"
              >
                انصراف
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setConfirmDiscard(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg text-rose-700 hover:bg-rose-50 border border-rose-200 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              <span>پاک‌سازی پیش‌نویس‌ها</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onKeepForLater}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors"
              >
                نگهداری برای بعد
              </button>
              <button
                type="button"
                onClick={handleRestoreClick}
                disabled={selectedDraftIds.size === 0 && !restoreTabsChecked}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-teal-800 hover:bg-teal-900 disabled:opacity-50 text-white transition-colors"
              >
                <ArchiveRestore className="w-4 h-4" />
                <span>باز کردن فرم‌های انتخاب‌شده</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

interface CrashRecoveryBannerProps {
  count: number;
  onOpenModal: () => void;
}

export const CrashRecoveryBanner: React.FC<CrashRecoveryBannerProps> = ({
  count,
  onOpenModal,
}) => {
  if (count <= 0) return null;
  return (
    <div className="bg-amber-50 border-b border-amber-300 px-4 sm:px-6 lg:px-8 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950 no-print">
      <div className="flex items-center gap-2 font-semibold">
        <ArchiveRestore className="w-4 h-4 text-amber-700 shrink-0" />
        <span>
          <strong className="tabular-nums">{toPersianDigits(count)}</strong> فرم یا پیش‌نویس
          ذخیره‌نشده در حافظه موقت برنامه آماده بازیابی است.
        </span>
      </div>
      <button
        type="button"
        onClick={onOpenModal}
        className="px-3 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold transition-colors shrink-0"
      >
        باز کردن و بازیابی فرم‌ها
      </button>
    </div>
  );
};
