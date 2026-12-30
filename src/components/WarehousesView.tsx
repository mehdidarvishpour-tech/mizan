import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  GitBranch,
  MapPin,
  Package,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Truck,
  Undo2,
  Warehouse as WarehouseIcon,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  Branch,
  Warehouse,
  WarehouseLocation,
  WarehouseLocationType,
  WarehouseTransfer,
  WarehouseTransferReason,
  WarehouseTransferStatus,
  WarehouseType,
} from '../types/store';
import { formatDecimal, formatJalaliDate, formatNumber, formatToman, todayISODate, toPersianDigits } from '../utils/format';
import {
  createDefaultControlLocations,
  getEffectiveLocationStocks,
  isNonSellableDestination,
  makeLocationKey,
  WAREHOUSE_LOCATION_TYPE_LABELS,
  WAREHOUSE_TRANSFER_REASON_LABELS,
  WAREHOUSE_TRANSFER_STATUS_LABELS,
  WAREHOUSE_TYPE_LABELS,
} from '../utils/warehouse';
import { Modal } from './Modal';
import { ExcelImportModal } from './ExcelImportModal';
import { JalaliDatePicker } from './JalaliDatePicker';

type MainTab = 'structure' | 'transfers' | 'stock_map';
type FilterMode = 'all' | 'active' | 'inactive';

interface WarehousesViewProps {
  externalOpenCreate?: boolean;
  onExternalCreateHandled?: () => void;
}

const SwitchRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ title, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
    <div>
      <div className="text-xs font-bold text-slate-900">{title}</div>
      <div className="text-[11px] text-slate-500 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
        checked ? 'bg-teal-700' : 'bg-slate-300'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
          checked ? '-translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const WarehousesView: React.FC<WarehousesViewProps> = ({
  externalOpenCreate = false,
  onExternalCreateHandled,
}) => {
  const {
    state,
    addBranch,
    updateBranch,
    deleteBranch,
    addWarehouse,
    updateWarehouse,
    deleteWarehouse,
    addWarehouseLocation,
    updateWarehouseLocation,
    deleteWarehouseLocation,
    createWarehouseTransfer,
    completeWarehouseTransfer,
    cancelWarehouseTransfer,
    deleteWarehouseTransfer,
    notify,
  } = useStore();

  const branches = useMemo(() => state.branches ?? [], [state.branches]);
  const transfers = useMemo(() => state.warehouseTransfers ?? [], [state.warehouseTransfers]);

  const [activeTab, setActiveTab] = useState<MainTab>('structure');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Warehouse modal state
  const [whModalOpen, setWhModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [deleteWhTarget, setDeleteWhTarget] = useState<Warehouse | null>(null);
  const [whFormError, setWhFormError] = useState('');

  // Warehouse form fields
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<WarehouseType>('branch');
  const [branchId, setBranchId] = useState('');
  const [manager, setManager] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [notes, setNotes] = useState('');
  const [seedStandardLocations, setSeedStandardLocations] = useState(true);

  // Branch modal state
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [deleteBranchTarget, setDeleteBranchTarget] = useState<Branch | null>(null);
  const [branchFormError, setBranchFormError] = useState('');
  const [brCode, setBrCode] = useState('');
  const [brName, setBrName] = useState('');
  const [brManager, setBrManager] = useState('');
  const [brPhone, setBrPhone] = useState('');
  const [brAddress, setBrAddress] = useState('');
  const [brIsActive, setBrIsActive] = useState(true);
  const [brIsMain, setBrIsMain] = useState(false);
  const [brNotes, setBrNotes] = useState('');

  // Locations manager modal state
  const [locManagerWhId, setLocManagerWhId] = useState<string | null>(null);
  const locManagerWh = useMemo(
    () => state.warehouses.find((w) => w.id === locManagerWhId) ?? null,
    [state.warehouses, locManagerWhId]
  );
  const [editingLoc, setEditingLoc] = useState<WarehouseLocation | null>(null);
  const [locCode, setLocCode] = useState('');
  const [locName, setLocName] = useState('');
  const [locType, setLocType] = useState<WarehouseLocationType>('waste');
  const [locNotes, setLocNotes] = useState('');
  const [locFormError, setLocFormError] = useState('');

  // Transfer modal & filters
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferSearch, setTransferSearch] = useState('');
  const [transferStatusFilter, setTransferStatusFilter] = useState<'all' | WarehouseTransferStatus>('all');
  const [previewTransfer, setPreviewTransfer] = useState<WarehouseTransfer | null>(null);
  const [cancelTransferTarget, setCancelTransferTarget] = useState<WarehouseTransfer | null>(null);
  const [deleteTransferTarget, setDeleteTransferTarget] = useState<WarehouseTransfer | null>(null);

  const [trfDate, setTrfDate] = useState(todayISODate());
  const [trfFromWhId, setTrfFromWhId] = useState('');
  const [trfFromLocId, setTrfFromLocId] = useState('');
  const [trfToWhId, setTrfToWhId] = useState('');
  const [trfToLocId, setTrfToLocId] = useState('');
  const [trfReason, setTrfReason] = useState<WarehouseTransferReason>('restock');
  const [trfStatus, setTrfStatus] = useState<WarehouseTransferStatus>('completed');
  const [trfAffectsStock, setTrfAffectsStock] = useState(false);
  const [trfCreateJournal, setTrfCreateJournal] = useState(true);
  const [trfDriver, setTrfDriver] = useState('');
  const [trfNotes, setTrfNotes] = useState('');
  const [trfItems, setTrfItems] = useState<{ productId: string; quantity: number }[]>([]);
  const [trfError, setTrfError] = useState('');

  // Stock map filters
  const [stockSearch, setStockSearch] = useState('');
  const [stockLocFilter, setStockLocFilter] = useState<'all' | WarehouseLocationType | 'root'>('all');
  const [stockBranchFilter, setStockBranchFilter] = useState<string>('all');

  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);

  const openCreateWhModal = (preselectedBranchId?: string) => {
    setEditingWarehouse(null);
    setWhFormError('');
    setCode(`انبار ${toPersianDigits(state.warehouses.length + 1)}`);
    setName('');
    setType('branch');
    setBranchId(preselectedBranchId || (branches.find((b) => b.isMain) ?? branches[0])?.id || '');
    setManager('');
    setPhone('');
    setAddress('');
    setIsActive(true);
    setIsDefault(state.warehouses.length === 0);
    setNotes('');
    setSeedStandardLocations(false);
    setWhModalOpen(true);
  };

  const openEditWhModal = (wh: Warehouse) => {
    setEditingWarehouse(wh);
    setWhFormError('');
    setCode(wh.code);
    setName(wh.name);
    setType(wh.type);
    setBranchId(wh.branchId ?? (branches.find((b) => b.isMain) ?? branches[0])?.id ?? '');
    setManager(wh.manager ?? '');
    setPhone(wh.phone ?? '');
    setAddress(wh.address ?? '');
    setIsActive(wh.isActive);
    setIsDefault(Boolean(wh.isDefault));
    setNotes(wh.notes ?? '');
    setWhModalOpen(true);
  };

  useEffect(() => {
    if (externalOpenCreate) {
      openCreateWhModal();
      onExternalCreateHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenCreate]);

  const openCreateBranchModal = () => {
    setEditingBranch(null);
    setBranchFormError('');
    setBrCode(`ش-${toPersianDigits(String(branches.length + 1).padStart(2, '0'))}`);
    setBrName('');
    setBrManager('');
    setBrPhone('');
    setBrAddress('');
    setBrIsActive(true);
    setBrIsMain(branches.length === 0);
    setBrNotes('');
    setBranchModalOpen(true);
  };

  const openEditBranchModal = (br: Branch) => {
    setEditingBranch(br);
    setBranchFormError('');
    setBrCode(br.code);
    setBrName(br.name);
    setBrManager(br.manager ?? '');
    setBrPhone(br.phone ?? '');
    setBrAddress(br.address ?? '');
    setBrIsActive(br.isActive);
    setBrIsMain(Boolean(br.isMain));
    setBrNotes(br.notes ?? '');
    setBranchModalOpen(true);
  };

  const openTransferModal = () => {
    const defaultFrom = state.warehouses.find((w) => w.isDefault) ?? state.warehouses[0];
    const defaultTo = state.warehouses.find((w) => w.id !== defaultFrom?.id) ?? defaultFrom;
    setTrfDate(todayISODate());
    setTrfFromWhId(defaultFrom?.id ?? '');
    setTrfFromLocId(defaultFrom?.locations?.find((l) => l.type === 'storage')?.id ?? '');
    setTrfToWhId(defaultTo?.id ?? '');
    setTrfToLocId(defaultTo?.locations?.[0]?.id ?? '');
    setTrfReason('restock');
    setTrfStatus('completed');
    setTrfAffectsStock(false);
    setTrfCreateJournal(true);
    setTrfDriver('');
    setTrfNotes('');
    setTrfItems([{ productId: state.products[0]?.id ?? '', quantity: 1 }]);
    setTrfError('');
    setTransferModalOpen(true);
  };

  const fromWarehouse = useMemo(
    () => state.warehouses.find((w) => w.id === trfFromWhId),
    [state.warehouses, trfFromWhId]
  );
  const toWarehouse = useMemo(
    () => state.warehouses.find((w) => w.id === trfToWhId),
    [state.warehouses, trfToWhId]
  );
  const toLocation = useMemo(
    () => toWarehouse?.locations?.find((l) => l.id === trfToLocId),
    [toWarehouse, trfToLocId]
  );

  // Sync affect-sellable-stock default whenever destination changes
  useEffect(() => {
    if (!transferModalOpen) return;
    const isLoss = isNonSellableDestination(toWarehouse, toLocation);
    setTrfAffectsStock(isLoss);
    if (toLocation?.type === 'waste' || toWarehouse?.type === 'waste') setTrfReason('waste');
    else if (toLocation?.type === 'theft_loss' || toWarehouse?.type === 'theft_loss') setTrfReason('theft_loss');
    else if (toLocation?.type === 'supplier_return' || toWarehouse?.type === 'supplier_return') setTrfReason('supplier_return');
    else if (toLocation?.type === 'in_transit' || toWarehouse?.type === 'in_transit') {
      setTrfReason('transit');
      setTrfStatus('in_transit');
    } else if (toLocation?.type === 'quarantine' || toWarehouse?.type === 'quarantine') setTrfReason('quarantine');
    else if (toLocation?.type === 'customer_return' || toWarehouse?.type === 'customer_return') setTrfReason('customer_return');
    else if (toLocation?.type === 'sample' || toWarehouse?.type === 'sample') setTrfReason('sample');
  }, [transferModalOpen, toWarehouse, toLocation]);

  // All effective location stock rows
  const allStockEntries = useMemo(() => {
    const rows: {
      rowId: string;
      productId: string;
      sku: string;
      productName: string;
      unit: string;
      purchasePrice: number;
      branchId?: string;
      branchName: string;
      warehouseId: string;
      warehouseCode: string;
      warehouseName: string;
      warehouseType: WarehouseType;
      locationId: string | null;
      locationName: string;
      locationType: WarehouseLocationType | 'root';
      quantity: number;
      value: number;
    }[] = [];

    for (const p of state.products) {
      const locs = getEffectiveLocationStocks(p, state.warehouses);
      for (const ls of locs) {
        const br = ls.branchId ? branchMap.get(ls.branchId) : undefined;
        rows.push({
          rowId: `${p.id}::${ls.key}`,
          productId: p.id,
          sku: p.sku,
          productName: p.name,
          unit: p.unit,
          purchasePrice: p.purchasePrice,
          branchId: ls.branchId,
          branchName: br?.name ?? 'شعبه مرکزی',
          warehouseId: ls.warehouseId,
          warehouseCode: ls.warehouseCode,
          warehouseName: ls.warehouseName,
          warehouseType: ls.warehouseType,
          locationId: ls.locationId,
          locationName: ls.locationName,
          locationType: ls.locationType,
          quantity: ls.quantity,
          value: ls.quantity * p.purchasePrice,
        });
      }
    }
    return rows;
  }, [state.products, state.warehouses, branchMap]);

  // Per-warehouse stats
  const warehouseStatsMap = useMemo(() => {
    const map = new Map<string, { productIds: Set<string>; totalUnits: number; stockValue: number }>();
    for (const row of allStockEntries) {
      const cur = map.get(row.warehouseId) ?? {
        productIds: new Set<string>(),
        totalUnits: 0,
        stockValue: 0,
      };
      cur.productIds.add(row.productId);
      cur.totalUnits += row.quantity;
      cur.stockValue += row.value;
      map.set(row.warehouseId, cur);
    }
    return map;
  }, [allStockEntries]);

  const summary = useMemo(() => {
    const totalBranches = branches.length;
    const totalWarehouses = state.warehouses.length;
    const totalLocations = state.warehouses.reduce((s, w) => s + (w.locations?.length ?? 0), 0);
    const inTransitTransfers = transfers.filter((t) => t.status === 'in_transit').length;
    const totalStockValue = allStockEntries.reduce((s, r) => s + r.value, 0);
    return { totalBranches, totalWarehouses, totalLocations, inTransitTransfers, totalStockValue };
  }, [branches, state.warehouses, transfers, allStockEntries]);

  const filteredWarehouses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.warehouses.filter((w) => {
      if (filterMode === 'active' && !w.isActive) return false;
      if (filterMode === 'inactive' && w.isActive) return false;
      if (selectedBranchFilter !== 'all' && (w.branchId ?? 'br-main') !== selectedBranchFilter) {
        return false;
      }
      if (!q) return true;
      const brName = (w.branchId && branchMap.get(w.branchId)?.name) || '';
      const locHit = (w.locations ?? []).some(
        (l) => l.name.toLowerCase().includes(q) || l.code.toLowerCase().includes(q)
      );
      return (
        w.code.toLowerCase().includes(q) ||
        w.name.toLowerCase().includes(q) ||
        brName.toLowerCase().includes(q) ||
        (w.manager ?? '').toLowerCase().includes(q) ||
        (w.address ?? '').toLowerCase().includes(q) ||
        locHit
      );
    });
  }, [state.warehouses, filterMode, selectedBranchFilter, search, branchMap]);

  const groupedByBranch = useMemo(() => {
    const result: { branch: Branch; warehouses: Warehouse[] }[] = [];
    for (const br of branches) {
      if (selectedBranchFilter !== 'all' && br.id !== selectedBranchFilter) continue;
      const childWhs = filteredWarehouses.filter((w) => (w.branchId ?? branches[0]?.id) === br.id);
      if (search.trim() && childWhs.length === 0 && !br.name.toLowerCase().includes(search.trim().toLowerCase())) {
        continue;
      }
      result.push({ branch: br, warehouses: childWhs });
    }
    return result;
  }, [branches, filteredWarehouses, selectedBranchFilter, search]);

  const filteredTransfers = useMemo(() => {
    const q = transferSearch.trim().toLowerCase();
    return transfers.filter((t) => {
      if (transferStatusFilter !== 'all' && t.status !== transferStatusFilter) return false;
      if (!q) return true;
      return (
        t.transferNumber.toLowerCase().includes(q) ||
        t.fromWarehouseName.toLowerCase().includes(q) ||
        t.toWarehouseName.toLowerCase().includes(q) ||
        (t.fromLocationName ?? '').toLowerCase().includes(q) ||
        (t.toLocationName ?? '').toLowerCase().includes(q) ||
        WAREHOUSE_TRANSFER_REASON_LABELS[t.reason].toLowerCase().includes(q) ||
        t.items.some((i) => i.productName.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q))
      );
    });
  }, [transfers, transferSearch, transferStatusFilter]);

  const filteredStockRows = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return allStockEntries.filter((r) => {
      if (stockLocFilter !== 'all' && r.locationType !== stockLocFilter) return false;
      if (stockBranchFilter !== 'all' && (r.branchId ?? branches[0]?.id) !== stockBranchFilter) {
        return false;
      }
      if (!q) return true;
      return (
        r.productName.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.warehouseName.toLowerCase().includes(q) ||
        r.locationName.toLowerCase().includes(q) ||
        r.branchName.toLowerCase().includes(q)
      );
    });
  }, [allStockEntries, stockSearch, stockLocFilter, stockBranchFilter, branches]);

  const whDraftPayload = useMemo(
    () => ({
      editingWarehouseId: editingWarehouse?.id ?? null,
      code,
      name,
      type,
      branchId,
      manager,
      phone,
      address,
      isActive,
      isDefault,
      notes,
      seedStandardLocations,
    }),
    [editingWarehouse, code, name, type, branchId, manager, phone, address, isActive, isDefault, notes, seedStandardLocations]
  );

  const { clearSavedDraft: clearWhSavedDraft } = useFormCrashDraft<typeof whDraftPayload>({
    formId: 'warehouse_form',
    view: 'warehouses',
    label: 'فرم تعریف/ویرایش انبار',
    summary: name.trim() || code.trim() || undefined,
    isDirty: whModalOpen && (name.trim().length > 0 || code.trim().length > 0 || address.trim().length > 0 || notes.trim().length > 0 || Boolean(editingWarehouse)),
    data: whDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      const existing = d.editingWarehouseId ? state.warehouses.find((w) => w.id === d.editingWarehouseId) ?? null : null;
      setEditingWarehouse(existing);
      setCode(d.code || '');
      setName(d.name || '');
      setType(d.type ?? 'branch');
      setBranchId(d.branchId || '');
      setManager(d.manager || '');
      setPhone(d.phone || '');
      setAddress(d.address || '');
      setIsActive(d.isActive ?? true);
      setIsDefault(Boolean(d.isDefault));
      setNotes(d.notes || '');
      setSeedStandardLocations(d.seedStandardLocations ?? true);
      setWhFormError('');
      setWhModalOpen(true);
    },
  });

  const branchDraftPayload = useMemo(
    () => ({
      editingBranchId: editingBranch?.id ?? null,
      brCode,
      brName,
      brManager,
      brPhone,
      brAddress,
      brIsActive,
      brIsMain,
      brNotes,
    }),
    [editingBranch, brCode, brName, brManager, brPhone, brAddress, brIsActive, brIsMain, brNotes]
  );

  const { clearSavedDraft: clearBranchSavedDraft } = useFormCrashDraft<typeof branchDraftPayload>({
    formId: 'branch_form',
    view: 'warehouses',
    label: 'فرم تعریف/ویرایش شعبه',
    summary: brName.trim() || brCode.trim() || undefined,
    isDirty: branchModalOpen && (brName.trim().length > 0 || brCode.trim().length > 0 || brAddress.trim().length > 0 || brNotes.trim().length > 0 || Boolean(editingBranch)),
    data: branchDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      const existing = d.editingBranchId ? branches.find((b) => b.id === d.editingBranchId) ?? null : null;
      setEditingBranch(existing);
      setBrCode(d.brCode || '');
      setBrName(d.brName || '');
      setBrManager(d.brManager || '');
      setBrPhone(d.brPhone || '');
      setBrAddress(d.brAddress || '');
      setBrIsActive(d.brIsActive ?? true);
      setBrIsMain(Boolean(d.brIsMain));
      setBrNotes(d.brNotes || '');
      setBranchFormError('');
      setBranchModalOpen(true);
    },
  });

  const locDraftPayload = useMemo(
    () => ({
      locManagerWhId,
      editingLocId: editingLoc?.id ?? null,
      locCode,
      locName,
      locType,
      locNotes,
    }),
    [locManagerWhId, editingLoc, locCode, locName, locType, locNotes]
  );

  const { clearSavedDraft: clearLocSavedDraft } = useFormCrashDraft<typeof locDraftPayload>({
    formId: 'warehouse_location_form',
    view: 'warehouses',
    label: 'فرم لوکیشن انبار',
    summary: locName.trim() || locCode.trim() || undefined,
    isDirty: Boolean(locManagerWhId) && (locName.trim().length > 0 || locCode.trim().length > 0 || locNotes.trim().length > 0),
    data: locDraftPayload,
    onRestore: (d) => {
      if (!d || !d.locManagerWhId) return;
      setLocManagerWhId(d.locManagerWhId);
      const wh = state.warehouses.find((w) => w.id === d.locManagerWhId);
      const existing = d.editingLocId ? wh?.locations?.find((l) => l.id === d.editingLocId) ?? null : null;
      setEditingLoc(existing);
      setLocCode(d.locCode || '');
      setLocName(d.locName || '');
      setLocType(d.locType ?? 'waste');
      setLocNotes(d.locNotes || '');
      setLocFormError('');
    },
  });

  const trfDraftPayload = useMemo(
    () => ({
      trfDate,
      trfFromWhId,
      trfFromLocId,
      trfToWhId,
      trfToLocId,
      trfReason,
      trfStatus,
      trfItems,
      trfAffectsStock,
      trfCreateJournal,
      trfDriver,
      trfNotes,
    }),
    [trfDate, trfFromWhId, trfFromLocId, trfToWhId, trfToLocId, trfReason, trfStatus, trfItems, trfAffectsStock, trfCreateJournal, trfDriver, trfNotes]
  );

  const { clearSavedDraft: clearTrfSavedDraft } = useFormCrashDraft<typeof trfDraftPayload>({
    formId: 'warehouse_transfer_form',
    view: 'warehouses',
    label: 'فرم حواله انتقال بین انبارها',
    summary: trfItems.length > 0 ? `${toPersianDigits(trfItems.length)} قلم کالا` : trfNotes.trim().slice(0, 30) || undefined,
    isDirty: transferModalOpen && (trfItems.length > 0 || trfDriver.trim().length > 0 || trfNotes.trim().length > 0),
    data: trfDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setTrfDate(d.trfDate || todayISODate());
      setTrfFromWhId(d.trfFromWhId || '');
      setTrfFromLocId(d.trfFromLocId || '');
      setTrfToWhId(d.trfToWhId || '');
      setTrfToLocId(d.trfToLocId || '');
      setTrfReason(d.trfReason ?? 'restock');
      setTrfStatus(d.trfStatus ?? 'completed');
      setTrfItems(Array.isArray(d.trfItems) ? d.trfItems : []);
      setTrfAffectsStock(Boolean(d.trfAffectsStock));
      setTrfCreateJournal(d.trfCreateJournal ?? true);
      setTrfDriver(d.trfDriver || '');
      setTrfNotes(d.trfNotes || '');
      setTrfError('');
      setTransferModalOpen(true);
    },
  });

  const handleWhSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setWhFormError('');
    const payload = {
      code: code.trim(),
      name: name.trim(),
      type,
      branchId: branchId || branches[0]?.id,
      manager: manager.trim() || undefined,
      phone: phone.trim() || undefined,
      address: address.trim() || undefined,
      isActive,
      isDefault: editingWarehouse?.isDefault ? true : isDefault,
      notes: notes.trim() || undefined,
      ...(editingWarehouse
        ? {}
        : {
            locations: seedStandardLocations
              ? createDefaultControlLocations(`wh-${Date.now()}`)
              : [],
          }),
    };
    const result = editingWarehouse
      ? updateWarehouse(editingWarehouse.id, payload)
      : addWarehouse(payload);
    if (!result.ok) {
      setWhFormError(result.error ?? 'خطا در ثبت اطلاعات انبار.');
      return;
    }
    clearWhSavedDraft();
    setWhModalOpen(false);
  };

  const handleBranchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setBranchFormError('');
    const payload = {
      code: brCode.trim(),
      name: brName.trim(),
      manager: brManager.trim() || undefined,
      phone: brPhone.trim() || undefined,
      address: brAddress.trim() || undefined,
      isActive: brIsActive,
      isMain: editingBranch?.isMain ? true : brIsMain,
      notes: brNotes.trim() || undefined,
    };
    const result = editingBranch
      ? updateBranch(editingBranch.id, payload)
      : addBranch(payload);
    if (!result.ok) {
      setBranchFormError(result.error ?? 'خطا در ثبت اطلاعات شعبه.');
      return;
    }
    clearBranchSavedDraft();
    setBranchModalOpen(false);
  };

  const handleLocSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!locManagerWh) return;
    setLocFormError('');
    if (editingLoc) {
      const res = updateWarehouseLocation(locManagerWh.id, editingLoc.id, {
        code: locCode.trim(),
        name: locName.trim(),
        type: locType,
        notes: locNotes.trim() || undefined,
      });
      if (!res.ok) {
        setLocFormError(res.error ?? 'خطا در ویرایش لوکیشن.');
        return;
      }
      setEditingLoc(null);
    } else {
      const res = addWarehouseLocation(locManagerWh.id, {
        code: locCode.trim(),
        name: locName.trim(),
        type: locType,
        isActive: true,
        notes: locNotes.trim() || undefined,
      });
      if (!res.ok) {
        setLocFormError(res.error ?? 'خطا در افزودن لوکیشن.');
        return;
      }
    }
    clearLocSavedDraft();
    setLocCode('');
    setLocName('');
    setLocNotes('');
  };

  const handleAddStandardLocations = (wh: Warehouse) => {
    const existingTypes = new Set((wh.locations ?? []).map((l) => l.type));
    const defaults = createDefaultControlLocations(wh.id);
    let added = 0;
    for (const def of defaults) {
      if (!existingTypes.has(def.type)) {
        const res = addWarehouseLocation(wh.id, {
          code: def.code,
          name: def.name,
          type: def.type,
          isActive: true,
          notes: def.notes,
        });
        if (res.ok) added += 1;
      }
    }
    if (added === 0) {
      notify('تمامی لوکیشن‌های استاندارد کنترلی قبلاً در این انبار تعریف شده‌اند.', 'info');
    }
  };

  const handleTransferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTrfError('');
    const res = createWarehouseTransfer({
      date: trfDate,
      fromWarehouseId: trfFromWhId,
      fromLocationId: trfFromLocId || undefined,
      toWarehouseId: trfToWhId,
      toLocationId: trfToLocId || undefined,
      reason: trfReason,
      status: trfStatus,
      items: trfItems,
      affectsSellableStock: trfAffectsStock,
      createJournalEntry: trfCreateJournal,
      driverOrCourier: trfDriver,
      notes: trfNotes,
    });
    if (!res.ok) {
      setTrfError(res.error ?? 'خطا در ثبت حواله انتقال.');
      return;
    }
    clearTrfSavedDraft();
    setTransferModalOpen(false);
    setActiveTab('transfers');
  };

  const getAvailableAtSource = (productId: string): number => {
    const p = state.products.find((pr) => pr.id === productId);
    if (!p) return 0;
    const fromKey = makeLocationKey(trfFromWhId, trfFromLocId || undefined);
    if (p.locationStock && Object.keys(p.locationStock).length > 0) {
      return p.locationStock[fromKey] ?? 0;
    }
    return p.stock;
  };

  const destIsLoss = isNonSellableDestination(toWarehouse, toLocation);

  const getLocationTypeColor = (t: WarehouseLocationType | 'root' | WarehouseType) => {
    switch (t) {
      case 'waste':
      case 'theft_loss':
        return 'text-red-700 bg-red-50 border-red-200';
      case 'in_transit':
        return 'text-sky-700 bg-sky-50 border-sky-200';
      case 'supplier_return':
      case 'quarantine':
      case 'customer_return':
        return 'text-amber-800 bg-amber-50 border-amber-200';
      case 'sample':
        return 'text-indigo-700 bg-indigo-50 border-indigo-200';
      default:
        return 'text-teal-800 bg-teal-50 border-teal-200';
    }
  };

  return (
    <div className="space-y-6">
      {/* 4-Column Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">شعبه‌ها / انبارها</div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(summary.totalBranches)}
            <span className="text-xs font-normal text-slate-500 mx-1.5">شعبه ·</span>
            {formatNumber(summary.totalWarehouses)}
            <span className="text-xs font-normal text-slate-500 mr-1.5">انبار</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">لوکیشن‌های تخصصی تعریف‌شده</div>
          <div className="text-xl sm:text-2xl font-bold text-teal-800 mt-1.5 tabular-nums">
            {formatNumber(summary.totalLocations)}
            <span className="text-xs font-normal text-slate-500 mr-1.5">لوکیشن کنترلی</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">حواله‌های بین راهی (در مسیر)</div>
          <div className="text-xl sm:text-2xl font-bold text-sky-700 mt-1.5 tabular-nums">
            {formatNumber(summary.inTransitTransfers)}
            <span className="text-xs font-normal text-slate-500 mr-1.5">حواله باز</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">ارزش کل موجودی (بهای خرید)</div>
          <div className="text-lg sm:text-xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {formatToman(summary.totalStockValue)}
          </div>
        </div>
      </div>

      {/* Main Navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center justify-between gap-2 no-print">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'structure', label: 'شعبه‌ها، انبارها و لوکیشن‌ها', icon: GitBranch },
              { id: 'transfers', label: 'انتقال بین انبار و لوکیشن', icon: ArrowLeftRight },
              { id: 'stock_map', label: 'موجودی به تفکیک انبار و لوکیشن', icon: Package },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openTransferModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>ثبت حواله انتقال</span>
          </button>
        </div>
      </div>

      {/* ============ TAB 1: BRANCHES, WAREHOUSES & LOCATIONS ============ */}
      {activeTab === 'structure' && (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="جستجو شعبه، انبار یا لوکیشن..."
                  className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              <select
                value={selectedBranchFilter}
                onChange={(e) => setSelectedBranchFilter(e.target.value)}
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-700"
              >
                <option value="all">همه شعبه‌ها ({toPersianDigits(branches.length)})</option>
                {branches.map((br) => (
                  <option key={br.id} value={br.id}>
                    {br.name} ({br.code})
                  </option>
                ))}
              </select>

              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'همه' },
                    { id: 'active', label: 'فعال' },
                    { id: 'inactive', label: 'غیرفعال' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilterMode(item.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      filterMode === item.id
                        ? 'bg-white text-teal-800 font-semibold shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>ایمپورت اکسل</span>
              </button>
              <button
                type="button"
                onClick={openCreateBranchModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <Building2 className="w-4 h-4 text-teal-700" />
                <span>تعریف شعبه جدید</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateWhModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>تعریف انبار جدید</span>
              </button>
            </div>
          </div>

          {/* Branch -> Warehouses -> Locations Tree */}
          <div className="space-y-4">
            {groupedByBranch.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl py-12 text-center text-slate-400">
                <Building2 className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                <p className="text-sm">شعبه یا انباری مطابق فیلتر فعلی یافت نشد.</p>
              </div>
            ) : (
              groupedByBranch.map(({ branch, warehouses: childWhs }) => (
                <div
                  key={branch.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  {/* Branch Header */}
                  <div className="px-4 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-teal-700/10 text-teal-800 flex items-center justify-center shrink-0">
                        <Building2 className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900">{branch.name}</h3>
                          <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                            ({branch.code})
                          </span>
                          {branch.isMain && (
                            <span className="text-[11px] font-semibold text-teal-700">
                              · شعبه مرکزی
                            </span>
                          )}
                          <span
                            className={`text-[11px] font-semibold ${
                              branch.isActive ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            · {branch.isActive ? 'فعال' : 'غیرفعال'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 truncate">
                          {branch.manager ? `مدیر: ${branch.manager}` : 'بدون مدیر ثبت‌شده'}
                          {branch.phone && ` · ${branch.phone}`}
                          {branch.address && ` · ${branch.address}`}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openCreateWhModal(branch.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>افزودن انبار به این شعبه</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditBranchModal(branch)}
                        className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-white rounded-md transition-colors"
                        title="ویرایش شعبه"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteBranchTarget(branch)}
                        className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                        title="حذف شعبه"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Child Warehouses */}
                  {childWhs.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      هنوز انباری زیرمجموعه این شعبه تعریف نشده است.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {childWhs.map((wh) => {
                        const stats = warehouseStatsMap.get(wh.id);
                        const locs = wh.locations ?? [];
                        return (
                          <div key={wh.id} className="p-4 hover:bg-slate-50/60 transition-colors">
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                              <div className="flex items-start gap-3 min-w-0">
                                <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                                  <WarehouseIcon className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-bold text-slate-900">
                                      {wh.name}
                                    </span>
                                    <span className="text-xs font-medium text-slate-500 tabular-nums">
                                      {wh.code}
                                    </span>
                                    <span
                                      className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${getLocationTypeColor(wh.type)}`}
                                    >
                                      {WAREHOUSE_TYPE_LABELS[wh.type]}
                                    </span>
                                    {wh.isDefault && (
                                      <span className="text-[11px] font-semibold text-teal-700">
                                        پیش‌فرض
                                      </span>
                                    )}
                                    {!wh.isActive && (
                                      <span className="text-[11px] font-semibold text-slate-400">
                                        غیرفعال
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                                    <span>مسئول: {wh.manager || '—'}</span>
                                    <span>{wh.phone || wh.address || '—'}</span>
                                    <span className="text-slate-700 font-medium">
                                      {formatNumber(stats?.productIds.size ?? 0)} کالا (
                                      {formatDecimal(stats?.totalUnits ?? 0)} واحد)
                                    </span>
                                    <span className="text-teal-800 font-semibold">
                                      {formatToman(stats?.stockValue ?? 0)}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLocManagerWhId(wh.id);
                                    setEditingLoc(null);
                                    setLocCode('');
                                    setLocName('');
                                    setLocType('waste');
                                    setLocNotes('');
                                    setLocFormError('');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap"
                                >
                                  <MapPin className="w-3.5 h-3.5" />
                                  <span>
                                    مدیریت لوکیشن‌ها ({toPersianDigits(locs.length)})
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditWhModal(wh)}
                                  className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                                  title="ویرایش انبار"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteWhTarget(wh)}
                                  className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                                  title="حذف انبار"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>

                            {/* Child control locations strip */}
                            {locs.length > 0 && (
                              <div className="mt-3 mr-11 flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-medium text-slate-400">
                                  لوکیشن‌ها:
                                </span>
                                {locs.map((loc) => (
                                  <span
                                    key={loc.id}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${getLocationTypeColor(loc.type)}`}
                                    title={loc.notes || WAREHOUSE_LOCATION_TYPE_LABELS[loc.type]}
                                  >
                                    <MapPin className="w-3 h-3 opacity-70" />
                                    <span>{loc.name}</span>
                                    <span className="opacity-60">({loc.code})</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ============ TAB 2: INTER-WAREHOUSE TRANSFERS ============ */}
      {activeTab === 'transfers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={transferSearch}
                  onChange={(e) => setTransferSearch(e.target.value)}
                  placeholder="جستجو با شماره حواله، انبار، لوکیشن یا نام کالا..."
                  className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>
              <select
                value={transferStatusFilter}
                onChange={(e) =>
                  setTransferStatusFilter(e.target.value as 'all' | WarehouseTransferStatus)
                }
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-700"
              >
                <option value="all">همه وضعیت‌ها</option>
                <option value="completed">تکمیل و تحویل‌شده</option>
                <option value="in_transit">در راه (بین راهی)</option>
                <option value="cancelled">لغوشده</option>
              </select>
            </div>
            <button
              type="button"
              onClick={openTransferModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>ثبت انتقال جدید</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">شماره حواله</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاریخ</th>
                  <th className="py-3 px-4 whitespace-nowrap">مبدأ</th>
                  <th className="py-3 px-4 whitespace-nowrap">مقصد</th>
                  <th className="py-3 px-4 whitespace-nowrap">دلیل / نوع</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">تعداد اقلام</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">ارزش کل</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">وضعیت</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      <Truck className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                      <p className="text-xs sm:text-sm">
                        هنوز حواله انتقالی ثبت نشده است. با دکمه «ثبت انتقال جدید» می‌توانید بین انبارها و لوکیشن‌های ضایعات، بین راهی، دزدی یا برگشت به تأمین‌کننده کالا منتقل کنید.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredTransfers.map((trf) => (
                    <tr key={trf.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 font-bold text-teal-800 tabular-nums whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setPreviewTransfer(trf)}
                          className="hover:underline"
                        >
                          {trf.transferNumber}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                        {formatJalaliDate(trf.date)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{trf.fromWarehouseName}</div>
                        {trf.fromLocationName && (
                          <div className="text-[11px] text-slate-500">{trf.fromLocationName}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{trf.toWarehouseName}</div>
                        {trf.toLocationName && (
                          <div className="text-[11px] text-slate-500">{trf.toLocationName}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-700">
                        {WAREHOUSE_TRANSFER_REASON_LABELS[trf.reason]}
                        {trf.journalVoucherNumber && (
                          <div className="text-[11px] text-indigo-700 tabular-nums">
                            سند: {trf.journalVoucherNumber}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center tabular-nums">
                        {toPersianDigits(trf.items.length)} ردیف
                      </td>
                      <td className="py-3 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatToman(trf.totalValue)}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {trf.status === 'completed' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium bg-emerald-50 text-emerald-700 border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{WAREHOUSE_TRANSFER_STATUS_LABELS[trf.status]}</span>
                          </span>
                        ) : trf.status === 'in_transit' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium bg-sky-50 text-sky-700 border-sky-200">
                            <Truck className="w-3 h-3" />
                            <span>{WAREHOUSE_TRANSFER_STATUS_LABELS[trf.status]}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium bg-slate-100 text-slate-500 border-slate-200">
                            <XCircle className="w-3 h-3" />
                            <span>{WAREHOUSE_TRANSFER_STATUS_LABELS[trf.status]}</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {trf.status === 'in_transit' && (
                            <button
                              type="button"
                              onClick={() => completeWarehouseTransfer(trf.id)}
                              className="px-2 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md"
                              title="تأیید دریافت در مقصد"
                            >
                              دریافت شد
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewTransfer(trf)}
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md"
                            title="مشاهده و چاپ حواله"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          {trf.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => setCancelTransferTarget(trf)}
                              className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-md"
                              title="لغو حواله و بازگرداندن موجودی"
                            >
                              <Undo2 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTransferTarget(trf)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md"
                            title="حذف رکورد"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ============ TAB 3: STOCK BY BRANCH / WAREHOUSE / LOCATION ============ */}
      {activeTab === 'stock_map' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                placeholder="جستجو کالا، کد، شعبه، انبار یا لوکیشن..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <select
              value={stockBranchFilter}
              onChange={(e) => setStockBranchFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-700"
            >
              <option value="all">همه شعبه‌ها</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              value={stockLocFilter}
              onChange={(e) =>
                setStockLocFilter(e.target.value as 'all' | WarehouseLocationType | 'root')
              }
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-700"
            >
              <option value="all">همه انواع لوکیشن</option>
              <option value="storage">نگهداری و فروش (عادی)</option>
              <option value="waste">ضایعات</option>
              <option value="in_transit">بین راهی</option>
              <option value="supplier_return">برگشت به تأمین‌کننده</option>
              <option value="theft_loss">دزدی / مفقودی و کسری</option>
              <option value="quarantine">قرنطینه / معیوب</option>
              <option value="customer_return">مرجوعی مشتری</option>
              <option value="sample">نمونه و امانی</option>
              <option value="root">موجودی مستقیم انبار</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">کد کالا</th>
                  <th className="py-3 px-4">نام کالا</th>
                  <th className="py-3 px-4">شعبه</th>
                  <th className="py-3 px-4">انبار</th>
                  <th className="py-3 px-4">لوکیشن</th>
                  <th className="py-3 px-4">نوع لوکیشن</th>
                  <th className="py-3 px-4 text-center">تعداد</th>
                  <th className="py-3 px-4 text-left">ارزش (بهای خرید)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStockRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      موردی مطابق فیلتر انتخاب‌شده یافت نشد.
                    </td>
                  </tr>
                ) : (
                  filteredStockRows.map((row) => (
                    <tr key={row.rowId} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2.5 px-4 font-medium text-slate-600 tabular-nums whitespace-nowrap">
                        {row.sku}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        {row.productName}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {row.branchName}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {row.warehouseName} ({row.warehouseCode})
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 whitespace-nowrap">
                        {row.locationName}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${getLocationTypeColor(row.locationType)}`}
                        >
                          {row.locationType === 'root'
                            ? WAREHOUSE_TYPE_LABELS[row.warehouseType]
                            : WAREHOUSE_LOCATION_TYPE_LABELS[row.locationType]}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-center font-bold tabular-nums whitespace-nowrap">
                        {formatDecimal(row.quantity)} {row.unit}
                      </td>
                      <td className="py-2.5 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatToman(row.value)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ============ MODAL: CREATE / EDIT WAREHOUSE ============ */}
      <Modal
        open={whModalOpen}
        onClose={() => setWhModalOpen(false)}
        title={editingWarehouse ? `ویرایش انبار — ${editingWarehouse.name}` : 'تعریف انبار جدید'}
        subtitle="انبار را به یکی از شعبه‌ها متصل کنید و نوع کاربری آن (اصلی، ضایعات، بین راهی، دزدی و...) را تعیین نمایید."
        size="lg"
      >
        <form onSubmit={handleWhSubmit} className="space-y-4">
          {whFormError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {whFormError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">کد انبار *</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="مثلاً: انبار ۴ یا WH-04"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">نام انبار *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثلاً: انبار ضایعات شعبه غرب"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                شعبه مادر (زیرمجموعه)
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                {branches.map((br) => (
                  <option key={br.id} value={br.id}>
                    {br.name} ({br.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نوع کاربری انبار
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as WarehouseType)}
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                {(Object.keys(WAREHOUSE_TYPE_LABELS) as WarehouseType[]).map((k) => (
                  <option key={k} value={k}>
                    {WAREHOUSE_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نام مسئول / انباردار
              </label>
              <input
                type="text"
                value={manager}
                onChange={(e) => setManager(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">تلفن تماس</label>
              <input
                type="text"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">نشانی انبار</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SwitchRow
              title="وضعیت انبار: فعال"
              description="انبارهای غیرفعال در فرم‌های انتقال و تخصیص پیشنهاد نمی‌شوند."
              checked={isActive}
              onChange={setIsActive}
            />
            <SwitchRow
              title="انبار پیش‌فرض فروشگاه"
              description="هنگام تعریف کالای جدید به‌طور خودکار انتخاب می‌شود."
              checked={editingWarehouse?.isDefault ? true : isDefault}
              onChange={(v) => {
                if (editingWarehouse?.isDefault && !v) return;
                setIsDefault(v);
              }}
            />
          </div>

          {!editingWarehouse && (
            <SwitchRow
              title="ایجاد خودکار لوکیشن‌های کنترلی استاندارد"
              description="لوکیشن‌های نگهداری اصلی، ضایعات، بین راهی، برگشت به تأمین‌کننده، دزدی/کسری و قرنطینه ساخته می‌شوند."
              checked={seedStandardLocations}
              onChange={setSeedStandardLocations}
            />
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">توضیحات</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setWhModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              {editingWarehouse ? 'ذخیره تغییرات انبار' : 'ایجاد انبار'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ============ MODAL: CREATE / EDIT BRANCH ============ */}
      <Modal
        open={branchModalOpen}
        onClose={() => setBranchModalOpen(false)}
        title={editingBranch ? `ویرایش شعبه — ${editingBranch.name}` : 'تعریف شعبه جدید'}
        subtitle="هر شعبه می‌تواند چندین انبار (اصلی، فروشگاهی، ضایعات، بین راهی و...) را به عنوان زیرمجموعه خود داشته باشد."
        size="lg"
      >
        <form onSubmit={handleBranchSubmit} className="space-y-4">
          {branchFormError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {branchFormError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">کد شعبه *</label>
              <input
                type="text"
                value={brCode}
                onChange={(e) => setBrCode(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">نام شعبه *</label>
              <input
                type="text"
                value={brName}
                onChange={(e) => setBrName(e.target.value)}
                placeholder="مثلاً: شعبه غرب (سعادت‌آباد)"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">مدیر شعبه</label>
              <input
                type="text"
                value={brManager}
                onChange={(e) => setBrManager(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">تلفن</label>
              <input
                type="text"
                dir="ltr"
                value={brPhone}
                onChange={(e) => setBrPhone(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">نشانی شعبه</label>
            <input
              type="text"
              value={brAddress}
              onChange={(e) => setBrAddress(e.target.value)}
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SwitchRow
              title="وضعیت شعبه: فعال"
              description="شعبه‌های فعال در فیلترها و گزارش‌ها نمایش داده می‌شوند."
              checked={brIsActive}
              onChange={setBrIsActive}
            />
            <SwitchRow
              title="شعبه مرکزی"
              description="شعبه اصلی فروشگاه برای تخصیص پیش‌فرض انبارها."
              checked={editingBranch?.isMain ? true : brIsMain}
              onChange={(v) => {
                if (editingBranch?.isMain && !v) return;
                setBrIsMain(v);
              }}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">توضیحات</label>
            <textarea
              rows={2}
              value={brNotes}
              onChange={(e) => setBrNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setBranchModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              {editingBranch ? 'ذخیره تغییرات شعبه' : 'ایجاد شعبه'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ============ MODAL: MANAGE WAREHOUSE CONTROL LOCATIONS ============ */}
      <Modal
        open={Boolean(locManagerWh)}
        onClose={() => setLocManagerWhId(null)}
        title={locManagerWh ? `لوکیشن‌های تخصصی — ${locManagerWh.name}` : ''}
        subtitle="برای کنترل دقیق موجودی، لوکیشن‌های جداگانه ضایعات، بین راهی، برگشت به تأمین‌کننده، دزدی/کسری، قرنطینه و مرجوعی تعریف کنید."
        size="lg"
      >
        {locManagerWh && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <span className="text-xs text-slate-600">
                تعداد لوکیشن‌های فعلی: <strong>{toPersianDigits(locManagerWh.locations?.length ?? 0)}</strong>
              </span>
              <button
                type="button"
                onClick={() => handleAddStandardLocations(locManagerWh)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن لوکیشن‌های استاندارد کنترلی</span>
              </button>
            </div>

            <form
              onSubmit={handleLocSubmit}
              className="p-4 bg-white border border-slate-200 rounded-xl space-y-3"
            >
              <div className="text-xs font-bold text-slate-800">
                {editingLoc ? `ویرایش لوکیشن «${editingLoc.name}»` : 'افزودن لوکیشن جدید'}
              </div>
              {locFormError && (
                <div className="p-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {locFormError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={locCode}
                  onChange={(e) => setLocCode(e.target.value)}
                  placeholder="کد (مثلاً LOC-WASTE)"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  dir="ltr"
                />
                <input
                  type="text"
                  value={locName}
                  onChange={(e) => setLocName(e.target.value)}
                  placeholder="نام لوکیشن (مثلاً ضایعات طبقه ۱)"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <select
                  value={locType}
                  onChange={(e) => setLocType(e.target.value as WarehouseLocationType)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {(Object.keys(WAREHOUSE_LOCATION_TYPE_LABELS) as WarehouseLocationType[]).map(
                    (k) => (
                      <option key={k} value={k}>
                        {WAREHOUSE_LOCATION_TYPE_LABELS[k]}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={locNotes}
                  onChange={(e) => setLocNotes(e.target.value)}
                  placeholder="توضیحات اختیاری..."
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                {editingLoc && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLoc(null);
                      setLocCode('');
                      setLocName('');
                      setLocNotes('');
                    }}
                    className="px-3 py-2 text-xs text-slate-600 bg-slate-100 rounded-lg"
                  >
                    انصراف
                  </button>
                )}
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
                >
                  {editingLoc ? 'ذخیره ویرایش' : 'افزودن لوکیشن'}
                </button>
              </div>
            </form>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">کد</th>
                    <th className="py-2.5 px-3">نام لوکیشن</th>
                    <th className="py-2.5 px-3">نوع کنترلی</th>
                    <th className="py-2.5 px-3 text-center">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(locManagerWh.locations ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        هنوز لوکیشنی در این انبار ثبت نشده است.
                      </td>
                    </tr>
                  ) : (
                    (locManagerWh.locations ?? []).map((loc) => (
                      <tr key={loc.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono text-slate-600" dir="ltr">
                          {loc.code}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {loc.name}
                          {loc.notes && (
                            <div className="text-[11px] font-normal text-slate-500">
                              {loc.notes}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${getLocationTypeColor(loc.type)}`}
                          >
                            {WAREHOUSE_LOCATION_TYPE_LABELS[loc.type]}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingLoc(loc);
                              setLocCode(loc.code);
                              setLocName(loc.name);
                              setLocType(loc.type);
                              setLocNotes(loc.notes ?? '');
                            }}
                            className="p-1 text-slate-500 hover:text-teal-700"
                            title="ویرایش"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteWarehouseLocation(locManagerWh.id, loc.id)}
                            className="p-1 text-slate-400 hover:text-red-700 mr-1"
                            title="حذف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* ============ MODAL: CREATE TRANSFER ============ */}
      <Modal
        open={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        title="ثبت حواله انتقال بین انبار و لوکیشن"
        subtitle="کالا را میان شعبه‌ها، انبارها و لوکیشن‌های کنترلی (ضایعات، بین راهی، برگشت به تأمین‌کننده، دزدی/کسری) منتقل کنید."
        size="xl"
      >
        <form onSubmit={handleTransferSubmit} className="space-y-4">
          {trfError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {trfError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">تاریخ حواله</label>
              <JalaliDatePicker value={trfDate} onChange={setTrfDate} compact />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">دلیل انتقال</label>
              <select
                value={trfReason}
                onChange={(e) => setTrfReason(e.target.value as WarehouseTransferReason)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                {(Object.keys(WAREHOUSE_TRANSFER_REASON_LABELS) as WarehouseTransferReason[]).map(
                  (k) => (
                    <option key={k} value={k}>
                      {WAREHOUSE_TRANSFER_REASON_LABELS[k]}
                    </option>
                  )
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">وضعیت حواله</label>
              <select
                value={trfStatus}
                onChange={(e) => setTrfStatus(e.target.value as WarehouseTransferStatus)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="completed">تکمیل و تحویل‌شده</option>
                <option value="in_transit">در راه (بین راهی — نیازمند تأیید دریافت)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800">انبار و لوکیشن مبدأ</div>
              <select
                value={trfFromWhId}
                onChange={(e) => {
                  const id = e.target.value;
                  setTrfFromWhId(id);
                  const wh = state.warehouses.find((w) => w.id === id);
                  setTrfFromLocId(wh?.locations?.find((l) => l.type === 'storage')?.id ?? '');
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                {state.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({branchMap.get(w.branchId ?? '')?.name ?? 'شعبه مرکزی'})
                  </option>
                ))}
              </select>
              {(fromWarehouse?.locations?.length ?? 0) > 0 && (
                <select
                  value={trfFromLocId}
                  onChange={(e) => setTrfFromLocId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">موجودی مستقیم انبار</option>
                  {(fromWarehouse?.locations ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({WAREHOUSE_LOCATION_TYPE_LABELS[l.type]})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800">انبار و لوکیشن مقصد</div>
              <select
                value={trfToWhId}
                onChange={(e) => {
                  const id = e.target.value;
                  setTrfToWhId(id);
                  const wh = state.warehouses.find((w) => w.id === id);
                  setTrfToLocId(wh?.locations?.[0]?.id ?? '');
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                {state.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({branchMap.get(w.branchId ?? '')?.name ?? 'شعبه مرکزی'})
                  </option>
                ))}
              </select>
              {(toWarehouse?.locations?.length ?? 0) > 0 && (
                <select
                  value={trfToLocId}
                  onChange={(e) => setTrfToLocId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">موجودی مستقیم انبار</option>
                  {(toWarehouse?.locations ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({WAREHOUSE_LOCATION_TYPE_LABELS[l.type]})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {destIsLoss && (
            <div className="space-y-2.5 p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>مقصد انتخاب‌شده یک لوکیشن خروجی / زیان (ضایعات، دزدی یا برگشت به تأمین‌کننده) است.</span>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trfAffectsStock}
                  onChange={(e) => setTrfAffectsStock(e.target.checked)}
                  className="accent-teal-700"
                />
                <span>کسر از موجودی قابل فروش فروشگاه (موجودی اصلی کالا)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trfCreateJournal}
                  onChange={(e) => setTrfCreateJournal(e.target.checked)}
                  className="accent-teal-700"
                />
                <span>صدور خودکار سند حسابداری متوازن (بدهکار هزینه/برگشت در برابر بستانکار موجودی کالا)</span>
              </label>
            </div>
          )}

          {/* Items table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">اقلام انتقال</span>
              <button
                type="button"
                onClick={() =>
                  setTrfItems((prev) => [
                    ...prev,
                    { productId: state.products[0]?.id ?? '', quantity: 1 },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن ردیف کالا</span>
              </button>
            </div>

            <div className="space-y-2">
              {trfItems.map((line, idx) => {
                const avail = getAvailableAtSource(line.productId);
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center bg-slate-50 border border-slate-200 rounded-lg p-2"
                  >
                    <div className="col-span-7">
                      <select
                        value={line.productId}
                        onChange={(e) =>
                          setTrfItems((prev) =>
                            prev.map((it, i) =>
                              i === idx ? { ...it, productId: e.target.value } : it
                            )
                          )
                        }
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        {state.products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.sku})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2 text-[11px] text-slate-500 text-center tabular-nums">
                      موجودی مبدأ: {toPersianDigits(avail)}
                    </div>
                    <div className="col-span-2">
                      <input
                        type="number"
                        min={1}
                        step="any"
                        value={line.quantity}
                        onChange={(e) =>
                          setTrfItems((prev) =>
                            prev.map((it, i) =>
                              i === idx ? { ...it, quantity: Number(e.target.value) || 0 } : it
                            )
                          )
                        }
                        className="w-full px-2.5 py-2 text-xs text-center bg-white border border-slate-300 rounded-lg tabular-nums"
                      />
                    </div>
                    <div className="col-span-1 text-center">
                      {trfItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setTrfItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-slate-400 hover:text-red-700"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={trfDriver}
              onChange={(e) => setTrfDriver(e.target.value)}
              placeholder="نام پیک / راننده / تحویل‌گیرنده (اختیاری)"
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={trfNotes}
              onChange={(e) => setTrfNotes(e.target.value)}
              placeholder="شرح و توضیحات حواله..."
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setTransferModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ثبت حواله انتقال
            </button>
          </div>
        </form>
      </Modal>

      {/* ============ MODAL: TRANSFER PREVIEW / PRINT ============ */}
      <Modal
        open={Boolean(previewTransfer)}
        onClose={() => setPreviewTransfer(null)}
        title={previewTransfer ? `حواله انتقال بین انبار — ${previewTransfer.transferNumber}` : ''}
        size="lg"
      >
        {previewTransfer && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div>
                <span className="text-slate-500 block">تاریخ</span>
                <strong className="tabular-nums">{formatJalaliDate(previewTransfer.date)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">وضعیت</span>
                <strong>{WAREHOUSE_TRANSFER_STATUS_LABELS[previewTransfer.status]}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">علت انتقال</span>
                <strong>{WAREHOUSE_TRANSFER_REASON_LABELS[previewTransfer.reason]}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">مبدأ</span>
                <strong>
                  {previewTransfer.fromWarehouseName}
                  {previewTransfer.fromLocationName ? ` / ${previewTransfer.fromLocationName}` : ''}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">مقصد</span>
                <strong>
                  {previewTransfer.toWarehouseName}
                  {previewTransfer.toLocationName ? ` / ${previewTransfer.toLocationName}` : ''}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">تحویل‌دهنده / پیک</span>
                <strong>{previewTransfer.driverOrCourier || '—'}</strong>
              </div>
            </div>

            <table className="w-full text-xs text-right border border-slate-200 rounded-lg overflow-hidden">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3">کد</th>
                  <th className="py-2 px-3">نام کالا</th>
                  <th className="py-2 px-3 text-center">مقدار</th>
                  <th className="py-2 px-3 text-left">فی خرید</th>
                  <th className="py-2 px-3 text-left">جمع ارزش</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewTransfer.items.map((it, idx) => (
                  <tr key={idx}>
                    <td className="py-2 px-3 tabular-nums">{it.sku}</td>
                    <td className="py-2 px-3 font-medium">{it.productName}</td>
                    <td className="py-2 px-3 text-center tabular-nums">
                      {toPersianDigits(it.quantity)} {it.unit}
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums">{formatToman(it.unitCost)}</td>
                    <td className="py-2 px-3 text-left font-semibold tabular-nums">
                      {formatToman(it.lineValue)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 font-bold border-t border-slate-200">
                <tr>
                  <td colSpan={4} className="py-2.5 px-3 text-left">
                    جمع کل ارزش حواله:
                  </td>
                  <td className="py-2.5 px-3 text-left tabular-nums">
                    {formatToman(previewTransfer.totalValue)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {previewTransfer.notes && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-slate-700">
                توضیحات: {previewTransfer.notes}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Printer className="w-4 h-4" />
                <span>چاپ حواله</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ============ CONFIRMATION MODALS ============ */}
      <Modal
        open={Boolean(deleteWhTarget)}
        onClose={() => setDeleteWhTarget(null)}
        title="تأیید حذف انبار"
        size="md"
      >
        {deleteWhTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 leading-7">
              آیا از حذف انبار{' '}
              <strong className="text-slate-900">
                «{deleteWhTarget.name}» ({deleteWhTarget.code})
              </strong>{' '}
              مطمئن هستید؟ انبار پیش‌فرض یا انبارهای دارای کالا قابل حذف نیستند.
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteWhTarget(null)}
                className="px-4 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteWarehouse(deleteWhTarget.id);
                  setDeleteWhTarget(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
              >
                حذف انبار
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteBranchTarget)}
        onClose={() => setDeleteBranchTarget(null)}
        title="تأیید حذف شعبه"
        size="md"
      >
        {deleteBranchTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 leading-7">
              آیا از حذف شعبه <strong>«{deleteBranchTarget.name}»</strong> مطمئن هستید؟ شعبه‌های مرکزی یا دارای انبار زیرمجموعه قابل حذف نیستند.
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteBranchTarget(null)}
                className="px-4 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteBranch(deleteBranchTarget.id);
                  setDeleteBranchTarget(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
              >
                حذف شعبه
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(cancelTransferTarget)}
        onClose={() => setCancelTransferTarget(null)}
        title="تأیید لغو حواله انتقال"
        size="md"
      >
        {cancelTransferTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 leading-7">
              آیا از لغو حواله <strong>{cancelTransferTarget.transferNumber}</strong> و بازگرداندن موجودی به انبار مبدأ مطمئن هستید؟
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCancelTransferTarget(null)}
                className="px-4 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  cancelWarehouseTransfer(cancelTransferTarget.id);
                  setCancelTransferTarget(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg"
              >
                لغو حواله
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteTransferTarget)}
        onClose={() => setDeleteTransferTarget(null)}
        title="تأیید حذف رکورد حواله"
        size="md"
      >
        {deleteTransferTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 leading-7">
              رکورد حواله <strong>{deleteTransferTarget.transferNumber}</strong> از تاریخچه حذف شود؟ (برای برگرداندن موجودی، ابتدا گزینه لغو حواله را استفاده کنید.)
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteTransferTarget(null)}
                className="px-4 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteWarehouseTransfer(deleteTransferTarget.id);
                  setDeleteTransferTarget(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
              >
                حذف رکورد
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ExcelImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityType="warehouses"
      />
    </div>
  );
};
