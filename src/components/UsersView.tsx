import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CreditCard,
  KeyRound,
  Landmark,
  Monitor,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserCog,
  Users,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  AppUser,
  FinancialAccount,
  FinancialAccountType,
  PermissionMap,
  UserDeviceMode,
  UserGroup,
  UserPermissionMode,
} from '../types/store';
import { formatNumber, toPersianDigits } from '../utils/format';
import {
  buildAllPermissions,
  countEnabledPermissions,
  FINANCIAL_ACCOUNT_TYPE_LABELS,
  getEffectivePermissions,
  PERMISSION_MODULES,
  TOTAL_PERMISSION_COUNT,
} from '../utils/permissions';
import {
  clearUserPassword,
  hasUserPassword,
  setUserPassword,
} from '../utils/authSession';
import { Modal } from './Modal';

type ActiveSubTab = 'users' | 'groups' | 'accounts';
type UserModalTab = 'info' | 'accounts' | 'permissions';

interface UsersViewProps {
  externalOpenCreate?: boolean;
  onExternalCreateHandled?: () => void;
}

export const UsersView: React.FC<UsersViewProps> = ({
  externalOpenCreate,
  onExternalCreateHandled,
}) => {
  const {
    state,
    addUser,
    updateUser,
    deleteUser,
    addUserGroup,
    updateUserGroup,
    deleteUserGroup,
    addFinancialAccount,
    updateFinancialAccount,
    deleteFinancialAccount,
  } = useStore();

  const [subTab, setSubTab] = useState<ActiveSubTab>('users');

  // --- Users tab state ---
  const [userSearch, setUserSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [userModalOpen, setUserModalOpen] = useState(false);
  const [userModalTab, setUserModalTab] = useState<UserModalTab>('info');
  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [uFullName, setUFullName] = useState('');
  const [uUsername, setUUsername] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uGroupId, setUGroupId] = useState('');
  const [uDeviceMode, setUDeviceMode] = useState<UserDeviceMode>('desktop');
  const [uIsActive, setUIsActive] = useState(true);
  const [uNotes, setUNotes] = useState('');
  const [uCashIds, setUCashIds] = useState<string[]>([]);
  const [uPosIds, setUPosIds] = useState<string[]>([]);
  const [uC2cIds, setUC2cIds] = useState<string[]>([]);
  const [uDefaultCash, setUDefaultCash] = useState('');
  const [uDefaultPos, setUDefaultPos] = useState('');
  const [uDefaultC2c, setUDefaultC2c] = useState('');
  const [uPermMode, setUPermMode] = useState<UserPermissionMode>('group');
  const [uCustomPerms, setUCustomPerms] = useState<PermissionMap>(() => buildAllPermissions(false));
  const [uPasswordInput, setUPasswordInput] = useState('');
  const [uHasExistingPassword, setUHasExistingPassword] = useState(false);
  const [userError, setUserError] = useState('');

  // --- Groups tab state ---
  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    state.userGroups[0]?.id ?? ''
  );
  const [groupDraftName, setGroupDraftName] = useState('');
  const [groupDraftDesc, setGroupDraftDesc] = useState('');
  const [groupDraftPerms, setGroupDraftPerms] = useState<PermissionMap>(() =>
    buildAllPermissions(false)
  );
  const [newGroupModalOpen, setNewGroupModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupError, setNewGroupError] = useState('');

  // --- Financial accounts tab state ---
  const [accountTypeFilter, setAccountTypeFilter] = useState<'all' | FinancialAccountType>('all');
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<FinancialAccount | null>(null);
  const [faCode, setFaCode] = useState('');
  const [faName, setFaName] = useState('');
  const [faType, setFaType] = useState<FinancialAccountType>('cash');
  const [faBankName, setFaBankName] = useState('');
  const [faAccountNumber, setFaAccountNumber] = useState('');
  const [faCardNumber, setFaCardNumber] = useState('');
  const [faTerminalId, setFaTerminalId] = useState('');
  const [faIsActive, setFaIsActive] = useState(true);
  const [faIsDefault, setFaIsDefault] = useState(false);
  const [faNotes, setFaNotes] = useState('');
  const [faError, setFaError] = useState('');

  const cashAccounts = useMemo(
    () => state.financialAccounts.filter((a) => a.type === 'cash'),
    [state.financialAccounts]
  );
  const posBanks = useMemo(
    () => state.financialAccounts.filter((a) => a.type === 'pos_bank'),
    [state.financialAccounts]
  );
  const c2cBanks = useMemo(
    () => state.financialAccounts.filter((a) => a.type === 'card_to_card_bank'),
    [state.financialAccounts]
  );

  const selectedGroup = useMemo(
    () => state.userGroups.find((g) => g.id === selectedGroupId) ?? state.userGroups[0] ?? null,
    [state.userGroups, selectedGroupId]
  );

  useEffect(() => {
    if (selectedGroup) {
      setSelectedGroupId(selectedGroup.id);
      setGroupDraftName(selectedGroup.name);
      setGroupDraftDesc(selectedGroup.description ?? '');
      setGroupDraftPerms({ ...selectedGroup.permissions });
    }
  }, [selectedGroup]);

  const openCreateUser = () => {
    const defaultGrp =
      state.userGroups.find((g) => g.id === 'grp-cashier') ?? state.userGroups[0];
    const defCash = cashAccounts.find((a) => a.isDefault) ?? cashAccounts[0];
    const defPos = posBanks.find((a) => a.isDefault) ?? posBanks[0];
    const defC2c = c2cBanks.find((a) => a.isDefault) ?? c2cBanks[0];

    setEditingUser(null);
    setUserModalTab('info');
    setUFullName('');
    setUUsername('');
    setUPhone('');
    setUEmail('');
    setUGroupId(defaultGrp?.id ?? '');
    setUDeviceMode('desktop');
    setUIsActive(true);
    setUNotes('');
    setUCashIds(defCash ? [defCash.id] : []);
    setUPosIds(defPos ? [defPos.id] : []);
    setUC2cIds(defC2c ? [defC2c.id] : []);
    setUDefaultCash(defCash?.id ?? '');
    setUDefaultPos(defPos?.id ?? '');
    setUDefaultC2c(defC2c?.id ?? '');
    setUPermMode('group');
    setUCustomPerms(defaultGrp ? { ...defaultGrp.permissions } : buildAllPermissions(false));
    setUPasswordInput('');
    setUHasExistingPassword(false);
    setUserError('');
    setUserModalOpen(true);
  };

  const openEditUser = (u: AppUser, initialTab: UserModalTab = 'info') => {
    const grp = state.userGroups.find((g) => g.id === u.groupId);
    setEditingUser(u);
    setUserModalTab(initialTab);
    setUFullName(u.fullName);
    setUUsername(u.username);
    setUPhone(u.phone);
    setUEmail(u.email ?? '');
    setUGroupId(u.groupId);
    setUDeviceMode(u.deviceMode ?? 'desktop');
    setUIsActive(u.isActive);
    setUNotes(u.notes ?? '');
    setUCashIds([...u.allowedCashAccountIds]);
    setUPosIds([...u.allowedPosBankIds]);
    setUC2cIds([...u.allowedCardToCardBankIds]);
    setUDefaultCash(u.defaultCashAccountId ?? u.allowedCashAccountIds[0] ?? '');
    setUDefaultPos(u.defaultPosBankId ?? u.allowedPosBankIds[0] ?? '');
    setUDefaultC2c(u.defaultCardToCardBankId ?? u.allowedCardToCardBankIds[0] ?? '');
    setUPermMode(u.permissionMode);
    setUCustomPerms(
      u.permissionMode === 'custom'
        ? { ...u.customPermissions }
        : grp
          ? { ...grp.permissions }
          : buildAllPermissions(false)
    );
    setUPasswordInput('');
    setUHasExistingPassword(hasUserPassword(u.id));
    setUserError('');
    setUserModalOpen(true);
  };

  useEffect(() => {
    if (externalOpenCreate) {
      setSubTab('users');
      openCreateUser();
      onExternalCreateHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenCreate]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return state.users.filter((u) => {
      if (groupFilter !== 'all' && u.groupId !== groupFilter) return false;
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'inactive' && u.isActive) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.code.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q)
      );
    });
  }, [state.users, userSearch, groupFilter, statusFilter]);

  const filteredFinancialAccounts = useMemo(() => {
    if (accountTypeFilter === 'all') return state.financialAccounts;
    return state.financialAccounts.filter((a) => a.type === accountTypeFilter);
  }, [state.financialAccounts, accountTypeFilter]);

  const toggleAccountId = (
    id: string,
    selected: string[],
    setSelected: React.Dispatch<React.SetStateAction<string[]>>,
    defaultId: string,
    setDefaultId: React.Dispatch<React.SetStateAction<string>>
  ) => {
    if (selected.includes(id)) {
      const next = selected.filter((x) => x !== id);
      setSelected(next);
      if (defaultId === id) setDefaultId(next[0] ?? '');
    } else {
      const next = [...selected, id];
      setSelected(next);
      if (!defaultId) setDefaultId(id);
    }
  };

  // NOTE: Intentionally excludes uPasswordInput so passwords are NEVER persisted to localStorage.
  const userDraftPayload = useMemo(
    () => ({
      editingUserId: editingUser?.id ?? null,
      userModalTab,
      uFullName,
      uUsername,
      uPhone,
      uEmail,
      uGroupId,
      uDeviceMode,
      uIsActive,
      uNotes,
      uCashIds,
      uPosIds,
      uC2cIds,
      uDefaultCash,
      uDefaultPos,
      uDefaultC2c,
      uPermMode,
      uCustomPerms,
    }),
    [
      editingUser,
      userModalTab,
      uFullName,
      uUsername,
      uPhone,
      uEmail,
      uGroupId,
      uDeviceMode,
      uIsActive,
      uNotes,
      uCashIds,
      uPosIds,
      uC2cIds,
      uDefaultCash,
      uDefaultPos,
      uDefaultC2c,
      uPermMode,
      uCustomPerms,
    ]
  );

  const { clearSavedDraft: clearUserSavedDraft } = useFormCrashDraft<typeof userDraftPayload>({
    formId: 'user_form',
    view: 'users',
    label: 'فرم تعریف/ویرایش کاربر',
    summary: uFullName.trim() || uUsername.trim() || undefined,
    isDirty:
      userModalOpen &&
      (uFullName.trim().length > 0 ||
        uUsername.trim().length > 0 ||
        uPhone.trim().length > 0 ||
        uEmail.trim().length > 0 ||
        uNotes.trim().length > 0 ||
        Boolean(editingUser)),
    data: userDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      const existing = d.editingUserId
        ? state.users.find((u) => u.id === d.editingUserId) ?? null
        : null;
      setEditingUser(existing);
      setUserModalTab(d.userModalTab ?? 'info');
      setUFullName(d.uFullName || '');
      setUUsername(d.uUsername || '');
      setUPhone(d.uPhone || '');
      setUEmail(d.uEmail || '');
      setUGroupId(d.uGroupId || '');
      setUDeviceMode(d.uDeviceMode ?? 'desktop');
      setUIsActive(d.uIsActive ?? true);
      setUNotes(d.uNotes || '');
      setUCashIds(Array.isArray(d.uCashIds) ? d.uCashIds : []);
      setUPosIds(Array.isArray(d.uPosIds) ? d.uPosIds : []);
      setUC2cIds(Array.isArray(d.uC2cIds) ? d.uC2cIds : []);
      setUDefaultCash(d.uDefaultCash || '');
      setUDefaultPos(d.uDefaultPos || '');
      setUDefaultC2c(d.uDefaultC2c || '');
      setUPermMode(d.uPermMode ?? 'group');
      if (d.uCustomPerms) setUCustomPerms(d.uCustomPerms);
      setUPasswordInput('');
      setUHasExistingPassword(existing ? hasUserPassword(existing.id) : false);
      setUserError('');
      setSubTab('users');
      setUserModalOpen(true);
    },
  });

  const newGroupDraftPayload = useMemo(
    () => ({ newGroupName, newGroupDesc }),
    [newGroupName, newGroupDesc]
  );

  const { clearSavedDraft: clearNewGroupSavedDraft } = useFormCrashDraft<typeof newGroupDraftPayload>({
    formId: 'user_group_create_form',
    view: 'users',
    label: 'فرم ایجاد گروه کاربری',
    summary: newGroupName.trim() || undefined,
    isDirty: newGroupModalOpen && (newGroupName.trim().length > 0 || newGroupDesc.trim().length > 0),
    data: newGroupDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setNewGroupName(d.newGroupName || '');
      setNewGroupDesc(d.newGroupDesc || '');
      setNewGroupError('');
      setSubTab('groups');
      setNewGroupModalOpen(true);
    },
  });

  const faDraftPayload = useMemo(
    () => ({
      editingAccountId: editingAccount?.id ?? null,
      faCode,
      faName,
      faType,
      faBankName,
      faAccountNumber,
      faCardNumber,
      faTerminalId,
      faIsActive,
      faIsDefault,
      faNotes,
    }),
    [
      editingAccount,
      faCode,
      faName,
      faType,
      faBankName,
      faAccountNumber,
      faCardNumber,
      faTerminalId,
      faIsActive,
      faIsDefault,
      faNotes,
    ]
  );

  const { clearSavedDraft: clearFaSavedDraft } = useFormCrashDraft<typeof faDraftPayload>({
    formId: 'financial_account_form',
    view: 'users',
    label: 'فرم حساب بانکی/صندوق',
    summary: faName.trim() || faCode.trim() || undefined,
    isDirty:
      accountModalOpen &&
      (faName.trim().length > 0 ||
        faBankName.trim().length > 0 ||
        faAccountNumber.trim().length > 0 ||
        faCardNumber.trim().length > 0 ||
        faNotes.trim().length > 0 ||
        Boolean(editingAccount)),
    data: faDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      const existing = d.editingAccountId
        ? state.financialAccounts.find((a) => a.id === d.editingAccountId) ?? null
        : null;
      setEditingAccount(existing);
      setFaCode(d.faCode || '');
      setFaName(d.faName || '');
      setFaType(d.faType ?? 'cash');
      setFaBankName(d.faBankName || '');
      setFaAccountNumber(d.faAccountNumber || '');
      setFaCardNumber(d.faCardNumber || '');
      setFaTerminalId(d.faTerminalId || '');
      setFaIsActive(d.faIsActive ?? true);
      setFaIsDefault(Boolean(d.faIsDefault));
      setFaNotes(d.faNotes || '');
      setFaError('');
      setSubTab('accounts');
      setAccountModalOpen(true);
    },
  });

  const handleUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserError('');
    if (!uFullName.trim() || !uUsername.trim()) {
      setUserError('لطفاً نام و نام خانوادگی و نام کاربری را وارد کنید.');
      setUserModalTab('info');
      return;
    }
    if (!uGroupId) {
      setUserError('لطفاً یک گروه کاربری انتخاب کنید.');
      setUserModalTab('info');
      return;
    }
    const cleanPassword = uPasswordInput.trim();
    if (cleanPassword.length > 0 && cleanPassword.length < 6) {
      setUserError('رمز عبور باید حداقل ۶ کاراکتر باشد (یا برای تنظیم در اولین ورود خالی بگذارید).');
      setUserModalTab('info');
      return;
    }
    const payload = {
      fullName: uFullName.trim(),
      username: uUsername.trim(),
      phone: uPhone.trim(),
      email: uEmail.trim() || undefined,
      groupId: uGroupId,
      deviceMode: uDeviceMode,
      isActive: uIsActive,
      allowedCashAccountIds: uCashIds,
      allowedPosBankIds: uPosIds,
      allowedCardToCardBankIds: uC2cIds,
      defaultCashAccountId: uCashIds.includes(uDefaultCash) ? uDefaultCash : uCashIds[0],
      defaultPosBankId: uPosIds.includes(uDefaultPos) ? uDefaultPos : uPosIds[0],
      defaultCardToCardBankId: uC2cIds.includes(uDefaultC2c) ? uDefaultC2c : uC2cIds[0],
      permissionMode: uPermMode,
      customPermissions: uCustomPerms,
      notes: uNotes.trim() || undefined,
    };

    const res = editingUser
      ? updateUser(editingUser.id, payload)
      : addUser(payload);

    if (!res.ok) {
      setUserError(res.error ?? 'خطا در ذخیره اطلاعات کاربر.');
      return;
    }

    const createdUser = (res as { user?: AppUser }).user;
    const targetId = editingUser?.id ?? createdUser?.id ?? null;
    if (targetId && cleanPassword.length >= 6) {
      await setUserPassword(targetId, cleanPassword);
    }

    clearUserSavedDraft();
    setUPasswordInput('');
    setUserModalOpen(false);
  };

  const handleResetPermsFromGroup = () => {
    const grp = state.userGroups.find((g) => g.id === uGroupId);
    if (grp) {
      setUCustomPerms({ ...grp.permissions });
    }
  };

  const handleSaveGroup = () => {
    if (!selectedGroup) return;
    updateUserGroup(selectedGroup.id, {
      name: groupDraftName.trim() || selectedGroup.name,
      description: groupDraftDesc.trim() || undefined,
      permissions: { ...groupDraftPerms },
    });
  };

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    setNewGroupError('');
    if (!newGroupName.trim()) {
      setNewGroupError('نام گروه کاربری الزامی است.');
      return;
    }
    const res = addUserGroup({
      name: newGroupName.trim(),
      description: newGroupDesc.trim() || undefined,
      isSystem: false,
      permissions: buildAllPermissions(false),
    });
    if (!res.ok) {
      setNewGroupError(res.error ?? 'خطا در ایجاد گروه.');
      return;
    }
    if (res.group) {
      setSelectedGroupId(res.group.id);
    }
    clearNewGroupSavedDraft();
    setNewGroupName('');
    setNewGroupDesc('');
    setNewGroupModalOpen(false);
  };

  const openCreateFinancialAccount = (type: FinancialAccountType = 'cash') => {
    const prefix = type === 'cash' ? '۱۰۱' : type === 'pos_bank' ? '۱۰۲' : '۱۰۳';
    const countOfType = state.financialAccounts.filter((a) => a.type === type).length + 1;
    setEditingAccount(null);
    setFaType(type);
    setFaCode(toPersianDigits(`${prefix}${String(countOfType).padStart(2, '0')}`));
    setFaName('');
    setFaBankName('');
    setFaAccountNumber('');
    setFaCardNumber('');
    setFaTerminalId('');
    setFaIsActive(true);
    setFaIsDefault(false);
    setFaNotes('');
    setFaError('');
    setAccountModalOpen(true);
  };

  const openEditFinancialAccount = (acc: FinancialAccount) => {
    setEditingAccount(acc);
    setFaType(acc.type);
    setFaCode(acc.code);
    setFaName(acc.name);
    setFaBankName(acc.bankName ?? '');
    setFaAccountNumber(acc.accountNumber ?? '');
    setFaCardNumber(acc.cardNumber ?? '');
    setFaTerminalId(acc.terminalId ?? '');
    setFaIsActive(acc.isActive);
    setFaIsDefault(Boolean(acc.isDefault));
    setFaNotes(acc.notes ?? '');
    setFaError('');
    setAccountModalOpen(true);
  };

  const handleFinancialAccountSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFaError('');
    if (!faCode.trim() || !faName.trim()) {
      setFaError('کد و عنوان حساب الزامی است.');
      return;
    }
    const payload = {
      code: faCode.trim(),
      name: faName.trim(),
      type: faType,
      bankName: faType === 'cash' ? undefined : faBankName.trim() || undefined,
      accountNumber: faType === 'cash' ? undefined : faAccountNumber.trim() || undefined,
      cardNumber: faType === 'card_to_card_bank' ? faCardNumber.trim() || undefined : undefined,
      terminalId: faType === 'pos_bank' ? faTerminalId.trim() || undefined : undefined,
      isActive: faIsActive,
      isDefault: faIsDefault,
      notes: faNotes.trim() || undefined,
    };
    const res = editingAccount
      ? updateFinancialAccount(editingAccount.id, payload)
      : addFinancialAccount(payload);
    if (!res.ok) {
      setFaError(res.error ?? 'خطا در ثبت حساب.');
      return;
    }
    clearFaSavedDraft();
    setAccountModalOpen(false);
  };

  const renderPermissionMatrix = (
    perms: PermissionMap,
    readOnly: boolean,
    onChange?: (next: PermissionMap) => void
  ) => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {PERMISSION_MODULES.map((mod) => {
        const modEnabledCount = mod.permissions.filter((p) => perms[p.key]).length;
        const allChecked = modEnabledCount === mod.permissions.length;
        return (
          <div key={mod.id} className="border border-slate-200 rounded-lg bg-white overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-bold text-slate-800 truncate">{mod.title}</span>
                <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                  ({toPersianDigits(modEnabledCount)}/{toPersianDigits(mod.permissions.length)})
                </span>
              </div>
              {!readOnly && onChange && (
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...perms };
                    for (const p of mod.permissions) {
                      next[p.key] = !allChecked;
                    }
                    onChange(next);
                  }}
                  className="text-[11px] font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
                >
                  {allChecked ? 'لغو همه' : 'انتخاب همه'}
                </button>
              )}
            </div>
            <div className="p-3 space-y-2">
              {mod.permissions.map((perm) => (
                <label
                  key={perm.key}
                  className={`flex items-center gap-2.5 text-xs ${
                    readOnly ? 'text-slate-600 cursor-default' : 'text-slate-800 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={Boolean(perms[perm.key])}
                    onChange={(e) => {
                      if (readOnly || !onChange) return;
                      onChange({ ...perms, [perm.key]: e.target.checked });
                    }}
                    className="w-4 h-4 accent-teal-700 rounded disabled:opacity-60"
                  />
                  <span>{perm.label}</span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );

  const selectedUserGroupForModal = state.userGroups.find((g) => g.id === uGroupId) ?? null;

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">کاربران تعریف‌شده</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatNumber(state.users.filter((u) => u.isActive).length)}
            <span className="text-xs font-normal text-slate-500 mr-1.5">
              فعال از {formatNumber(state.users.length)} کاربر
            </span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">گروه‌های کاربری</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatNumber(state.userGroups.length)}{' '}
            <span className="text-xs font-normal text-slate-500">گروه</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">صندوق‌های نقدی</div>
          <div className="mt-2 text-2xl font-bold text-teal-800 tabular-nums">
            {formatNumber(cashAccounts.length)}{' '}
            <span className="text-xs font-normal text-slate-500">حساب</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">بانک‌های پوز و کارت‌به‌کارت</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatNumber(posBanks.length + c2cBanks.length)}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({formatNumber(posBanks.length)} پوز · {formatNumber(c2cBanks.length)} کارت‌به‌کارت)
            </span>
          </div>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'users', label: 'کاربران سیستم', icon: Users },
                { id: 'groups', label: 'گروه‌ها و مجوزها', icon: ShieldCheck },
                { id: 'accounts', label: 'حساب‌های صندوق و بانک', icon: Landmark },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    subTab === t.id
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {subTab === 'users' && (
            <button
              type="button"
              onClick={openCreateUser}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>تعریف کاربر جدید</span>
            </button>
          )}
          {subTab === 'groups' && (
            <button
              type="button"
              onClick={() => {
                setNewGroupName('');
                setNewGroupDesc('');
                setNewGroupError('');
                setNewGroupModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>ایجاد گروه جدید</span>
            </button>
          )}
          {subTab === 'accounts' && (
            <button
              type="button"
              onClick={() => openCreateFinancialAccount('cash')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>تعریف حساب صندوق / بانک</span>
            </button>
          )}
        </div>

        {/* TAB 1: USERS */}
        {subTab === 'users' && (
          <div>
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="جستجوی نام، نام کاربری، کد یا همراه..."
                  className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
                />
              </div>

              <select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              >
                <option value="all">همه گروه‌های کاربری</option>
                {state.userGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              >
                <option value="all">همه وضعیت‌ها</option>
                <option value="active">فقط فعال</option>
                <option value="inactive">فقط غیرفعال</option>
              </select>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="py-16 px-6 text-center text-sm text-slate-500">
                کاربری با این شرایط یافت نشد.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4 whitespace-nowrap">کد</th>
                      <th className="py-3 px-4">نام و نام کاربری</th>
                      <th className="py-3 px-4 whitespace-nowrap">گروه کاربری</th>
                      <th className="py-3 px-4 whitespace-nowrap">نوع رابط کاربری</th>
                      <th className="py-3 px-4 whitespace-nowrap">دسترسی به حساب‌ها</th>
                      <th className="py-3 px-4 whitespace-nowrap">حالت و تعداد مجوزها</th>
                      <th className="py-3 px-4 whitespace-nowrap">وضعیت</th>
                      <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredUsers.map((u) => {
                      const grp = state.userGroups.find((g) => g.id === u.groupId);
                      const effective = getEffectivePermissions(u, state.userGroups);
                      const enabledCount = countEnabledPermissions(effective);

                      return (
                        <tr key={u.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 text-xs font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                            {u.code}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{u.fullName}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2 tabular-nums">
                              <span dir="ltr">@{u.username}</span>
                              {u.phone && <span>· {toPersianDigits(u.phone)}</span>}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                            {grp?.name ?? '—'}
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 font-semibold ${
                                u.deviceMode === 'mobile' ? 'text-teal-800' : 'text-slate-700'
                              }`}
                            >
                              {u.deviceMode === 'mobile' ? (
                                <>
                                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                                  <span>موبایل</span>
                                </>
                              ) : (
                                <>
                                  <Monitor className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                                  <span>سیستم (ویندوز)</span>
                                </>
                              )}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                              <span>
                                صندوق: <strong className="text-slate-900">{formatNumber(u.allowedCashAccountIds.length)}</strong>
                              </span>
                              <span>
                                پوز: <strong className="text-slate-900">{formatNumber(u.allowedPosBankIds.length)}</strong>
                              </span>
                              <span>
                                کارت‌به‌کارت: <strong className="text-slate-900">{formatNumber(u.allowedCardToCardBankIds.length)}</strong>
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openEditUser(u, 'permissions')}
                              className="text-right group"
                              title="مشاهده و ویرایش دسترسی‌ها"
                            >
                              <div
                                className={`text-xs font-semibold group-hover:underline ${
                                  u.permissionMode === 'custom'
                                    ? 'text-amber-700'
                                    : 'text-teal-800'
                                }`}
                              >
                                {u.permissionMode === 'custom'
                                  ? 'تنظیم دستی (اختصاصی)'
                                  : 'پیروی از گروه'}
                              </div>
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                {toPersianDigits(enabledCount)} از{' '}
                                {toPersianDigits(TOTAL_PERMISSION_COUNT)} مجوز فعال
                              </div>
                            </button>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => updateUser(u.id, { isActive: !u.isActive })}
                              className={`text-xs font-semibold ${
                                u.isActive ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {u.isActive ? 'فعال' : 'غیرفعال'}
                            </button>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => openEditUser(u, 'accounts')}
                                className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                                title="تنظیم دسترسی حساب‌های صندوق و بانک"
                              >
                                <Landmark className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditUser(u, 'info')}
                                className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                                title="ویرایش کاربر و دسترسی‌ها"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteUser(u.id)}
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                                title="حذف کاربر"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: GROUPS & PERMISSION MATRIX */}
        {subTab === 'groups' && (
          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 space-y-2">
              {state.userGroups.map((grp: UserGroup) => {
                const userCount = state.users.filter((u) => u.groupId === grp.id).length;
                const enabledCount = countEnabledPermissions(grp.permissions);
                const isSelected = selectedGroup?.id === grp.id;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => setSelectedGroupId(grp.id)}
                    className={`w-full text-right p-3.5 rounded-lg border transition-colors ${
                      isSelected
                        ? 'bg-teal-50/70 border-teal-300'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">{grp.name}</span>
                      <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                        {toPersianDigits(userCount)} کاربر
                      </span>
                    </div>
                    {grp.description && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2">{grp.description}</p>
                    )}
                    <div className="mt-2 text-[11px] font-medium text-teal-800 tabular-nums">
                      {toPersianDigits(enabledCount)} از {toPersianDigits(TOTAL_PERMISSION_COUNT)} دسترسی فعال
                      {grp.isSystem ? ' · گروه پیش‌فرض' : ''}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-8 space-y-4">
              {selectedGroup && (
                <>
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          عنوان گروه
                        </label>
                        <input
                          type="text"
                          value={groupDraftName}
                          onChange={(e) => setGroupDraftName(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          توضیحات گروه
                        </label>
                        <input
                          type="text"
                          value={groupDraftDesc}
                          onChange={(e) => setGroupDraftDesc(e.target.value)}
                          placeholder="شرح نقش و وظایف..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <div className="text-xs text-slate-600 tabular-nums">
                        تغییرات روی کاربرانی که در حالت «پیروی از گروه» هستند اعمال می‌شود.
                      </div>
                      <div className="flex items-center gap-2">
                        {!selectedGroup.isSystem && (
                          <button
                            type="button"
                            onClick={() => deleteUserGroup(selectedGroup.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف گروه</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleSaveGroup}
                          className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>ذخیره دسترسی‌های گروه</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {renderPermissionMatrix(groupDraftPerms, false, setGroupDraftPerms)}
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: FINANCIAL ACCOUNTS */}
        {subTab === 'accounts' && (
          <div>
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                {(
                  [
                    ['all', 'همه حساب‌ها'],
                    ['cash', 'صندوق نقدی'],
                    ['pos_bank', 'بانک کارت‌خوان (پوز)'],
                    ['card_to_card_bank', 'بانک کارت‌به‌کارت'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setAccountTypeFilter(k)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                      accountTypeFilter === k
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => openCreateFinancialAccount('cash')}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
                >
                  + صندوق
                </button>
                <button
                  type="button"
                  onClick={() => openCreateFinancialAccount('pos_bank')}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
                >
                  + پوز
                </button>
                <button
                  type="button"
                  onClick={() => openCreateFinancialAccount('card_to_card_bank')}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
                >
                  + کارت‌به‌کارت
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">کد حساب</th>
                    <th className="py-3 px-4">عنوان حساب</th>
                    <th className="py-3 px-4 whitespace-nowrap">نوع حساب</th>
                    <th className="py-3 px-4">مشخصات بانکی / شماره کارت / ترمینال</th>
                    <th className="py-3 px-4 whitespace-nowrap">کاربران مجاز</th>
                    <th className="py-3 px-4 whitespace-nowrap">وضعیت</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredFinancialAccounts.map((acc) => {
                    const userCount = state.users.filter((u) =>
                      acc.type === 'cash'
                        ? u.allowedCashAccountIds.includes(acc.id)
                        : acc.type === 'pos_bank'
                          ? u.allowedPosBankIds.includes(acc.id)
                          : u.allowedCardToCardBankIds.includes(acc.id)
                    ).length;

                    const Icon =
                      acc.type === 'cash'
                        ? Banknote
                        : acc.type === 'pos_bank'
                          ? CreditCard
                          : Landmark;

                    return (
                      <tr key={acc.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 text-xs font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                          {acc.code}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 flex items-center gap-2">
                            <Icon className="w-4 h-4 text-teal-700 shrink-0" />
                            <span>{acc.name}</span>
                            {acc.isDefault && (
                              <span className="text-[10px] font-medium text-teal-800">
                                (پیش‌فرض)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {FINANCIAL_ACCOUNT_TYPE_LABELS[acc.type]}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                          {acc.type === 'cash' ? (
                            acc.notes || 'صندوق نگهداری وجه نقد'
                          ) : (
                            <div className="space-y-0.5">
                              {acc.bankName && <span>{acc.bankName}</span>}
                              {acc.accountNumber && (
                                <span className="text-slate-500"> · حساب: {acc.accountNumber}</span>
                              )}
                              {acc.terminalId && (
                                <span className="block text-[11px] text-slate-500">
                                  ترمینال پوز: {acc.terminalId}
                                </span>
                              )}
                              {acc.cardNumber && (
                                <span className="block text-[11px] text-slate-500" dir="ltr">
                                  {acc.cardNumber}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {toPersianDigits(userCount)} کاربر
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`text-xs font-semibold ${
                              acc.isActive ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {acc.isActive ? 'فعال' : 'غیرفعال'}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openEditFinancialAccount(acc)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                              title="ویرایش حساب"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteFinancialAccount(acc.id)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                              title="حذف حساب"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* USER EDITOR MODAL */}
      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={editingUser ? `ویرایش کاربر: ${editingUser.fullName}` : 'تعریف کاربر جدید'}
        subtitle="تخصیص حساب‌های صندوق نقدی، بانک کارت‌خوان، بانک کارت‌به‌کارت و سطح دسترسی گروهی یا دستی"
        size="xl"
      >
        <form onSubmit={handleUserSubmit} className="space-y-5">
          {userError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {userError}
            </div>
          )}

          {/* Inner Modal Tabs */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'info', label: '۱. مشخصات و گروه', icon: UserCog },
                { id: 'accounts', label: '۲. دسترسی به حساب‌ها', icon: Landmark },
                { id: 'permissions', label: '۳. لیست دسترسی‌ها', icon: ShieldCheck },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setUserModalTab(t.id)}
                  className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    userModalTab === t.id
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {userModalTab === 'info' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نام و نام خانوادگی *
                  </label>
                  <input
                    type="text"
                    value={uFullName}
                    onChange={(e) => setUFullName(e.target.value)}
                    placeholder="مثلاً: رضا احمدی"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نام کاربری (لاتین) *
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={uUsername}
                    onChange={(e) => setUUsername(e.target.value)}
                    placeholder="r.ahmadi"
                    className="w-full px-3 py-2 text-sm text-left border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شماره همراه
                  </label>
                  <input
                    type="text"
                    value={uPhone}
                    onChange={(e) => setUPhone(e.target.value)}
                    placeholder="۰۹۱۲..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    ایمیل (اختیاری)
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    value={uEmail}
                    onChange={(e) => setUEmail(e.target.value)}
                    placeholder="user@store.ir"
                    className="w-full px-3 py-2 text-sm text-left border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    گروه کاربری *
                  </label>
                  <select
                    value={uGroupId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setUGroupId(nextId);
                      if (uPermMode === 'group') {
                        const grp = state.userGroups.find((g) => g.id === nextId);
                        if (grp) setUCustomPerms({ ...grp.permissions });
                      }
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    {state.userGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({toPersianDigits(countEnabledPermissions(g.permissions))} مجوز)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-2 pt-1">
                  <div className="text-xs font-semibold text-slate-700">
                    نوع دستگاه / رابط کاربری هنگام ورود *
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setUDeviceMode('desktop')}
                      className={`flex items-center gap-3 p-3 rounded-lg border text-right transition-colors ${
                        uDeviceMode === 'desktop'
                          ? 'bg-teal-50 border-teal-600 text-teal-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Monitor className="w-5 h-5 shrink-0 text-teal-700" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold">سیستم (دسکتاپ / ویندوز)</div>
                        <div className="text-[11px] opacity-80">
                          نمایش منوی کامل کناری و جداول گسترده
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUDeviceMode('mobile')}
                      className={`flex items-center gap-3 p-3 rounded-lg border text-right transition-colors ${
                        uDeviceMode === 'mobile'
                          ? 'bg-teal-50 border-teal-600 text-teal-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Smartphone className="w-5 h-5 shrink-0 text-teal-700" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold">موبایل (تلفن همراه)</div>
                        <div className="text-[11px] opacity-80">
                          نمایش فشرده موبایل با نوار ناوبری پایین صفحه
                        </div>
                      </div>
                    </button>
                  </div>
                </div>
                <div className="flex items-end pb-1 sm:col-span-2">
                  <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={uIsActive}
                      onChange={(e) => setUIsActive(e.target.checked)}
                      className="w-4 h-4 accent-teal-700 rounded"
                    />
                    <span>حساب کاربری فعال است</span>
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  توضیحات / شیفت کاری
                </label>
                <input
                  type="text"
                  value={uNotes}
                  onChange={(e) => setUNotes(e.target.value)}
                  placeholder="مثلاً: صندوقدار شیفت عصر طبقه همکف..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <KeyRound className="w-3.5 h-3.5 text-teal-700" />
                    <span>
                      {editingUser
                        ? 'تغییر یا بازنشانی رمز عبور کاربر'
                        : 'رمز عبور اولیه کاربر (اختیاری)'}
                    </span>
                  </label>
                  {editingUser && uHasExistingPassword && (
                    <button
                      type="button"
                      onClick={() => {
                        clearUserPassword(editingUser.id);
                        setUHasExistingPassword(false);
                        setUPasswordInput('');
                      }}
                      className="text-xs font-medium text-red-700 hover:text-red-800 hover:underline"
                    >
                      بازنشانی رمز (اجبار به تعریف در ورود بعدی)
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={uPasswordInput}
                  onChange={(e) => setUPasswordInput(e.target.value)}
                  placeholder={
                    editingUser && uHasExistingPassword
                      ? 'برای تغییر رمز، رمز جدید (حداقل ۶ کاراکتر) را وارد کنید'
                      : 'حداقل ۶ کاراکتر — یا خالی بگذارید تا کاربر در اولین ورود تعیین کند'
                  }
                  className="w-full px-3 py-2 text-sm text-left border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                />
                <p className="text-[11px] text-slate-500">
                  {editingUser
                    ? uHasExistingPassword
                      ? 'رمز عبور برای این حساب ثبت شده است. تنها به‌صورت هش نمک‌دار نگهداری می‌شود.'
                      : 'در حال حاضر رمز عبوری ثبت نشده؛ کاربر در اولین ورود رمز خود را تعیین می‌کند.'
                    : 'اگر این کادر خالی بماند، کاربر در اولین ورود به سامانه رمز عبور اختصاصی خود را ثبت خواهد کرد.'}
                </p>
              </div>
            </div>
          )}

          {userModalTab === 'accounts' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Cash Accounts */}
              <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <Banknote className="w-4 h-4 text-teal-700" />
                    <span>صندوق نقدی</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (uCashIds.length === cashAccounts.length) {
                        setUCashIds([]);
                        setUDefaultCash('');
                      } else {
                        setUCashIds(cashAccounts.map((a) => a.id));
                        if (!uDefaultCash && cashAccounts[0]) setUDefaultCash(cashAccounts[0].id);
                      }
                    }}
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    {uCashIds.length === cashAccounts.length ? 'لغو همه' : 'همه'}
                  </button>
                </div>
                <div className="p-3 space-y-2.5">
                  {cashAccounts.map((acc) => {
                    const checked = uCashIds.includes(acc.id);
                    return (
                      <div key={acc.id} className="space-y-1">
                        <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              toggleAccountId(
                                acc.id,
                                uCashIds,
                                setUCashIds,
                                uDefaultCash,
                                setUDefaultCash
                              )
                            }
                            className="w-4 h-4 mt-0.5 accent-teal-700 rounded"
                          />
                          <div>
                            <div className="font-semibold">{acc.name}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              کد: {acc.code}
                            </div>
                          </div>
                        </label>
                        {checked && (
                          <button
                            type="button"
                            onClick={() => setUDefaultCash(acc.id)}
                            className={`mr-6 text-[10px] font-semibold ${
                              uDefaultCash === acc.id
                                ? 'text-teal-700'
                                : 'text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            {uDefaultCash === acc.id ? '✓ صندوق پیش‌فرض کاربر' : 'تنظیم به عنوان پیش‌فرض'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* POS Banks */}
              <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-teal-700" />
                    <span>بانک کارت‌خوان (پوز)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (uPosIds.length === posBanks.length) {
                        setUPosIds([]);
                        setUDefaultPos('');
                      } else {
                        setUPosIds(posBanks.map((a) => a.id));
                        if (!uDefaultPos && posBanks[0]) setUDefaultPos(posBanks[0].id);
                      }
                    }}
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    {uPosIds.length === posBanks.length ? 'لغو همه' : 'همه'}
                  </button>
                </div>
                <div className="p-3 space-y-2.5">
                  {posBanks.map((acc) => {
                    const checked = uPosIds.includes(acc.id);
                    return (
                      <div key={acc.id} className="space-y-1">
                        <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              toggleAccountId(
                                acc.id,
                                uPosIds,
                                setUPosIds,
                                uDefaultPos,
                                setUDefaultPos
                              )
                            }
                            className="w-4 h-4 mt-0.5 accent-teal-700 rounded"
                          />
                          <div>
                            <div className="font-semibold">{acc.name}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {acc.terminalId ? `ترمینال: ${acc.terminalId}` : `کد: ${acc.code}`}
                            </div>
                          </div>
                        </label>
                        {checked && (
                          <button
                            type="button"
                            onClick={() => setUDefaultPos(acc.id)}
                            className={`mr-6 text-[10px] font-semibold ${
                              uDefaultPos === acc.id
                                ? 'text-teal-700'
                                : 'text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            {uDefaultPos === acc.id ? '✓ پوز پیش‌فرض کاربر' : 'تنظیم به عنوان پیش‌فرض'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Card-to-Card Banks */}
              <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <Landmark className="w-4 h-4 text-teal-700" />
                    <span>بانک کارت‌به‌کارت</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (uC2cIds.length === c2cBanks.length) {
                        setUC2cIds([]);
                        setUDefaultC2c('');
                      } else {
                        setUC2cIds(c2cBanks.map((a) => a.id));
                        if (!uDefaultC2c && c2cBanks[0]) setUDefaultC2c(c2cBanks[0].id);
                      }
                    }}
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    {uC2cIds.length === c2cBanks.length ? 'لغو همه' : 'همه'}
                  </button>
                </div>
                <div className="p-3 space-y-2.5">
                  {c2cBanks.map((acc) => {
                    const checked = uC2cIds.includes(acc.id);
                    return (
                      <div key={acc.id} className="space-y-1">
                        <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              toggleAccountId(
                                acc.id,
                                uC2cIds,
                                setUC2cIds,
                                uDefaultC2c,
                                setUDefaultC2c
                              )
                            }
                            className="w-4 h-4 mt-0.5 accent-teal-700 rounded"
                          />
                          <div>
                            <div className="font-semibold">{acc.name}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums" dir="ltr">
                              {acc.cardNumber ?? acc.accountNumber ?? acc.code}
                            </div>
                          </div>
                        </label>
                        {checked && (
                          <button
                            type="button"
                            onClick={() => setUDefaultC2c(acc.id)}
                            className={`mr-6 text-[10px] font-semibold ${
                              uDefaultC2c === acc.id
                                ? 'text-teal-700'
                                : 'text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            {uDefaultC2c === acc.id
                              ? '✓ کارت پیش‌فرض کاربر'
                              : 'تنظیم به عنوان پیش‌فرض'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {userModalTab === 'permissions' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setUPermMode('group')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      uPermMode === 'group'
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    بر اساس گروه ({selectedUserGroupForModal?.name ?? '—'})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (uPermMode === 'group' && selectedUserGroupForModal) {
                        setUCustomPerms({ ...selectedUserGroupForModal.permissions });
                      }
                      setUPermMode('custom');
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      uPermMode === 'custom'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    تنظیم دستی (اختصاصی)
                  </button>
                </div>

                {uPermMode === 'custom' ? (
                  <button
                    type="button"
                    onClick={handleResetPermsFromGroup}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>بازنشانی از مجوزهای گروه</span>
                  </button>
                ) : (
                  <span className="text-xs text-slate-500">
                    در این حالت مجوزها به‌صورت خودکار از گروه کاربری خوانده می‌شوند.
                  </span>
                )}
              </div>

              {renderPermissionMatrix(
                uPermMode === 'group' && selectedUserGroupForModal
                  ? selectedUserGroupForModal.permissions
                  : uCustomPerms,
                uPermMode === 'group',
                uPermMode === 'custom' ? setUCustomPerms : undefined
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setUserModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              {editingUser ? 'ذخیره تغییرات کاربر' : 'ثبت کاربر جدید'}
            </button>
          </div>
        </form>
      </Modal>

      {/* NEW GROUP MODAL */}
      <Modal
        open={newGroupModalOpen}
        onClose={() => setNewGroupModalOpen(false)}
        title="ایجاد گروه کاربری جدید"
        subtitle="پس از ایجاد گروه می‌توانید ماتریس دسترسی‌های آن را تنظیم کنید."
        size="md"
      >
        <form onSubmit={handleCreateGroup} className="space-y-4">
          {newGroupError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {newGroupError}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              عنوان گروه *
            </label>
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="مثلاً: مدیر فروش، حسابرس، صندوقدار شب..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">توضیحات</label>
            <input
              type="text"
              value={newGroupDesc}
              onChange={(e) => setNewGroupDesc(e.target.value)}
              placeholder="شرح مسئولیت‌های این گروه..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setNewGroupModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ایجاد گروه
            </button>
          </div>
        </form>
      </Modal>

      {/* FINANCIAL ACCOUNT MODAL */}
      <Modal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title={editingAccount ? 'ویرایش حساب صندوق / بانک' : 'تعریف حساب صندوق نقدی یا بانک جدید'}
        subtitle="این حساب‌ها برای تخصیص دسترسی کاربران به صندوق نقدی، کارت‌خوان و کارت‌به‌کارت استفاده می‌شوند."
        size="lg"
      >
        <form onSubmit={handleFinancialAccountSubmit} className="space-y-4">
          {faError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {faError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نوع حساب *
              </label>
              <select
                value={faType}
                onChange={(e) => setFaType(e.target.value as FinancialAccountType)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="cash">صندوق نقدی</option>
                <option value="pos_bank">بانک کارت‌خوان (پوز)</option>
                <option value="card_to_card_bank">بانک کارت‌به‌کارت</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                کد حساب *
              </label>
              <input
                type="text"
                value={faCode}
                onChange={(e) => setFaCode(e.target.value)}
                placeholder="۱۰۱۰۳"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                عنوان حساب *
              </label>
              <input
                type="text"
                value={faName}
                onChange={(e) => setFaName(e.target.value)}
                placeholder={
                  faType === 'cash'
                    ? 'صندوق نقدی شعبه ۲'
                    : faType === 'pos_bank'
                      ? 'بانک سامان — پوز صندوق ۲'
                      : 'بانک ملت — کارت فروش اینترنتی'
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {faType !== 'cash' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">نام بانک</label>
                <input
                  type="text"
                  value={faBankName}
                  onChange={(e) => setFaBankName(e.target.value)}
                  placeholder="مثلاً: بانک ملت"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  شماره حساب
                </label>
                <input
                  type="text"
                  value={faAccountNumber}
                  onChange={(e) => setFaAccountNumber(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              {faType === 'pos_bank' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شماره ترمینال پوز
                  </label>
                  <input
                    type="text"
                    value={faTerminalId}
                    onChange={(e) => setFaTerminalId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شماره کارت (۱۶ رقمی)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={faCardNumber}
                    onChange={(e) => setFaCardNumber(e.target.value)}
                    placeholder="6037-9918-..."
                    className="w-full px-3 py-2 text-sm text-left border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">توضیحات</label>
            <input
              type="text"
              value={faNotes}
              onChange={(e) => setFaNotes(e.target.value)}
              placeholder="محل استقرار صندوق یا توضیحات حساب..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={faIsActive}
                onChange={(e) => setFaIsActive(e.target.checked)}
                className="w-4 h-4 accent-teal-700 rounded"
              />
              <span>حساب فعال است</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={faIsDefault}
                onChange={(e) => setFaIsDefault(e.target.checked)}
                className="w-4 h-4 accent-teal-700 rounded"
              />
              <span>حساب پیش‌فرض این نوع باشد</span>
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setAccountModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              {editingAccount ? 'ذخیره تغییرات حساب' : 'ثبت حساب جدید'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
