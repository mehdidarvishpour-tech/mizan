import type {
  AppUser,
  PermissionMap,
  ReportCategory,
  UserGroup,
  ViewTab,
} from '../types/store';
import { getEffectivePermissions } from './permissions';

export function isAdminUser(user: AppUser, perms: PermissionMap): boolean {
  return user.groupId === 'grp-admin' || (perms.users_manage && perms.settings_manage);
}

export function getUserGroupName(user: AppUser, groups: UserGroup[]): string {
  const found = groups.find((g) => g.id === user.groupId);
  return found?.name ?? 'کاربر عادی';
}

export function canAccessTab(tab: ViewTab, perms: PermissionMap): boolean {
  switch (tab) {
    case 'dashboard':
      // Every signed-in user sees a tailored dashboard/home view based on their permissions
      return true;
    case 'sales':
    case 'offline_pos':
      return perms.sales_view || perms.sales_create;
    case 'purchases':
      return perms.purchases_view || perms.purchases_create;
    case 'inventory':
      return perms.inventory_view;
    case 'treasury':
      return perms.treasury_view || perms.treasury_receipt || perms.treasury_payment;
    case 'journal_vouchers':
      return perms.reports_profit || perms.accounting_coding || perms.treasury_view;
    case 'checks':
      return perms.checks_view || perms.checks_manage;
    case 'reports':
      return (
        perms.reports_profit ||
        perms.sales_view ||
        perms.purchases_view ||
        perms.contacts_view ||
        perms.inventory_view ||
        perms.treasury_view
      );
    case 'contacts':
      return perms.contacts_view || perms.contacts_manage;
    case 'master_overview':
      return perms.master_overview;
    case 'settings':
      return perms.settings_manage;
    case 'accounting_coding':
      return perms.accounting_coding;
    case 'warehouses':
      return perms.warehouses_manage || perms.inventory_view;
    case 'users':
      return perms.users_manage;
    case 'opening_balances':
      return perms.opening_balances;
  }
}

export function canAccessReportCategory(cat: ReportCategory, perms: PermissionMap): boolean {
  switch (cat) {
    case 'sales':
      return perms.sales_view || perms.reports_profit;
    case 'purchases':
      return perms.purchases_view || perms.reports_profit;
    case 'contacts':
      return perms.contacts_view || perms.contacts_ledger || perms.reports_profit;
    case 'accounting':
      return perms.reports_profit || perms.accounting_coding;
    case 'management':
      return perms.reports_profit;
    case 'other':
      return perms.inventory_view || perms.treasury_view || perms.checks_view || perms.reports_profit;
    case 'builder':
      return perms.reports_profit;
  }
}

export function getAccessibleReportCategories(perms: PermissionMap): ReportCategory[] {
  const all: ReportCategory[] = [
    'sales',
    'purchases',
    'contacts',
    'accounting',
    'management',
    'other',
    'builder',
  ];
  return all.filter((c) => canAccessReportCategory(c, perms));
}

export function resolveUserPermissions(user: AppUser, groups: UserGroup[]): PermissionMap {
  return getEffectivePermissions(user, groups);
}

export function getFirstAccessibleTab(perms: PermissionMap): ViewTab {
  if (perms.dashboard_view) return 'dashboard';
  if (perms.sales_view || perms.sales_create) return 'sales';
  if (perms.inventory_view) return 'inventory';
  if (perms.purchases_view || perms.purchases_create) return 'purchases';
  if (perms.treasury_view) return 'treasury';
  return 'dashboard';
}
