import type {
  Branch,
  Product,
  Warehouse,
  WarehouseLocation,
  WarehouseLocationType,
  WarehouseTransferReason,
  WarehouseTransferStatus,
  WarehouseType,
} from '../types/store';

export const WAREHOUSE_TYPE_LABELS: Record<WarehouseType, string> = {
  main: 'انبار اصلی',
  shop: 'فروشگاه / ویترین',
  branch: 'انبار شعبه',
  waste: 'ضایعات',
  in_transit: 'بین راهی',
  supplier_return: 'برگشت به تأمین‌کننده',
  theft_loss: 'دزدی / مفقودی و کسری',
  quarantine: 'قرنطینه / معیوب',
  customer_return: 'مرجوعی مشتری',
  sample: 'نمونه و امانی',
  virtual: 'انبار مجازی',
};

export const WAREHOUSE_LOCATION_TYPE_LABELS: Record<WarehouseLocationType, string> = {
  storage: 'نگهداری و فروش (عادی)',
  waste: 'ضایعات',
  in_transit: 'بین راهی',
  supplier_return: 'برگشت به تأمین‌کننده',
  theft_loss: 'دزدی / مفقودی و کسری',
  quarantine: 'قرنطینه / معیوب',
  customer_return: 'مرجوعی مشتری',
  sample: 'نمونه و امانی',
};

export const WAREHOUSE_TRANSFER_REASON_LABELS: Record<WarehouseTransferReason, string> = {
  restock: 'شارژ و انتقال عادی بین انبار',
  transit: 'ارسال به انبار بین راهی',
  waste: 'انتقال به ضایعات',
  theft_loss: 'ثبت دزدی / مفقودی / کسری',
  supplier_return: 'برگشت کالا به تأمین‌کننده',
  quarantine: 'انتقال به قرنطینه / معیوب',
  customer_return: 'ورود به لوکیشن مرجوعی مشتری',
  sample: 'انتقال جهت نمونه / امانی',
  other: 'سایر دلایل',
};

export const WAREHOUSE_TRANSFER_STATUS_LABELS: Record<WarehouseTransferStatus, string> = {
  completed: 'تکمیل و تحویل‌شده',
  in_transit: 'در راه (بین راهی)',
  cancelled: 'لغوشده',
};

export const LOSS_OR_EXIT_LOCATION_TYPES = new Set<WarehouseLocationType>([
  'waste',
  'theft_loss',
  'supplier_return',
]);

export const LOSS_OR_EXIT_WAREHOUSE_TYPES = new Set<WarehouseType>([
  'waste',
  'theft_loss',
  'supplier_return',
]);

export function makeLocationKey(warehouseId: string, locationId?: string | null): string {
  return `${warehouseId}::${locationId && locationId.trim() ? locationId.trim() : 'root'}`;
}

export function parseLocationKey(key: string): { warehouseId: string; locationId: string | null } {
  const [whId, locId] = key.split('::');
  return {
    warehouseId: whId || '',
    locationId: !locId || locId === 'root' ? null : locId,
  };
}

export function isNonSellableDestination(
  warehouse?: Warehouse,
  location?: WarehouseLocation
): boolean {
  if (location) return LOSS_OR_EXIT_LOCATION_TYPES.has(location.type);
  if (warehouse) return LOSS_OR_EXIT_WAREHOUSE_TYPES.has(warehouse.type);
  return false;
}

export function createDefaultBranches(): Branch[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'br-main',
      code: 'ش-۰۱',
      name: 'شعبه مرکزی',
      manager: 'مدیریت فروشگاه',
      phone: '۰۲۱-۸۸۴۵۲۳۱۰',
      address: 'تهران، خیابان شریعتی، ساختمان مرکزی',
      isActive: true,
      isMain: true,
      notes: 'شعبه اصلی و پیش‌فرض برای انبارهای مرکزی',
      createdAt: now,
    },
  ];
}

export function createDefaultControlLocations(prefix = 'loc'): WarehouseLocation[] {
  return [
    {
      id: `${prefix}-storage`,
      code: 'LOC-01',
      name: 'محل اصلی نگهداری',
      type: 'storage',
      isActive: true,
      notes: 'موجودی سالم و قابل فروش',
    },
    {
      id: `${prefix}-waste`,
      code: 'LOC-WASTE',
      name: 'ضایعات',
      type: 'waste',
      isActive: true,
      notes: 'کالاهای فاسد، شکسته یا غیرقابل فروش',
    },
    {
      id: `${prefix}-transit`,
      code: 'LOC-TRANSIT',
      name: 'بین راهی',
      type: 'in_transit',
      isActive: true,
      notes: 'کالاهای در حال ارسال میان شعب یا انبارها',
    },
    {
      id: `${prefix}-sup-ret`,
      code: 'LOC-RET',
      name: 'برگشت به تأمین‌کننده',
      type: 'supplier_return',
      isActive: true,
      notes: 'کالاهای آماده‌شده جهت عودت به فروشنده',
    },
    {
      id: `${prefix}-theft`,
      code: 'LOC-LOSS',
      name: 'دزدی / مفقودی و کسری',
      type: 'theft_loss',
      isActive: true,
      notes: 'کسری‌های انبارگردانی، سرقت یا مفقودی',
    },
    {
      id: `${prefix}-quarantine`,
      code: 'LOC-QUAR',
      name: 'قرنطینه / معیوب',
      type: 'quarantine',
      isActive: true,
      notes: 'در انتظار بررسی فنی یا تصمیم‌گیری مدیریت',
    },
  ];
}

/**
 * Resolves a product's warehouse assignment and ensures locationStock map has sensible initial balances.
 */
export function resolveProductWarehouse(
  product: Product,
  warehouses: Warehouse[]
): Warehouse | undefined {
  if (product.warehouseNumber) {
    const matched = warehouses.find(
      (w) => w.code === product.warehouseNumber || w.name === product.warehouseNumber
    );
    if (matched) return matched;
  }
  return warehouses.find((w) => w.isDefault) ?? warehouses[0];
}

export function getEffectiveLocationStocks(
  product: Product,
  warehouses: Warehouse[]
): {
  key: string;
  warehouseId: string;
  warehouseName: string;
  warehouseCode: string;
  warehouseType: WarehouseType;
  branchId?: string;
  locationId: string | null;
  locationName: string;
  locationType: WarehouseLocationType | 'root';
  quantity: number;
}[] {
  const whMap = new Map(warehouses.map((w) => [w.id, w]));
  const rawMap = product.locationStock;
  const entries = rawMap ? Object.entries(rawMap).filter(([, qty]) => qty !== 0) : [];

  if (entries.length === 0) {
    const homeWh = resolveProductWarehouse(product, warehouses);
    if (!homeWh) return [];
    const defaultLoc =
      homeWh.locations?.find((l) => l.type === 'storage' && l.isActive) ?? null;
    return [
      {
        key: makeLocationKey(homeWh.id, defaultLoc?.id),
        warehouseId: homeWh.id,
        warehouseName: homeWh.name,
        warehouseCode: homeWh.code,
        warehouseType: homeWh.type,
        branchId: homeWh.branchId,
        locationId: defaultLoc?.id ?? null,
        locationName: defaultLoc?.name ?? 'موجودی اصلی انبار',
        locationType: defaultLoc?.type ?? 'root',
        quantity: product.stock,
      },
    ];
  }

  return entries.map(([key, quantity]) => {
    const { warehouseId, locationId } = parseLocationKey(key);
    const wh = whMap.get(warehouseId);
    const loc = locationId ? wh?.locations?.find((l) => l.id === locationId) : undefined;
    return {
      key,
      warehouseId,
      warehouseName: wh?.name ?? 'انبار حذف‌شده',
      warehouseCode: wh?.code ?? '—',
      warehouseType: wh?.type ?? 'virtual',
      branchId: wh?.branchId,
      locationId,
      locationName: loc?.name ?? 'موجودی اصلی انبار',
      locationType: loc?.type ?? 'root',
      quantity,
    };
  });
}

export function getNextTransferNumber(
  existingOrCount: number | Array<{ transferNumber?: string } | string>,
  storedNext?: number
): string {
  let baseNext = 1001;
  if (typeof existingOrCount === 'number') {
    baseNext = 1001 + existingOrCount;
  } else {
    let maxExisting = 1000;
    for (const item of existingOrCount) {
      const raw = typeof item === 'string' ? item : item?.transferNumber ?? '';
      const en = raw.replace(/[۰-۹٠-٩]/g, (ch) => {
        const code = ch.charCodeAt(0);
        return code >= 0x06f0 && code <= 0x06f9
          ? String(code - 0x06f0)
          : String(code - 0x0660);
      });
      const matches = en.match(/\d+/g);
      if (matches && matches.length > 0) {
        const n = Number(matches[matches.length - 1]);
        if (Number.isSafeInteger(n) && n > maxExisting) maxExisting = n;
      }
    }
    baseNext = maxExisting + 1;
  }
  const num = Math.max(baseNext, typeof storedNext === 'number' && storedNext > 0 ? storedNext : 0);
  return `ح-${String(num).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])}`;
}

export function normalizeBranchesAndWarehouses(
  rawBranches: Branch[] | undefined,
  rawWarehouses: Warehouse[]
): { branches: Branch[]; warehouses: Warehouse[] } {
  const branches =
    Array.isArray(rawBranches) && rawBranches.length > 0
      ? rawBranches
      : createDefaultBranches();
  const mainBranchId = (branches.find((b) => b.isMain) ?? branches[0]).id;
  const branchIds = new Set(branches.map((b) => b.id));

  const warehouses = rawWarehouses.map((w, idx) => {
    const needsBranch = !w.branchId || !branchIds.has(w.branchId);
    const hasLocations = Array.isArray(w.locations) && w.locations.length > 0;
    const defaultLocations =
      !hasLocations && (w.isDefault || idx === 0)
        ? createDefaultControlLocations(w.id)
        : w.locations ?? [];
    return {
      ...w,
      branchId: needsBranch ? mainBranchId : w.branchId,
      locations: defaultLocations,
    };
  });

  return { branches, warehouses };
}
