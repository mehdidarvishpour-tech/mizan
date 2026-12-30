import type { CheckStatus, CheckType } from '../types/store';

export const CHECK_TYPE_LABELS: Record<CheckType, string> = {
  received: 'چک دریافتی',
  paid: 'چک پرداختی',
};

export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = {
  in_hand: 'نزد صندوق / صادرشده',
  in_transit: 'بین راهی (در جریان وصول)',
  cleared: 'وصول‌شده / پاس‌شده',
  bounced: 'برگشتی',
  endorsed: 'خرج‌شده به غیر',
  cancelled: 'باطل‌شده',
};

export function getCheckStatusLabel(type: CheckType, status: CheckStatus): string {
  if (status === 'in_hand') return type === 'received' ? 'نزد صندوق' : 'صادرشده (سررسید نشده)';
  if (status === 'in_transit') return type === 'received' ? 'بین راهی (در جریان وصول)' : 'بین راهی (در راه پاس)';
  if (status === 'cleared') return type === 'received' ? 'وصول‌شده' : 'پاس‌شده';
  return CHECK_STATUS_LABELS[status];
}

export function getCheckStatusTextClass(status: CheckStatus): string {
  switch (status) {
    case 'cleared':
      return 'text-emerald-700';
    case 'in_transit':
      return 'text-amber-700';
    case 'bounced':
      return 'text-red-700';
    case 'in_hand':
      return 'text-teal-700';
    case 'endorsed':
      return 'text-slate-700';
    case 'cancelled':
      return 'text-slate-400';
  }
}
