import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Store,
  KeyRound,
  UserCheck,
  Clock,
  ShieldAlert,
  Lock,
  Unlock,
  MapPin,
  LogOut,
  Sparkles,
  EyeOff,
  TrendingUp,
  Wallet,
  Users,
  ShieldCheck,
  Key,
  ShoppingCart,
  ScanBarcode,
  Camera,
  Usb,
  X,
  Copy,
  UserPlus,
  MessageCircle,
  MessageSquareText,
  AlertTriangle,
  Receipt,
  FileText,
  BarChart3,
  Plus,
  Printer,
  Layers,
  Percent,
  Trash2,
  CheckCircle2,
  Zap,
  Coins,
  ArrowLeftRight,
  PackagePlus,
  Scale,
  SlidersHorizontal,
  ArrowUpRight,
  ArrowDownLeft,
  Truck,
  Check,
  Settings,
  Palette,
  RotateCcw,
  Monitor,
  Smartphone,
  Download,
  Upload,
} from "lucide-react";
import {
  activeFinancialRecords,
  isSafeMoneyAmount,
  voidFinancialRecord,
} from "./domain/legacyFinancialRecords";
import { parseLegacyCurrencyArchives, quarantineLegacyCurrencies } from "./domain/legacyCurrencyArchive";

type AuthMode = "trial" | "subscription";
type AppRole = "cashier" | "owner";
type ActiveTab =
  | "pos"
  | "debts"
  | "stock"
  | "expenses"
  | "invoices"
  | "reports"
  | "settings";
type SettlementType = "نقد" | "آجل";
type CurrencyCode = "YER" | "SAR";
type BarcodeTargetField = "carton" | "unit" | null;
type ItemUnitOption = "unit" | "carton" | "kg" | "half_kg" | "quarter_kg";
type ExpenseKind = "مصروف تشغيلي" | "سحب من المحل";
type ThemePresetId = "emerald_gold" | "royal_navy" | "crimson_gold";
type StoreActivity =
  | "بقالة وتموينات"
  | "مواد غذائية وجملة"
  | "أدوات منزلية وكهربائية"
  | "عطارة وبخور"
  | "مستلزمات مكتبية"
  | "نشاط عام متنوع";

interface ProductItem {
  id: string;
  name: string;
  activity: StoreActivity;
  extraField: string;
  cartonBarcode: string;
  unitBarcode: string;
  unitsPerCarton: number;
  unitCostYer: number;
  unitPriceYer: number;
  cartonPriceYer: number;
  weightEnabled?: boolean;
  kgPriceYer?: number;
  halfKgPriceYer?: number;
  quarterKgPriceYer?: number;
  stockUnits: number;
  minStockUnits: number;
  topSelling?: boolean;
}

interface CartLine {
  productId: string;
  name: string;
  saleMode: ItemUnitOption;
  qty: number;
  unitPriceYer: number;
  cartonPriceYer: number;
  kgPriceYer: number;
  halfKgPriceYer: number;
  quarterKgPriceYer: number;
  unitCostYer: number;
  unitsPerCarton: number;
}

interface DebtMovement {
  id: string;
  type: "سداد" | "إضافة دين";
  currency: CurrencyCode;
  amount: number;
  note: string;
  dateLabel: string;
}

interface CustomerDebt {
  id: string;
  name: string;
  phone: string;
  balanceYer: number;
  balanceSar: number;
  lastUpdated: string;
  movements?: DebtMovement[];
}

interface SupplierBillRecord {
  id: string;
  isVoided?: boolean;
  voidedAt?: string;
  merchantName: string;
  supplierName: string;
  supplierPhone: string;
  currency: CurrencyCode;
  takenAmount: number;
  paidAmount: number;
  debtAmount: number;
  note: string;
  createdAt: string;
}

interface ExpenseEntry {
  id: string;
  isVoided?: boolean;
  voidedAt?: string;
  title: string;
  category: ExpenseKind;
  currency: CurrencyCode;
  amount: number;
  channel: string;
  note?: string;
  dateLabel: string;
}

interface InternalTransferEntry {
  id: string;
  direction: "SAR_TO_YER" | "YER_TO_SAR";
  sourceAmount: number;
  targetAmount: number;
  rateUsed: number;
  dateLabel: string;
}

interface InvoiceRecord {
  id: string;
  customerName: string;
  customerPhone: string;
  activity: StoreActivity;
  currency: CurrencyCode;
  settlementType: SettlementType;
  paymentMethodLabel: string;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  due: number;
  costYer: number;
  profitYer: number;
  createdAt: string;
  lines: CartLine[];
}

interface CashierPermissions {
  allowDiscount: boolean;
  allowCreditSale: boolean;
  showCustomerBalances: boolean;
  showLowStockBadge: boolean;
  showPrintPromptAfterSale: boolean;
}

interface SessionState {
  isAuthenticated: boolean;
  authMode: AuthMode;
  storeName: string;
  governorate: string;
  district: string;
  activity: StoreActivity;
  closeTime: string;
  trialStartedAt: number;
  lastSeenAt: number;
  clockTampered: boolean;
  subscriberUsername: string;
  role: AppRole;
  ownerPin: string;
  cashierPinEnabled: boolean;
  cashierPin: string;
  themeId: ThemePresetId;
  desktopViewMode: boolean;
  cashierPermissions: CashierPermissions;
}

interface PersistedStoreData {
  products: ProductItem[];
  customers: CustomerDebt[];
  supplierBills: SupplierBillRecord[];
  expenses: ExpenseEntry[];
  invoices: InvoiceRecord[];
  wallets: string[];
  debtCollectionsYer: number;
  debtCollectionsSar: number;
  internalTransfers: InternalTransferEntry[];
  sarToYerRate: number;
}

interface CompletionBanner {
  id: number;
  title: string;
  detail: string;
}

const SESSION_KEY = "daftar_al_mahall_stage1_v5_session";
const DATA_KEY = "daftar_al_mahall_stage1_v5_data";
const LEGACY_CURRENCY_ARCHIVE_KEY = "daftar_al_mahall_legacy_currency_archives_v1";
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TOP_SELLING = 10;
const DEFAULT_WALLETS = ["نقد كاش", "جيب", "جوالي"];
const DEFAULT_SAR_TO_YER_RATE = 1000;

const THEME_PRESETS: Record<
  ThemePresetId,
  {
    label: string;
    primaryBg: string;
    primaryHover: string;
    badgeBg: string;
    accentText: string;
    barGradient: string;
  }
> = {
  emerald_gold: {
    label: "زمردي وذهبي (الأساسي)",
    primaryBg: "bg-[#143d29]",
    primaryHover: "hover:bg-[#1b5237]",
    badgeBg: "bg-[#1e5238]",
    accentText: "text-[#eab308]",
    barGradient: "from-[#b7892b] via-[#eab308] to-[#b7892b]",
  },
  royal_navy: {
    label: "أزرق ملكي وذهبي",
    primaryBg: "bg-[#142c4c]",
    primaryHover: "hover:bg-[#1c3d69]",
    badgeBg: "bg-[#1e3d66]",
    accentText: "text-[#f59e0b]",
    barGradient: "from-[#b45309] via-[#f59e0b] to-[#b45309]",
  },
  crimson_gold: {
    label: "عنابي وذهبي",
    primaryBg: "bg-[#4c1622]",
    primaryHover: "hover:bg-[#661e2e]",
    badgeBg: "bg-[#631e2e]",
    accentText: "text-[#fbbf24]",
    barGradient: "from-[#b45309] via-[#fbbf24] to-[#b45309]",
  },
};

const STORE_ACTIVITIES: StoreActivity[] = [
  "بقالة وتموينات",
  "مواد غذائية وجملة",
  "أدوات منزلية وكهربائية",
  "عطارة وبخور",
  "مستلزمات مكتبية",
  "نشاط عام متنوع",
];

const YEMEN_GOVERNORATES = [
  "أمانة العاصمة صنعاء",
  "صنعاء",
  "عدن",
  "تعز",
  "الحديدة",
  "إب",
  "ذمار",
  "حضرموت",
  "مأرب",
  "لحج",
  "البيضاء",
  "عمران",
  "صعدة",
  "حجة",
  "المحويت",
  "شبوة",
  "المهرة",
  "أبين",
  "الضالع",
  "الجوف",
  "ريمة",
  "سقطرى",
];

const INITIAL_PRODUCTS: ProductItem[] = [
  {
    id: "p-water",
    name: "حبة ماء",
    activity: "بقالة وتموينات",
    extraField: "ماء بارد / صغير",
    cartonBarcode: "629100900101",
    unitBarcode: "629100900102",
    unitsPerCarton: 24,
    unitCostYer: 120,
    unitPriceYer: 200,
    cartonPriceYer: 4200,
    stockUnits: 96,
    minStockUnits: 24,
    topSelling: true,
  },
  {
    id: "p-smoke",
    name: "دخان",
    activity: "بقالة وتموينات",
    extraField: "باكيت",
    cartonBarcode: "629100900201",
    unitBarcode: "629100900202",
    unitsPerCarton: 10,
    unitCostYer: 1400,
    unitPriceYer: 1800,
    cartonPriceYer: 17000,
    stockUnits: 60,
    minStockUnits: 15,
    topSelling: true,
  },
  {
    id: "p-tea",
    name: "شاي حبة",
    activity: "بقالة وتموينات",
    extraField: "كيس صغير",
    cartonBarcode: "629100900301",
    unitBarcode: "629100900302",
    unitsPerCarton: 100,
    unitCostYer: 70,
    unitPriceYer: 100,
    cartonPriceYer: 8500,
    stockUnits: 150,
    minStockUnits: 30,
    topSelling: true,
  },
  {
    id: "p-biscuit",
    name: "بسكويت",
    activity: "بقالة وتموينات",
    extraField: "قطعة",
    cartonBarcode: "629100900401",
    unitBarcode: "629100900402",
    unitsPerCarton: 36,
    unitCostYer: 150,
    unitPriceYer: 250,
    cartonPriceYer: 7800,
    stockUnits: 72,
    minStockUnits: 18,
    topSelling: true,
  },
  {
    id: "p-1",
    name: "زيت طعام 1.8 لتر",
    activity: "بقالة وتموينات",
    extraField: "تاريخ صلاحية / دفعة 01",
    cartonBarcode: "629100100101",
    unitBarcode: "629100100102",
    unitsPerCarton: 12,
    unitCostYer: 2400,
    unitPriceYer: 2800,
    cartonPriceYer: 32500,
    stockUnits: 48,
    minStockUnits: 15,
    topSelling: true,
  },
  {
    id: "p-2",
    name: "سكر أبيض سائب",
    activity: "مواد غذائية وجملة",
    extraField: "وزن وأكياس",
    cartonBarcode: "629200200201",
    unitBarcode: "629200200202",
    unitsPerCarton: 5,
    unitCostYer: 11500,
    unitPriceYer: 13000,
    cartonPriceYer: 63000,
    weightEnabled: true,
    kgPriceYer: 1400,
    halfKgPriceYer: 750,
    quarterKgPriceYer: 400,
    stockUnits: 8,
    minStockUnits: 12,
  },
];

const INITIAL_CUSTOMERS: CustomerDebt[] = [
  {
    id: "c-1",
    name: "أبو محمد الحداد",
    phone: "777111222",
    balanceYer: 45000,
    balanceSar: 150,
    lastUpdated: "اليوم",
    movements: [
      {
        id: "m-1",
        type: "إضافة دين",
        currency: "YER",
        amount: 45000,
        note: "رصيد يمني افتتاحي",
        dateLabel: "اليوم",
      },
      {
        id: "m-1b",
        type: "إضافة دين",
        currency: "SAR",
        amount: 150,
        note: "رصيد سعودي مستقل",
        dateLabel: "اليوم",
      },
    ],
  },
  {
    id: "c-2",
    name: "بقالة الفلاح",
    phone: "733444555",
    balanceYer: 120000,
    balanceSar: 0,
    lastUpdated: "أمس",
    movements: [
      {
        id: "m-2",
        type: "إضافة دين",
        currency: "YER",
        amount: 120000,
        note: "مشتريات جملة آجلة",
        dateLabel: "أمس",
      },
    ],
  },
];

const INITIAL_SUPPLIER_BILLS: SupplierBillRecord[] = [
  {
    id: "SUP-501",
    merchantName: "محل النور التجاري",
    supplierName: "مؤسسة الأمل للتوريد",
    supplierPhone: "771223344",
    currency: "YER",
    takenAmount: 250000,
    paidAmount: 150000,
    debtAmount: 100000,
    note: "توريد مواد غذائية وزيوت",
    createdAt: "اليوم 09:15",
  },
];

const INITIAL_INVOICES: InvoiceRecord[] = [
  {
    id: "INV-1001",
    customerName: "زبون نقدي",
    customerPhone: "",
    activity: "بقالة وتموينات",
    currency: "YER",
    settlementType: "نقد",
    paymentMethodLabel: "نقد كاش",
    subtotal: 2000,
    discount: 0,
    total: 2000,
    paid: 2000,
    due: 0,
    costYer: 1520,
    profitYer: 480,
    createdAt: "اليوم 10:30",
    lines: [
      {
        productId: "p-water",
        name: "حبة ماء",
        saleMode: "unit",
        qty: 1,
        unitPriceYer: 200,
        cartonPriceYer: 4200,
        kgPriceYer: 0,
        halfKgPriceYer: 0,
        quarterKgPriceYer: 0,
        unitCostYer: 120,
        unitsPerCarton: 24,
      },
      {
        productId: "p-smoke",
        name: "دخان",
        saleMode: "unit",
        qty: 1,
        unitPriceYer: 1800,
        cartonPriceYer: 17000,
        kgPriceYer: 0,
        halfKgPriceYer: 0,
        quarterKgPriceYer: 0,
        unitCostYer: 1400,
        unitsPerCarton: 10,
      },
    ],
  },
];

const DEFAULT_CASHIER_PERMISSIONS: CashierPermissions = {
  allowDiscount: true,
  allowCreditSale: true,
  showCustomerBalances: false,
  showLowStockBadge: true,
  showPrintPromptAfterSale: true,
};

function createDefaultData(): PersistedStoreData {
  return {
    products: INITIAL_PRODUCTS,
    customers: INITIAL_CUSTOMERS,
    supplierBills: INITIAL_SUPPLIER_BILLS,
    expenses: [],
    invoices: INITIAL_INVOICES,
    wallets: DEFAULT_WALLETS,
    debtCollectionsYer: 0,
    debtCollectionsSar: 0,
    internalTransfers: [],
    sarToYerRate: DEFAULT_SAR_TO_YER_RATE,
  };
}

function loadInitialAppData(): PersistedStoreData {
  const base = createDefaultData();
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<PersistedStoreData>;
    return {
      products: Array.isArray(parsed.products)
        ? parsed.products
        : base.products,
      customers: Array.isArray(parsed.customers)
        ? parsed.customers.map((c) => ({
            ...c,
            balanceYer: typeof c.balanceYer === "number" ? c.balanceYer : 0,
            balanceSar: typeof c.balanceSar === "number" ? c.balanceSar : 0,
          }))
        : base.customers,
      supplierBills: Array.isArray(parsed.supplierBills)
        ? parsed.supplierBills
        : base.supplierBills,
      expenses: Array.isArray(parsed.expenses) ? parsed.expenses : base.expenses,
      invoices: Array.isArray(parsed.invoices)
        ? parsed.invoices
        : base.invoices,
      wallets:
        Array.isArray(parsed.wallets) && parsed.wallets.length > 0
          ? parsed.wallets
          : base.wallets,
      debtCollectionsYer:
        typeof parsed.debtCollectionsYer === "number"
          ? parsed.debtCollectionsYer
          : 0,
      debtCollectionsSar:
        typeof parsed.debtCollectionsSar === "number"
          ? parsed.debtCollectionsSar
          : 0,
      internalTransfers: Array.isArray(parsed.internalTransfers)
        ? parsed.internalTransfers
        : [],
      sarToYerRate:
        typeof parsed.sarToYerRate === "number" && parsed.sarToYerRate > 0
          ? parsed.sarToYerRate
          : DEFAULT_SAR_TO_YER_RATE,
    };
  } catch {
    return base;
  }
}

function formatMoney(amount: number, currency: CurrencyCode = "YER"): string {
  const unit = currency === "SAR" ? "ر.س" : "ر.ي";
  return `${Math.round(amount).toLocaleString("en-US")} ${unit}`;
}

function yer(amount: number): string {
  return formatMoney(amount, "YER");
}

function nowLabel(): string {
  return new Date().toLocaleTimeString("ar-YE", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getSaleOptionLabel(mode: ItemUnitOption): string {
  switch (mode) {
    case "carton":
      return "كرتون";
    case "kg":
      return "كيلو";
    case "half_kg":
      return "نصف كيلو";
    case "quarter_kg":
      return "ربع كيلو";
    default:
      return "حبة";
  }
}

function getLineUnitPriceYer(
  line: Pick<
    CartLine,
    | "saleMode"
    | "unitPriceYer"
    | "cartonPriceYer"
    | "kgPriceYer"
    | "halfKgPriceYer"
    | "quarterKgPriceYer"
  >
): number {
  switch (line.saleMode) {
    case "carton":
      return line.cartonPriceYer || line.unitPriceYer;
    case "kg":
      return line.kgPriceYer || line.unitPriceYer;
    case "half_kg":
      return (
        line.halfKgPriceYer ||
        Math.round((line.kgPriceYer || line.unitPriceYer) / 2)
      );
    case "quarter_kg":
      return (
        line.quarterKgPriceYer ||
        Math.round((line.kgPriceYer || line.unitPriceYer) / 4)
      );
    default:
      return line.unitPriceYer;
  }
}

function getStockUnitsMultiplier(
  mode: ItemUnitOption,
  unitsPerCarton: number
): number {
  switch (mode) {
    case "carton":
      return Math.max(1, unitsPerCarton);
    case "kg":
      return 1;
    case "half_kg":
      return 0.5;
    case "quarter_kg":
      return 0.25;
    default:
      return 1;
  }
}

function createDefaultSession(): SessionState {
  const now = Date.now();
  return {
    isAuthenticated: false,
    authMode: "trial",
    storeName: "محل النور التجاري",
    governorate: "صنعاء",
    district: "",
    activity: "بقالة وتموينات",
    closeTime: "22:00",
    trialStartedAt: now,
    lastSeenAt: now,
    clockTampered: false,
    subscriberUsername: "",
    role: "cashier",
    ownerPin: "1234",
    cashierPinEnabled: false,
    cashierPin: "0000",
    themeId: "emerald_gold",
    desktopViewMode: false,
    cashierPermissions: { ...DEFAULT_CASHIER_PERMISSIONS },
  };
}

export function DaftarAlMahallMobile() {
  const initialData = useMemo(() => loadInitialAppData(), []);

  const [session, setSession] = useState<SessionState>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return createDefaultSession();
      const parsed = JSON.parse(raw) as Partial<SessionState>;
      const now = Date.now();
      const base = createDefaultSession();
      const trialStartedAt =
        typeof parsed.trialStartedAt === "number" ? parsed.trialStartedAt : now;
      const lastSeenAt =
        typeof parsed.lastSeenAt === "number" ? parsed.lastSeenAt : trialStartedAt;
      const clockTampered =
        Boolean(parsed.clockTampered) || now + 60_000 < lastSeenAt;

      const themeId: ThemePresetId =
        parsed.themeId && parsed.themeId in THEME_PRESETS
          ? parsed.themeId
          : "emerald_gold";

      return {
        ...base,
        ...parsed,
        trialStartedAt,
        lastSeenAt: clockTampered ? lastSeenAt : Math.max(lastSeenAt, now),
        clockTampered,
        role: "cashier",
        ownerPin:
          typeof parsed.ownerPin === "string" && parsed.ownerPin.length >= 4
            ? parsed.ownerPin
            : "1234",
        cashierPinEnabled: Boolean(parsed.cashierPinEnabled),
        cashierPin:
          typeof parsed.cashierPin === "string" && parsed.cashierPin.length >= 4
            ? parsed.cashierPin
            : "0000",
        themeId,
        desktopViewMode: Boolean(parsed.desktopViewMode),
        cashierPermissions: {
          ...DEFAULT_CASHIER_PERMISSIONS,
          ...(parsed.cashierPermissions ?? {}),
        },
      };
    } catch {
      return createDefaultSession();
    }
  });

  const [products, setProducts] = useState<ProductItem[]>(initialData.products);
  const [customers, setCustomers] = useState<CustomerDebt[]>(
    initialData.customers
  );
  const [supplierBills, setSupplierBills] = useState<SupplierBillRecord[]>(
    initialData.supplierBills
  );
  const [expenses, setExpenses] = useState<ExpenseEntry[]>(initialData.expenses);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(initialData.invoices);
  const [wallets, setWallets] = useState<string[]>(initialData.wallets);
  const [debtCollectionsYer, setDebtCollectionsYer] = useState<number>(
    initialData.debtCollectionsYer
  );
  const [debtCollectionsSar, setDebtCollectionsSar] = useState<number>(
    initialData.debtCollectionsSar
  );
  const [internalTransfers, setInternalTransfers] = useState<
    InternalTransferEntry[]
  >(initialData.internalTransfers);
  const [sarToYerRate, setSarToYerRate] = useState<number>(
    initialData.sarToYerRate
  );

  // حالة الدخول
  const [selectedTab, setSelectedTab] = useState<AuthMode>(session.authMode);
  const [storeName, setStoreName] = useState(session.storeName);
  const [governorate, setGovernorate] = useState(session.governorate);
  const [district, setDistrict] = useState(session.district);
  const [activity, setActivity] = useState<StoreActivity>(session.activity);
  const [closeTime, setCloseTime] = useState(session.closeTime);
  const [username, setUsername] = useState(session.subscriberUsername);
  const [accessCode, setAccessCode] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // قفل المالك / رمز الكاشير
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinModalPurpose, setPinModalPurpose] = useState<"owner" | "cashier">(
    "owner"
  );
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);

  // إعدادات المالك الشاملة
  const [settingsStoreName, setSettingsStoreName] = useState(session.storeName);
  const [settingsGovernorate, setSettingsGovernorate] = useState(
    session.governorate
  );
  const [settingsDistrict, setSettingsDistrict] = useState(session.district);
  const [settingsActivity, setSettingsActivity] = useState<StoreActivity>(
    session.activity
  );
  const [settingsCloseTime, setSettingsCloseTime] = useState(session.closeTime);
  const [settingsOwnerPinInput, setSettingsOwnerPinInput] = useState("");
  const [settingsCashierPinInput, setSettingsCashierPinInput] = useState(
    session.cashierPin
  );
  const [settingsNewWalletName, setSettingsNewWalletName] = useState("");
  const [backupImportText, setBackupImportText] = useState("");
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);

  // التبويبات الرئيسية
  const [activeTab, setActiveTab] = useState<ActiveTab>("pos");

  // المرحلة الأولى: نقطة البيع + عملة الفاتورة
  const [carts, setCarts] = useState<CartLine[][]>([[], []]);
  const [activeCartIndex, setActiveCartIndex] = useState<number>(0);
  const [saleCurrency, setSaleCurrency] = useState<CurrencyCode>("YER");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [defaultSaleType, setDefaultSaleType] = useState<ItemUnitOption>(
    "unit"
  );
  const [discountInput, setDiscountInput] = useState(0);
  const [settlementType, setSettlementType] = useState<SettlementType>("نقد");
  const [selectedWallet, setSelectedWallet] = useState<string>(
    initialData.wallets[0] || "نقد كاش"
  );
  const [customWalletInput, setCustomWalletInput] = useState("");
  const [paidAmountInput, setPaidAmountInput] = useState<number>(0);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    initialData.customers[0]?.id || "c-1"
  );
  const [completionBanner, setCompletionBanner] =
    useState<CompletionBanner | null>(null);
  const [postCompleteInvoice, setPostCompleteInvoice] =
    useState<InvoiceRecord | null>(null);
  const [posNotice, setPosNotice] = useState<string | null>(null);
  const [topPickerProductId, setTopPickerProductId] = useState<string>("");

  // المرحلة الثانية: الديون المستقلة والواتساب والرسائل النصية
  const [debtSearch, setDebtSearch] = useState("");
  const [debtNewName, setDebtNewName] = useState("");
  const [debtNewPhone, setDebtNewPhone] = useState("");
  const [debtNewCurrency, setDebtNewCurrency] = useState<CurrencyCode>("YER");
  const [debtNewOpeningAmount, setDebtNewOpeningAmount] = useState(0);
  const [activeDebtCustomerId, setActiveDebtCustomerId] = useState<string | null>(
    null
  );
  const [debtActionMode, setDebtActionMode] = useState<"سداد" | "إضافة دين">(
    "سداد"
  );
  const [debtActionCurrency, setDebtActionCurrency] =
    useState<CurrencyCode>("YER");
  const [debtActionAmount, setDebtActionAmount] = useState<number>(0);
  const [debtActionWallet, setDebtActionWallet] = useState<string>("نقد كاش");
  const [debtActionNote, setDebtActionNote] = useState("");
  const [debtNotice, setDebtNotice] = useState<string | null>(null);

  // المرحلة السادسة: التحويل الداخلي ونسخ التقرير المالي
  const [transferDirection, setTransferDirection] = useState<
    "SAR_TO_YER" | "YER_TO_SAR"
  >("SAR_TO_YER");
  const [transferSourceAmount, setTransferSourceAmount] = useState<number>(100);
  const [transferRate, setTransferRate] = useState<number>(
    initialData.sarToYerRate
  );
  const [transferNotice, setTransferNotice] = useState<string | null>(null);
  const [reportCopied, setReportCopied] = useState(false);

  // مسح الباركود عبر الكاميرا تلقائياً + القارئ الخارجي
  const [scannerModeEnabled, setScannerModeEnabled] = useState(true);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraTargetField, setCameraTargetField] =
    useState<BarcodeTargetField>(null);
  const [cameraStatusText, setCameraStatusText] = useState(
    "وجّه الكاميرا نحو الباركود ليُضاف تلقائياً..."
  );
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const stockCartonBarcodeRef = useRef<HTMLInputElement | null>(null);
  const stockUnitBarcodeRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scannedOnceRef = useRef(false);
  const fastScanBufferRef = useRef<{ code: string; lastTime: number }>({
    code: "",
    lastTime: 0,
  });

  // إضافة عميل جديد عبر الاسم والرقم عند البيع الآجل
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");

  // المرحلة الثالثة: المخزون والنواقص
  const [stockFilter, setStockFilter] = useState<"all" | "low">("all");
  const [stockSearch, setStockSearch] = useState("");
  const [showOptionalStockFields, setShowOptionalStockFields] = useState(true);

  const [newProdName, setNewProdName] = useState("");
  const [newProdBaseUnit, setNewProdBaseUnit] = useState<"unit" | "carton">(
    "unit"
  );
  const [newProdBasePrice, setNewProdBasePrice] = useState(1300);
  const [newProdStockUnits, setNewProdStockUnits] = useState(24);
  const [newProdMinStock, setNewProdMinStock] = useState(6);

  const [newProdWeightEnabled, setNewProdWeightEnabled] = useState(false);
  const [newProdKgPrice, setNewProdKgPrice] = useState(0);
  const [newProdHalfKgPrice, setNewProdHalfKgPrice] = useState(0);
  const [newProdQuarterKgPrice, setNewProdQuarterKgPrice] = useState(0);
  const [newProdCategoryTag, setNewProdCategoryTag] = useState("");
  const [newProdExtra, setNewProdExtra] = useState("");
  const [newProdCartonBc, setNewProdCartonBc] = useState("");
  const [newProdUnitBc, setNewProdUnitBc] = useState("");
  const [newProdUnitsPerCarton, setNewProdUnitsPerCarton] = useState(24);
  const [newProdCartonPrice, setNewProdCartonPrice] = useState(28000);
  const [newProdCost, setNewProdCost] = useState(1000);
  const [stockNotice, setStockNotice] = useState<string | null>(null);

  // المرحلة الرابعة: المصاريف والسحب
  const [expTitle, setExpTitle] = useState("");
  const [expCategory, setExpCategory] = useState<ExpenseKind>("مصروف تشغيلي");
  const [expCurrency, setExpCurrency] = useState<CurrencyCode>("YER");
  const [expChannel, setExpChannel] = useState<string>(
    initialData.wallets[0] || "نقد كاش"
  );
  const [expAmount, setExpAmount] = useState(0);
  const [expNote, setExpNote] = useState("");
  const [expFilterKind, setExpFilterKind] = useState<"ALL" | ExpenseKind>(
    "ALL"
  );
  const [expFilterCurrency, setExpFilterCurrency] = useState<
    "ALL" | CurrencyCode
  >("ALL");
  const [expSearch, setExpSearch] = useState("");
  const [expNotice, setExpNotice] = useState<string | null>(null);

  // المرحلة الخامسة: الفواتير والموردين
  const [invoicesSubTab, setInvoicesSubTab] = useState<"sales" | "suppliers">(
    "suppliers"
  );
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRecord | null>(
    initialData.invoices[0] ?? null
  );

  const [supMerchantName, setSupMerchantName] = useState(session.storeName);
  const [supSupplierName, setSupSupplierName] = useState("");
  const [supSupplierPhone, setSupSupplierPhone] = useState("");
  const [supCurrency, setSupCurrency] = useState<CurrencyCode>("YER");
  const [supTakenAmount, setSupTakenAmount] = useState<number>(0);
  const [supPaidAmount, setSupPaidAmount] = useState<number>(0);
  const [supNote, setSupNote] = useState("");
  const [supSearch, setSupSearch] = useState("");
  const [supNotice, setSupNotice] = useState<string | null>(null);
  const [activeSupplierPayId, setActiveSupplierPayId] = useState<string | null>(
    null
  );
  const [supplierExtraPayAmount, setSupplierExtraPayAmount] =
    useState<number>(0);
  const [supplierExtraTakenAmount, setSupplierExtraTakenAmount] =
    useState<number>(0);

  useEffect(() => {
    setSettingsStoreName(session.storeName);
    setSettingsGovernorate(session.governorate);
    setSettingsDistrict(session.district);
    setSettingsActivity(session.activity);
    setSettingsCloseTime(session.closeTime);
    setSettingsCashierPinInput(session.cashierPin);
    if (!supMerchantName.trim() && session.storeName) {
      setSupMerchantName(session.storeName);
    }
  }, [
    session.storeName,
    session.governorate,
    session.district,
    session.activity,
    session.closeTime,
    session.cashierPin,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      setSettingsNotice("تعذر حفظ إعدادات الجلسة على هذا الجهاز. لا تغلق التطبيق قبل تصدير نسخة احتياطية.");
    }
  }, [session]);

  useEffect(() => {
    try {
      const payload: PersistedStoreData = {
        products,
        customers,
        supplierBills,
        expenses,
        invoices,
        wallets,
        debtCollectionsYer,
        debtCollectionsSar,
        internalTransfers,
        sarToYerRate,
      };
      localStorage.setItem(DATA_KEY, JSON.stringify(payload));
    } catch {
      setSettingsNotice("تعذر حفظ بيانات المحل على هذا الجهاز، وقد تكون مساحة التخزين ممتلئة. صدّر نسخة احتياطية فوراً.");
    }
  }, [
    products,
    customers,
    supplierBills,
    expenses,
    invoices,
    wallets,
    debtCollectionsYer,
    debtCollectionsSar,
    internalTransfers,
    sarToYerRate,
  ]);

  const showCompletionSignal = (title: string, detail: string) => {
    const id = Date.now();
    setCompletionBanner({ id, title, detail });
    setTimeout(() => {
      setCompletionBanner((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  };

  const trialStatus = useMemo(() => {
    const elapsed = Math.max(0, Date.now() - session.trialStartedAt);
    const remainingMs = Math.max(0, THIRTY_DAYS_MS - elapsed);
    const remainingDays = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
    const isExpired = remainingMs <= 0;
    return { remainingDays, isExpired };
  }, [session.trialStartedAt]);

  const isOwner = session.role === "owner";
  const currentTheme =
    THEME_PRESETS[session.themeId] ?? THEME_PRESETS.emerald_gold;
  const currentCart = carts[activeCartIndex] ?? [];

  const topSellingProducts = useMemo(
    () => products.filter((p) => p.topSelling).slice(0, MAX_TOP_SELLING),
    [products]
  );

  const nonTopProducts = useMemo(
    () => products.filter((p) => !p.topSelling),
    [products]
  );

  const convertYerToDisplay = (amountYer: number): number => {
    if (saleCurrency === "YER") return Math.round(amountYer);
    const safeRate = Math.max(1, sarToYerRate);
    return Math.round(amountYer / safeRate);
  };

  const convertDisplayToYer = (amountDisplay: number): number => {
    if (saleCurrency === "YER") return Math.round(amountDisplay);
    return Math.round(amountDisplay * Math.max(1, sarToYerRate));
  };

  const cartSummary = useMemo(() => {
    const subtotalYer = currentCart.reduce((sum, item) => {
      const linePrice = getLineUnitPriceYer(item);
      return sum + Math.round(linePrice * item.qty);
    }, 0);

    const totalCostYer = currentCart.reduce((sum, item) => {
      const unitsCount =
        item.qty * getStockUnitsMultiplier(item.saleMode, item.unitsPerCarton);
      return sum + Math.round(item.unitCostYer * unitsCount);
    }, 0);

    const subtotalDisplay = convertYerToDisplay(subtotalYer);
    const effectiveDiscountRaw =
      !isOwner && !session.cashierPermissions.allowDiscount ? 0 : discountInput;
    const cleanDiscountDisplay = Math.max(
      0,
      Math.min(subtotalDisplay, Math.round(effectiveDiscountRaw))
    );
    const totalDisplay = Math.max(0, subtotalDisplay - cleanDiscountDisplay);

    const totalYerForProfit =
      saleCurrency === "YER"
        ? Math.max(0, subtotalYer - convertDisplayToYer(cleanDiscountDisplay))
        : convertDisplayToYer(totalDisplay);
    const profitYer = totalYerForProfit - totalCostYer;

    const effectivePaidDisplay =
      settlementType === "نقد"
        ? paidAmountInput > 0
          ? Math.min(totalDisplay, Math.round(paidAmountInput))
          : totalDisplay
        : Math.max(0, Math.min(totalDisplay, Math.round(paidAmountInput)));

    const dueDisplay = Math.max(0, totalDisplay - effectivePaidDisplay);

    return {
      subtotalDisplay,
      cleanDiscountDisplay,
      totalDisplay,
      paidDisplay: effectivePaidDisplay,
      dueDisplay,
      totalCostYer,
      profitYer,
    };
  }, [
    currentCart,
    discountInput,
    settlementType,
    paidAmountInput,
    saleCurrency,
    sarToYerRate,
    isOwner,
    session.cashierPermissions.allowDiscount,
  ]);

  useEffect(() => {
    if (
      !isOwner &&
      !session.cashierPermissions.allowDiscount &&
      discountInput > 0
    ) {
      setDiscountInput(0);
    }
  }, [isOwner, session.cashierPermissions.allowDiscount, discountInput]);

  useEffect(() => {
    if (
      !isOwner &&
      !session.cashierPermissions.allowCreditSale &&
      settlementType === "آجل"
    ) {
      setSettlementType("نقد");
    }
  }, [isOwner, session.cashierPermissions.allowCreditSale, settlementType]);

  useEffect(() => {
    if (settlementType === "نقد") {
      setPaidAmountInput(cartSummary.totalDisplay);
    } else if (paidAmountInput > cartSummary.totalDisplay) {
      setPaidAmountInput(cartSummary.totalDisplay);
    }
  }, [settlementType, cartSummary.totalDisplay]);

  const handleAddCustomWallet = () => {
    const name = customWalletInput.trim();
    if (!name) return;
    if (!wallets.includes(name)) {
      setWallets((prev) => [...prev, name]);
    }
    setSelectedWallet(name);
    setCustomWalletInput("");
  };

  const handleAddCartTab = () => {
    setCarts((prev) => {
      const next = [...prev, []];
      setActiveCartIndex(next.length - 1);
      return next;
    });
  };

  const completeAuthentication = (
    mode: AuthMode,
    subUsername: string,
    cleanStoreName: string,
    cleanDistrict: string
  ) => {
    const now = Date.now();
    setSession((prev) => ({
      ...prev,
      isAuthenticated: true,
      authMode: mode,
      storeName: cleanStoreName,
      governorate,
      district: cleanDistrict,
      activity,
      closeTime: closeTime || "22:00",
      subscriberUsername: subUsername,
      lastSeenAt: Math.max(prev.lastSeenAt, now),
      role: "cashier",
    }));

    if (session.cashierPinEnabled) {
      setPinModalPurpose("cashier");
      setPinInput("");
      setPinError(null);
      setPinModalOpen(true);
    }
  };

  const handleTrialEntry = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (session.clockTampered) {
      setErrorMsg(
        "تم رصد اختلاف في توقيت الجهاز مقارنة بآخر دخول. يرجى ضبط الساعة أو تسجيل الدخول باشتراك."
      );
      return;
    }
    if (trialStatus.isExpired) {
      setErrorMsg(
        "انتهت فترة التجربة البالغة 30 يوماً. يرجى تسجيل الدخول باشتراك."
      );
      return;
    }
    completeAuthentication(
      "trial",
      "",
      storeName.trim() || "محل النور التجاري",
      district.trim()
    );
  };

  const handleSubscriptionLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!username.trim() || accessCode.trim().length < 4) {
      setErrorMsg("أدخل اسم المستخدم ورمز الاشتراك (4 خانات على الأقل).");
      return;
    }
    completeAuthentication(
      "subscription",
      username.trim(),
      storeName.trim() || "محل النور التجاري",
      district.trim()
    );
    setAccessCode("");
  };

  const handleRoleToggle = () => {
    if (session.role === "owner") {
      setSession((prev) => ({ ...prev, role: "cashier" }));
      return;
    }
    setPinModalPurpose("owner");
    setPinInput("");
    setPinError(null);
    setPinModalOpen(true);
  };

  const handleVerifyPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinModalPurpose === "owner") {
      if (pinInput.trim() === session.ownerPin) {
        setSession((prev) => ({ ...prev, role: "owner" }));
        setPinModalOpen(false);
        setPinInput("");
        setPinError(null);
      } else {
        setPinError(
          "رمز المالك غير صحيح. حاول مرة أخرى."
        );
      }
    } else {
      if (pinInput.trim() === session.cashierPin) {
        setPinModalOpen(false);
        setPinInput("");
        setPinError(null);
      } else {
        setPinError("رمز الكاشير غير صحيح. حاول مرة أخرى.");
      }
    }
  };

  // إعدادات المالك الشاملة
  const handleSaveStoreIdentitySettings = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = settingsStoreName.trim() || "محل النور التجاري";
    setSession((prev) => ({
      ...prev,
      storeName: cleanName,
      governorate: settingsGovernorate,
      district: settingsDistrict.trim(),
      activity: settingsActivity,
      closeTime: settingsCloseTime || "22:00",
    }));
    setSettingsNotice("تم حفظ هوية المحل وبياناته الأساسية.");
    showCompletionSignal("تم حفظ الإعدادات", cleanName);
  };

  const handleSaveSecurityPins = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedOwner = settingsOwnerPinInput.trim();
    const trimmedCashier = settingsCashierPinInput.trim();

    if (trimmedOwner && !/^\d{4,8}$/.test(trimmedOwner)) {
      setSettingsNotice("رمز المالك يجب أن يكون من 4 إلى 8 أرقام.");
      return;
    }
    if (session.cashierPinEnabled && !/^\d{4,8}$/.test(trimmedCashier)) {
      setSettingsNotice(
        "رمز الكاشير يجب أن يكون من 4 إلى 8 أرقام عند تفعيله."
      );
      return;
    }

    setSession((prev) => ({
      ...prev,
      ownerPin: trimmedOwner || prev.ownerPin,
      cashierPin: /^\d{4,8}$/.test(trimmedCashier)
        ? trimmedCashier
        : prev.cashierPin,
    }));
    setSettingsOwnerPinInput("");
    setSettingsNotice("تم تحديث رموز الدخول (المالك / الكاشير) بنجاح.");
    showCompletionSignal("تم تحديث الرموز", "تم حفظ رموز الدخول الآمنة");
  };

  const handleAddSettingsWallet = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = settingsNewWalletName.trim();
    if (!clean) return;
    if (!wallets.includes(clean)) {
      setWallets((prev) => [...prev, clean]);
    }
    setSelectedWallet(clean);
    setExpChannel(clean);
    setDebtActionWallet(clean);
    setSettingsNewWalletName("");
    setSettingsNotice(`تمت إضافة المحفظة "${clean}" إلى قنوات الدفع.`);
  };

  const handleRemoveWallet = (walletName: string) => {
    if (wallets.length <= 1) {
      setSettingsNotice("يجب الإبقاء على محفظة واحدة على الأقل.");
      return;
    }
    const next = wallets.filter((w) => w !== walletName);
    setWallets(next);
    if (selectedWallet === walletName) setSelectedWallet(next[0]);
    if (expChannel === walletName) setExpChannel(next[0]);
    if (debtActionWallet === walletName) setDebtActionWallet(next[0]);
    setSettingsNotice(`تمت إزالة المحفظة "${walletName}".`);
  };

  const handleResetTrialWindow = () => {
    const now = Date.now();
    setSession((prev) => ({
      ...prev,
      trialStartedAt: now,
      lastSeenAt: now,
      clockTampered: false,
    }));
    setSettingsNotice("تمت إعادة ضبط عداد التجربة (30 يوماً) من الآن.");
    showCompletionSignal("تمت إعادة ضبط التجربة", "30 يوماً كاملة");
  };

  const handleExportBackupJson = () => {
    try {
      const activeData = {
        products,
        customers,
        supplierBills,
        expenses,
        invoices,
        wallets,
        debtCollectionsYer,
        debtCollectionsSar,
        internalTransfers,
        sarToYerRate,
      };
      const quarantined = quarantineLegacyCurrencies(activeData);
      const savedArchives = parseLegacyCurrencyArchives(
        JSON.parse(localStorage.getItem(LEGACY_CURRENCY_ARCHIVE_KEY) || "[]")
      );
      const archiveCandidates = [
        ...savedArchives,
        ...(quarantined.hasLegacyCurrencyData ? [quarantined.archive] : []),
      ];
      const legacyCurrencyArchives = Array.from(
        new Map(archiveCandidates.map((archive) => [JSON.stringify(archive), archive])).values()
      );
      const bundle = {
        app: "daftar-al-mahall",
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        store: {
          storeName: session.storeName,
          governorate: session.governorate,
          district: session.district,
          activity: session.activity,
          closeTime: session.closeTime,
        },
        data: quarantined.data,
        legacyCurrencyArchives,
      };
      const jsonStr = JSON.stringify(bundle, null, 2);
      const fileBlob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
      const fileUrl = URL.createObjectURL(fileBlob);
      const link = document.createElement("a");
      const dateStamp = new Date().toISOString().replace(/[:.]/g, "-");
      link.href = fileUrl;
      link.download = `daftar-al-mahall-backup-${dateStamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(fileUrl), 1000);

      setBackupImportText(jsonStr);
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(jsonStr).catch(() => {});
      }
      setSettingsNotice("تم تنزيل ملف النسخة الاحتياطية JSON. احتفظ به خارج الهاتف ولا تعتمد على وجوده داخل التطبيق فقط.");
      showCompletionSignal("تم تنزيل النسخة الاحتياطية", "احتفظ بالملف في مكان آمن");
    } catch {
      setSettingsNotice("تعذر إنشاء ملف النسخة الاحتياطية. تحقق من مساحة الجهاز ثم حاول مجدداً.");
    }
  };

  const handleImportBackupJson = (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupImportText.trim()) {
      setSettingsNotice("الصق بيانات النسخة الاحتياطية بصيغة JSON أولاً.");
      return;
    }
    try {
      const parsed = JSON.parse(backupImportText) as {
        app?: string;
        schemaVersion?: number;
        data?: Partial<PersistedStoreData>;
      };
      if (parsed.app && parsed.app !== "daftar-al-mahall") {
        setSettingsNotice("هذا الملف ليس نسخة احتياطية من دفتر المحل الذكي.");
        return;
      }
      if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
        setSettingsNotice("إصدار ملف النسخة غير مدعوم في هذا الإصدار من التطبيق.");
        return;
      }
      const rawPayload = parsed.data ?? (parsed as Partial<PersistedStoreData>);
      const quarantined = quarantineLegacyCurrencies(rawPayload);
      const payload = quarantined.data as Partial<PersistedStoreData>;
      const incomingArchives = parseLegacyCurrencyArchives(
        (parsed as { legacyCurrencyArchives?: unknown }).legacyCurrencyArchives
      );
      const savedArchives = parseLegacyCurrencyArchives(
        JSON.parse(localStorage.getItem(LEGACY_CURRENCY_ARCHIVE_KEY) || "[]")
      );
      const archiveCandidates = [
        ...savedArchives,
        ...incomingArchives,
        ...(quarantined.hasLegacyCurrencyData ? [quarantined.archive] : []),
      ];
      const nextArchives = Array.from(
        new Map(archiveCandidates.map((archive) => [JSON.stringify(archive), archive])).values()
      );

      const isRecord = (value: unknown): value is Record<string, unknown> =>
        value !== null && typeof value === "object" && !Array.isArray(value);
      const isRecordArray = (value: unknown): value is Array<Record<string, unknown>> =>
        Array.isArray(value) && value.every(isRecord);
      const hasUniqueStringIds = (items: Array<Record<string, unknown>>) => {
        const ids = items.map((item) => item.id);
        return ids.every((id) => typeof id === "string" && id.trim().length > 0) &&
          new Set(ids).size === ids.length;
      };
      const validNonNegativeMoney = (value: unknown) =>
        typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

      if (
        !isRecordArray(payload.products) ||
        !hasUniqueStringIds(payload.products) ||
        !payload.products.every((item) =>
          typeof item.name === "string" &&
          item.name.trim().length > 0 &&
          validNonNegativeMoney(item.unitCostYer) &&
          validNonNegativeMoney(item.unitPriceYer) &&
          validNonNegativeMoney(item.stockUnits)
        ) ||
        !isRecordArray(payload.customers) ||
        !hasUniqueStringIds(payload.customers) ||
        !payload.customers.every((item) =>
          typeof item.name === "string" &&
          item.name.trim().length > 0 &&
          validNonNegativeMoney(item.balanceYer)
        )
      ) {
        setSettingsNotice("النسخة غير مكتملة أو تحتوي على أصناف أو عملاء ببيانات غير صالحة أو معرفات مكررة. لم يتم تغيير بيانات المحل.");
        return;
      }

      const optionalCollections: Array<[unknown, string]> = [
        [payload.supplierBills, "فواتير الموردين"],
        [payload.expenses, "المصروفات"],
        [payload.invoices, "الفواتير"],
      ];
      for (const [value, label] of optionalCollections) {
        if (value !== undefined && (!isRecordArray(value) || !hasUniqueStringIds(value))) {
          setSettingsNotice(`بيانات ${label} غير صالحة أو تحتوي على معرفات مفقودة/مكررة. لم يتم تغيير بيانات المحل.`);
          return;
        }
      }

      if (
        payload.invoices !== undefined &&
        !payload.invoices.every((invoice) => {
          const rawInvoice: unknown = invoice;
          if (!isRecord(rawInvoice)) return false;
          return (
            Array.isArray(rawInvoice.lines) &&
            rawInvoice.lines.every((line) => isRecord(line)) &&
            validNonNegativeMoney(rawInvoice.total) &&
            validNonNegativeMoney(rawInvoice.paid) &&
            validNonNegativeMoney(rawInvoice.due)
          );
        })
      ) {
        setSettingsNotice("توجد فاتورة أو تفاصيل أصناف غير صالحة في النسخة. لم يتم تغيير بيانات المحل.");
        return;
      }
      if (
        payload.wallets !== undefined &&
        (!Array.isArray(payload.wallets) ||
          !payload.wallets.every((item) => typeof item === "string" && item.trim().length > 0) ||
          new Set(payload.wallets).size !== payload.wallets.length)
      ) {
        setSettingsNotice("قائمة قنوات الدفع في النسخة غير صالحة أو تحتوي على أسماء مكررة. لم يتم تغيير البيانات.");
        return;
      }
      if (
        payload.debtCollectionsYer !== undefined &&
        !validNonNegativeMoney(payload.debtCollectionsYer)
      ) {
        setSettingsNotice("قيمة تحصيلات الريال اليمني غير صالحة. لم يتم تغيير البيانات.");
        return;
      }

      // Prepare and persist the full replacement before changing React state.
      // localStorage writes are atomic per key: write the additive archive first,
      // then the complete active dataset. If the second write fails, the old
      // active dataset remains intact (the extra archive is harmless and safe).
      const restoredData: PersistedStoreData = {
        products: payload.products as ProductItem[],
        customers: payload.customers as CustomerDebt[],
        supplierBills: (payload.supplierBills ?? []) as SupplierBillRecord[],
        expenses: (payload.expenses ?? []) as ExpenseEntry[],
        invoices: (payload.invoices ?? []) as InvoiceRecord[],
        wallets: payload.wallets && payload.wallets.length > 0 ? payload.wallets : DEFAULT_WALLETS,
        debtCollectionsYer: payload.debtCollectionsYer ?? 0,
        debtCollectionsSar: 0,
        internalTransfers: [],
        sarToYerRate: DEFAULT_SAR_TO_YER_RATE,
      };
      const serializedArchives = JSON.stringify(nextArchives);
      const serializedData = JSON.stringify(restoredData);
      if (serializedArchives.length > 10_000_000 || serializedData.length > 20_000_000) {
        setSettingsNotice("حجم النسخة كبير جداً للاستيراد الآمن. لم يتم تغيير بيانات المحل.");
        return;
      }
      localStorage.setItem(LEGACY_CURRENCY_ARCHIVE_KEY, serializedArchives);
      localStorage.setItem(DATA_KEY, serializedData);

      setProducts(restoredData.products);
      setCustomers(restoredData.customers);
      setSupplierBills(restoredData.supplierBills);
      setExpenses(restoredData.expenses);
      setInvoices(restoredData.invoices);
      setWallets(restoredData.wallets);
      setDebtCollectionsYer(restoredData.debtCollectionsYer);
      setDebtCollectionsSar(0);
      setInternalTransfers([]);
      setSarToYerRate(DEFAULT_SAR_TO_YER_RATE);
      setTransferRate(DEFAULT_SAR_TO_YER_RATE);

      setSettingsNotice(
        quarantined.hasLegacyCurrencyData || incomingArchives.length > 0
          ? "تم استيراد بيانات المحل. حُفظت سجلات العملات القديمة في أرشيف منفصل ولم تُضف إلى أرصدة الريال اليمني."
          : "تم استيراد البيانات بعد التحقق من بنيتها. راجع الأصناف والعملاء والفواتير للتأكد من سلامتها."
      );
      showCompletionSignal("تم استيراد البيانات", "تم تحديث سجلات المحل");
    } catch (error) {
      setSettingsNotice(
        error instanceof SyntaxError
          ? "تعذر قراءة JSON؛ تأكد من صحة النص المنسوخ. لم يتم استبدال بيانات المحل."
          : "تعذر حفظ النسخة على الجهاز أو اكتُشفت بيانات غير صالحة. لم يتم استبدال بيانات المحل."
      );
    }
  };

    const resolveModeForProduct = (
    product: ProductItem,
    requested?: ItemUnitOption
  ): ItemUnitOption => {
    const candidate = requested ?? defaultSaleType;
    const isWeightMode =
      candidate === "kg" ||
      candidate === "half_kg" ||
      candidate === "quarter_kg";
    if (isWeightMode && !product.weightEnabled) {
      return "unit";
    }
    return candidate;
  };

  const addProductToCart = (
    product: ProductItem,
    forcedMode?: ItemUnitOption
  ) => {
    const mode = resolveModeForProduct(product, forcedMode);
    setPostCompleteInvoice(null);

    const kgVal = product.kgPriceYer || product.unitPriceYer;
    const halfKgVal = product.halfKgPriceYer || Math.round(kgVal / 2);
    const quarterKgVal = product.quarterKgPriceYer || Math.round(kgVal / 4);

    setCarts((prev) => {
      const next = prev.map((c) => [...c]);
      const target = next[activeCartIndex] ?? [];
      const existingIdx = target.findIndex(
        (l) => l.productId === product.id && l.saleMode === mode
      );
      if (existingIdx >= 0) {
        target[existingIdx] = {
          ...target[existingIdx],
          qty: target[existingIdx].qty + 1,
        };
      } else {
        target.push({
          productId: product.id,
          name: product.name,
          saleMode: mode,
          qty: 1,
          unitPriceYer: product.unitPriceYer,
          cartonPriceYer: product.cartonPriceYer,
          kgPriceYer: kgVal,
          halfKgPriceYer: halfKgVal,
          quarterKgPriceYer: quarterKgVal,
          unitCostYer: product.unitCostYer,
          unitsPerCarton: Math.max(1, product.unitsPerCarton),
        });
      }
      next[activeCartIndex] = target;
      return next;
    });

    setPosNotice(
      `تمت إضافة "${product.name}" (${getSaleOptionLabel(mode)}) إلى السلة ${
        activeCartIndex + 1
      }.`
    );
  };

  const handleTopBarQuickSell = (product: ProductItem) => {
    const mode = resolveModeForProduct(product, defaultSaleType);
    const kgVal = product.kgPriceYer || product.unitPriceYer;
    const halfKgVal = product.halfKgPriceYer || Math.round(kgVal / 2);
    const quarterKgVal = product.quarterKgPriceYer || Math.round(kgVal / 4);

    const lineDraft: CartLine = {
      productId: product.id,
      name: product.name,
      saleMode: mode,
      qty: 1,
      unitPriceYer: product.unitPriceYer,
      cartonPriceYer: product.cartonPriceYer,
      kgPriceYer: kgVal,
      halfKgPriceYer: halfKgVal,
      quarterKgPriceYer: quarterKgVal,
      unitCostYer: product.unitCostYer,
      unitsPerCarton: Math.max(1, product.unitsPerCarton),
    };

    const priceYer = getLineUnitPriceYer(lineDraft);
    const stockDelta = getStockUnitsMultiplier(
      mode,
      Math.max(1, product.unitsPerCarton)
    );
    if (product.stockUnits < stockDelta) {
      setPosNotice(`المخزون غير كافٍ للصنف "${product.name}". حدّث المخزون قبل البيع.`);
      return;
    }
    const costYer = Math.round(product.unitCostYer * stockDelta);
    const profitYer = priceYer - costYer;
    const displayPrice = convertYerToDisplay(priceYer);

    setProducts((prev) =>
      prev.map((p) =>
        p.id === product.id
          ? { ...p, stockUnits: Math.max(0, p.stockUnits - stockDelta) }
          : p
      )
    );

    const invoice: InvoiceRecord = {
      id: `INV-${Math.floor(1000 + Math.random() * 9000)}`,
      customerName: "زبون نقدي",
      customerPhone: "",
      activity: session.activity,
      currency: saleCurrency,
      settlementType: "نقد",
      paymentMethodLabel: selectedWallet,
      subtotal: displayPrice,
      discount: 0,
      total: displayPrice,
      paid: displayPrice,
      due: 0,
      costYer,
      profitYer,
      createdAt: `اليوم ${nowLabel()}`,
      lines: [lineDraft],
    };

    setInvoices((prev) => [invoice, ...prev]);
    setSelectedInvoice(invoice);
    if (isOwner || session.cashierPermissions.showPrintPromptAfterSale) {
      setPostCompleteInvoice(invoice);
    }
    showCompletionSignal(
      "تم البيع",
      `${product.name} (${getSaleOptionLabel(mode)}) • ${formatMoney(
        displayPrice,
        saleCurrency
      )} • ${selectedWallet}`
    );
  };

  const handleAddToTopSelling = () => {
    if (!topPickerProductId) return;
    if (topSellingProducts.length >= MAX_TOP_SELLING) {
      setPosNotice(
        `الحد الأقصى في شريط الأكثر مبيعاً هو ${MAX_TOP_SELLING} منتجات.`
      );
      return;
    }
    setProducts((prev) =>
      prev.map((p) =>
        p.id === topPickerProductId ? { ...p, topSelling: true } : p
      )
    );
    setTopPickerProductId("");
  };

  const handleRemoveFromTopSelling = (productId: string) => {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, topSelling: false } : p))
    );
  };

  const handleChangeCartLineMode = (
    lineIndex: number,
    nextMode: ItemUnitOption
  ) => {
    setCarts((prev) => {
      const next = prev.map((c) => [...c]);
      const target = next[activeCartIndex] ?? [];
      const row = target[lineIndex];
      if (!row) return prev;
      target[lineIndex] = { ...row, saleMode: nextMode };
      next[activeCartIndex] = target;
      return next;
    });
  };

  const handleChangeCartLineQty = (lineIndex: number, nextQty: number) => {
    const cleanQty = Math.max(1, Math.round(nextQty) || 1);
    setCarts((prev) => {
      const next = prev.map((c) => [...c]);
      const target = next[activeCartIndex] ?? [];
      const row = target[lineIndex];
      if (!row) return prev;
      target[lineIndex] = { ...row, qty: cleanQty };
      next[activeCartIndex] = target;
      return next;
    });
  };

  const removeCartLine = (index: number) => {
    setCarts((prev) => {
      const next = prev.map((c) => [...c]);
      next[activeCartIndex] = (next[activeCartIndex] ?? []).filter(
        (_, i) => i !== index
      );
      return next;
    });
  };

  const processBarcodeValue = (rawValue: string): boolean => {
    const code = rawValue.trim();
    if (!code) return false;

    const byCarton = products.find((p) => p.cartonBarcode === code);
    if (byCarton) {
      addProductToCart(byCarton, "carton");
      return true;
    }

    const byUnit = products.find((p) => p.unitBarcode === code);
    if (byUnit) {
      addProductToCart(byUnit, "unit");
      return true;
    }

    const byName = products.find((p) =>
      p.name.toLowerCase().includes(code.toLowerCase())
    );
    if (byName) {
      addProductToCart(byName, defaultSaleType);
      return true;
    }

    setPosNotice(`لم يتم العثور على باركود أو صنف مطابق لـ "${code}".`);
    return false;
  };

  const handleBarcodeScan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;
    processBarcodeValue(barcodeInput);
    setBarcodeInput("");
    if (scannerModeEnabled) {
      setTimeout(() => barcodeInputRef.current?.focus(), 0);
    }
  };

  const applyScannedCodeToStockForm = (code: string) => {
    const clean = code.trim();
    if (!clean) return;
    if (cameraTargetField === "carton") {
      setNewProdCartonBc(clean);
      setStockNotice(`تم التقاط باركود الكرتون: ${clean}`);
    } else if (cameraTargetField === "unit") {
      setNewProdUnitBc(clean);
      setStockNotice(`تم التقاط باركود الحبة: ${clean}`);
    } else if (!newProdCartonBc.trim()) {
      setNewProdCartonBc(clean);
      setStockNotice(`تم التقاط باركود الكرتون: ${clean}`);
    } else {
      setNewProdUnitBc(clean);
      setStockNotice(`تم التقاط باركود الحبة: ${clean}`);
    }
  };

  useEffect(() => {
    if (!session.isAuthenticated || !scannerModeEnabled) {
      return;
    }
    if (activeTab !== "pos" && activeTab !== "stock") {
      return;
    }

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (pinModalOpen || cameraModalOpen) return;
      const target = e.target as HTMLElement | null;
      const isStockBarcodeField =
        target === stockCartonBarcodeRef.current ||
        target === stockUnitBarcodeRef.current;

      const isTypingElsewhere =
        target &&
        target !== barcodeInputRef.current &&
        !isStockBarcodeField &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isTypingElsewhere) return;

      const now = Date.now();
      const elapsed = now - fastScanBufferRef.current.lastTime;
      if (elapsed > 140) {
        fastScanBufferRef.current.code = "";
      }
      fastScanBufferRef.current.lastTime = now;

      if (e.key === "Enter") {
        const scanned = fastScanBufferRef.current.code.trim();
        fastScanBufferRef.current.code = "";
        if (scanned.length >= 3 && target !== barcodeInputRef.current) {
          if (activeTab === "stock") {
            e.preventDefault();
            if (target === stockUnitBarcodeRef.current) {
              setNewProdUnitBc(scanned);
            } else {
              setNewProdCartonBc(scanned);
            }
            setStockNotice(`تم إدخال الباركود عبر القارئ: ${scanned}`);
          } else if (activeTab === "pos") {
            e.preventDefault();
            processBarcodeValue(scanned);
            setBarcodeInput("");
          }
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        fastScanBufferRef.current.code += e.key;
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  });

  useEffect(() => {
    let cancelled = false;
    let rafId: number | null = null;
    scannedOnceRef.current = false;

    const startAutoCameraScan = async () => {
      if (!cameraModalOpen) return;
      setCameraStatusText("جاري تشغيل الكاميرا للمسح التلقائي...");

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatusText(
          "الكاميرا غير مدعومة في هذا المتصفح. يمكنك كتابة الباركود يدوياً أو استخدام القارئ الخارجي."
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        setCameraStatusText(
          "الكاميرا جاهزة — وجّهها نحو الباركود ليُلتقط تلقائياً."
        );

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new () => {
              detect: (
                source: HTMLVideoElement
              ) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;

        if (DetectorCtor && videoRef.current) {
          const detector = new DetectorCtor();

          const scanLoop = async () => {
            if (cancelled || scannedOnceRef.current) return;
            const videoEl = videoRef.current;
            if (videoEl && videoEl.readyState >= 2) {
              try {
                const codes = await detector.detect(videoEl);
                const found = codes.find(
                  (c) => c.rawValue && c.rawValue.trim()
                );
                if (found?.rawValue && !scannedOnceRef.current) {
                  scannedOnceRef.current = true;
                  const detectedCode = found.rawValue.trim();
                  if (cameraTargetField) {
                    applyScannedCodeToStockForm(detectedCode);
                  } else {
                    processBarcodeValue(detectedCode);
                  }
                  setCameraModalOpen(false);
                  setCameraTargetField(null);
                  return;
                }
              } catch {
                // استمرار المحاولة التلقائية
              }
            }
            rafId = requestAnimationFrame(scanLoop);
          };

          rafId = requestAnimationFrame(scanLoop);
        }
      } catch {
        if (!cancelled) {
          setCameraStatusText(
            "تعذر فتح الكاميرا أو لم يُمنح الإذن. تأكد من صلاحية الكاميرا في المتصفح."
          );
        }
      }
    };

    startAutoCameraScan();

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [cameraModalOpen, cameraTargetField]);

  const handleAddCustomerForCredit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) return;
    const created: CustomerDebt = {
      id: `c-${Date.now()}`,
      name: newCustName.trim(),
      phone: newCustPhone.trim() || "770000000",
      balanceYer: 0,
      balanceSar: 0,
      lastUpdated: nowLabel(),
      movements: [],
    };
    setCustomers((prev) => [created, ...prev]);
    setSelectedCustomerId(created.id);
    setNewCustName("");
    setNewCustPhone("");
    setPosNotice(`تمت إضافة العميل "${created.name}" واختياره للبيع الآجل.`);
  };

  const handleCreateDebtCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!debtNewName.trim()) {
      setDebtNotice("يرجى إدخال اسم العميل.");
      return;
    }
    const cleanOpening = Math.max(
      0,
      Math.round(Number(debtNewOpeningAmount) || 0)
    );
    const created: CustomerDebt = {
      id: `c-${Date.now()}`,
      name: debtNewName.trim(),
      phone: debtNewPhone.trim() || "770000000",
      balanceYer: debtNewCurrency === "YER" ? cleanOpening : 0,
      balanceSar: debtNewCurrency === "SAR" ? cleanOpening : 0,
      lastUpdated: `اليوم ${nowLabel()}`,
      movements:
        cleanOpening > 0
          ? [
              {
                id: `m-${Date.now()}`,
                type: "إضافة دين",
                currency: debtNewCurrency,
                amount: cleanOpening,
                note: "رصيد افتتاحي مستقل",
                dateLabel: `اليوم ${nowLabel()}`,
              },
            ]
          : [],
    };
    setCustomers((prev) => [created, ...prev]);
    setSelectedCustomerId(created.id);
    setDebtNewName("");
    setDebtNewPhone("");
    setDebtNewOpeningAmount(0);
    setDebtNotice(`تمت إضافة العميل "${created.name}" بنجاح.`);
  };

  const handleSubmitDebtMovement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDebtCustomerId) return;
    const target = customers.find((c) => c.id === activeDebtCustomerId);
    if (!target) return;

    const cleanAmount = Math.max(0, Math.round(Number(debtActionAmount) || 0));
    if (cleanAmount <= 0) {
      setDebtNotice("أدخل مبلغاً صحيحاً أكبر من صفر.");
      return;
    }

    const currentCurrencyBalance =
      debtActionCurrency === "SAR" ? target.balanceSar : target.balanceYer;

    if (debtActionMode === "سداد") {
      if (cleanAmount > currentCurrencyBalance) {
        setDebtNotice(
          `مبلغ السداد أكبر من الرصيد المستحق بهذه العملة (${formatMoney(
            currentCurrencyBalance,
            debtActionCurrency
          )}).`
        );
        return;
      }

      const nextBalance = Math.max(0, currentCurrencyBalance - cleanAmount);
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === target.id
            ? {
                ...c,
                balanceYer:
                  debtActionCurrency === "YER" ? nextBalance : c.balanceYer,
                balanceSar:
                  debtActionCurrency === "SAR" ? nextBalance : c.balanceSar,
                lastUpdated: `اليوم ${nowLabel()}`,
                movements: [
                  {
                    id: `m-${Date.now()}`,
                    type: "سداد",
                    currency: debtActionCurrency,
                    amount: cleanAmount,
                    note:
                      debtActionNote.trim() ||
                      `تحصيل سداد عبر ${debtActionWallet}`,
                    dateLabel: `اليوم ${nowLabel()}`,
                  },
                  ...(c.movements ?? []),
                ],
              }
            : c
        )
      );

      if (debtActionCurrency === "SAR") {
        setDebtCollectionsSar((prev) => prev + cleanAmount);
      } else {
        setDebtCollectionsYer((prev) => prev + cleanAmount);
      }

      showCompletionSignal(
        "تم تسجيل السداد",
        `${target.name} • ${formatMoney(cleanAmount, debtActionCurrency)} • ${debtActionWallet}`
      );
      setDebtNotice(
        `تم تسجيل سداد ${formatMoney(cleanAmount, debtActionCurrency)} من "${
          target.name
        }" والرصيد المتبقي بهذه العملة ${formatMoney(
          nextBalance,
          debtActionCurrency
        )}.`
      );
    } else {
      const nextBalance = currentCurrencyBalance + cleanAmount;
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === target.id
            ? {
                ...c,
                balanceYer:
                  debtActionCurrency === "YER" ? nextBalance : c.balanceYer,
                balanceSar:
                  debtActionCurrency === "SAR" ? nextBalance : c.balanceSar,
                lastUpdated: `اليوم ${nowLabel()}`,
                movements: [
                  {
                    id: `m-${Date.now()}`,
                    type: "إضافة دين",
                    currency: debtActionCurrency,
                    amount: cleanAmount,
                    note: debtActionNote.trim() || "قيد ذمة إضافية",
                    dateLabel: `اليوم ${nowLabel()}`,
                  },
                  ...(c.movements ?? []),
                ],
              }
            : c
        )
      );

      showCompletionSignal(
        "تمت إضافة الدين",
        `${target.name} • +${formatMoney(cleanAmount, debtActionCurrency)}`
      );
      setDebtNotice(
        `تمت إضافة ${formatMoney(cleanAmount, debtActionCurrency)} على حساب "${
          target.name
        }" ليصبح الرصيد بهذه العملة ${formatMoney(
          nextBalance,
          debtActionCurrency
        )}.`
      );
    }

    setDebtActionAmount(0);
    setDebtActionNote("");
    setActiveDebtCustomerId(null);
  };

  const handleCompleteSale = () => {
    if (currentCart.length === 0) {
      setPosNotice("السلة فارغة؛ امسح باركود أو أضف صنفاً أولاً.");
      return;
    }

    const activeWalletName = customWalletInput.trim() || selectedWallet;
    if (customWalletInput.trim() && !wallets.includes(activeWalletName)) {
      setWallets((prev) => [...prev, activeWalletName]);
      setSelectedWallet(activeWalletName);
      setCustomWalletInput("");
    }

    const customer = customers.find((c) => c.id === selectedCustomerId);
    const hasOutstandingDebt = cartSummary.dueDisplay > 0;
    if (hasOutstandingDebt && !customer) {
      setPosNotice(
        "يوجد مبلغ متبقٍ على الفاتورة. اختر العميل حتى يُسجّل الدين على حسابه."
      );
      return;
    }
    if (
      hasOutstandingDebt &&
      !isOwner &&
      !session.cashierPermissions.allowCreditSale
    ) {
      setPosNotice("صلاحية البيع الآجل غير مفعّلة لهذا الكاشير.");
      return;
    }

    const requiredStock = new Map<string, number>();
    for (const line of currentCart) {
      const multiplier = getStockUnitsMultiplier(line.saleMode, line.unitsPerCarton);
      requiredStock.set(
        line.productId,
        (requiredStock.get(line.productId) ?? 0) + line.qty * multiplier
      );
    }
    const insufficientProduct = products.find(
      (product) => (requiredStock.get(product.id) ?? 0) > product.stockUnits
    );
    if (insufficientProduct) {
      setPosNotice(
        `المخزون غير كافٍ للصنف "${insufficientProduct.name}". حدّث المخزون قبل إتمام البيع.`
      );
      return;
    }

    setProducts((prev) =>
      prev.map((prod) => {
        const usedUnits = currentCart
          .filter((l) => l.productId === prod.id)
          .reduce((s, l) => {
            const mult = getStockUnitsMultiplier(
              l.saleMode,
              l.unitsPerCarton
            );
            return s + l.qty * mult;
          }, 0);
        if (usedUnits <= 0) return prod;
        return {
          ...prod,
          stockUnits: Math.max(0, prod.stockUnits - usedUnits),
        };
      })
    );

    if (customer && cartSummary.dueDisplay > 0) {
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === customer.id
            ? {
                ...c,
                balanceYer:
                  saleCurrency === "YER"
                    ? Math.round(c.balanceYer + cartSummary.dueDisplay)
                    : c.balanceYer,
                balanceSar:
                  saleCurrency === "SAR"
                    ? Math.round(c.balanceSar + cartSummary.dueDisplay)
                    : c.balanceSar,
                lastUpdated: `اليوم ${nowLabel()}`,
                movements: [
                  {
                    id: `m-${Date.now()}`,
                    type: "إضافة دين",
                    currency: saleCurrency,
                    amount: cartSummary.dueDisplay,
                    note: "متبقي فاتورة آجلة",
                    dateLabel: `اليوم ${nowLabel()}`,
                  },
                  ...(c.movements ?? []),
                ],
              }
            : c
        )
      );
    }

    const paymentLabel =
      settlementType === "نقد"
        ? cartSummary.dueDisplay > 0
          ? `${activeWalletName} (مدفوع ${formatMoney(
              cartSummary.paidDisplay,
              saleCurrency
            )} / باقي آجل ${formatMoney(cartSummary.dueDisplay, saleCurrency)})`
          : activeWalletName
        : cartSummary.paidDisplay > 0
          ? `آجل — ${customer ? customer.name : ""} (مدفوع ${activeWalletName}: ${formatMoney(
              cartSummary.paidDisplay,
              saleCurrency
            )} / متبقي: ${formatMoney(cartSummary.dueDisplay, saleCurrency)})`
          : `آجل — ${customer ? customer.name : ""}`;

    const invoice: InvoiceRecord = {
      id: `INV-${Math.floor(1000 + Math.random() * 9000)}`,
      customerName:
        cartSummary.dueDisplay > 0 && customer
          ? customer.name
          : "زبون نقدي",
      customerPhone: cartSummary.dueDisplay > 0 && customer ? customer.phone : "",
      activity: session.activity,
      currency: saleCurrency,
      settlementType,
      paymentMethodLabel: paymentLabel,
      subtotal: cartSummary.subtotalDisplay,
      discount: cartSummary.cleanDiscountDisplay,
      total: cartSummary.totalDisplay,
      paid: cartSummary.paidDisplay,
      due: cartSummary.dueDisplay,
      costYer: cartSummary.totalCostYer,
      profitYer: cartSummary.profitYer,
      createdAt: `اليوم ${nowLabel()}`,
      lines: [...currentCart],
    };

    setInvoices((prev) => [invoice, ...prev]);
    setSelectedInvoice(invoice);
    if (isOwner || session.cashierPermissions.showPrintPromptAfterSale) {
      setPostCompleteInvoice(invoice);
    }
    setCarts((prev) => {
      const next = prev.map((c) => [...c]);
      next[activeCartIndex] = [];
      return next;
    });
    setDiscountInput(0);
    setPaidAmountInput(0);
    setPosNotice(null);
    showCompletionSignal(
      cartSummary.dueDisplay === 0
        ? "تم السداد / تم البيع"
        : "تم البيع / قُيّد المتبقي آجل",
      `${invoice.id} • الصافي ${formatMoney(
        invoice.total,
        invoice.currency
      )} • المدفوع ${formatMoney(invoice.paid, invoice.currency)}`
    );
  };

  const handleDuplicateProduct = (prod: ProductItem) => {
    const copy: ProductItem = {
      ...prod,
      id: `p-${Date.now()}`,
      name: `${prod.name} (نسخة)`,
      cartonBarcode: `${prod.cartonBarcode}-C`,
      unitBarcode: `${prod.unitBarcode}-U`,
      topSelling: false,
    };
    setProducts((prev) => [copy, ...prev]);
    setStockNotice(`تم نسخ الصنف "${prod.name}".`);
  };

  const handleQuickRestock = (
    prod: ProductItem,
    _mode: "unit" | "carton" | "kg"
  ) => {
    setStockNotice(
      `تم إيقاف الزيادة السريعة لمخزون "${prod.name}" مؤقتاً؛ لأنها لا تسجل تكلفة الشراء أو حركة الصندوق. سنعيدها ضمن شاشة توريد مرتبطة بالفاتورة والتكلفة حتى لا تتأثر دقة الأرباح.`
    );
  };

  const handleAddProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProdName.trim()) {
      setStockNotice("يرجى إدخال اسم الصنف الأساسي.");
      return;
    }

    const basePrice = Math.max(0, Math.round(Number(newProdBasePrice) || 0));
    const perCarton = Math.max(
      1,
      Math.round(Number(newProdUnitsPerCarton) || 1)
    );

    const unitPriceYer =
      newProdBaseUnit === "unit"
        ? basePrice
        : Math.max(0, Math.round(basePrice / perCarton));

    const cartonPriceYer =
      newProdBaseUnit === "carton"
        ? basePrice
        : Math.max(
            0,
            Math.round(Number(newProdCartonPrice) || unitPriceYer * perCarton)
          );

    const cleanKg = newProdWeightEnabled
      ? Math.max(0, Math.round(Number(newProdKgPrice) || basePrice))
      : 0;
    const cleanHalfKg = newProdWeightEnabled
      ? Math.max(0, Math.round(Number(newProdHalfKgPrice) || cleanKg / 2))
      : 0;
    const cleanQuarterKg = newProdWeightEnabled
      ? Math.max(0, Math.round(Number(newProdQuarterKgPrice) || cleanKg / 4))
      : 0;

    const customLabel =
      newProdCategoryTag.trim() ||
      newProdExtra.trim() ||
      (newProdWeightEnabled
        ? `وزن (${getSaleOptionLabel(newProdBaseUnit)} + كيلو/نص/ربع)`
        : `أساسي: ${getSaleOptionLabel(newProdBaseUnit)}`);

    const initialStock = Math.max(0, Number(newProdStockUnits) || 0);

    const item: ProductItem = {
      id: `p-${Date.now()}`,
      name: newProdName.trim(),
      activity: session.activity,
      extraField: customLabel,
      cartonBarcode:
        newProdCartonBc.trim() || `629${Date.now().toString().slice(-8)}1`,
      unitBarcode:
        newProdUnitBc.trim() || `629${Date.now().toString().slice(-8)}2`,
      unitsPerCarton: perCarton,
      unitCostYer: Math.max(0, Math.round(Number(newProdCost) || 0)),
      unitPriceYer,
      cartonPriceYer,
      weightEnabled: newProdWeightEnabled,
      kgPriceYer: cleanKg,
      halfKgPriceYer: cleanHalfKg,
      quarterKgPriceYer: cleanQuarterKg,
      stockUnits: initialStock,
      minStockUnits: Math.max(0, Math.round(Number(newProdMinStock) || 0)),
      topSelling: false,
    };

    setProducts((prev) => [item, ...prev]);
    setNewProdName("");
    setNewProdCategoryTag("");
    setNewProdExtra("");
    setNewProdCartonBc("");
    setNewProdUnitBc("");
    setNewProdWeightEnabled(false);
    setNewProdKgPrice(0);
    setNewProdHalfKgPrice(0);
    setNewProdQuarterKgPrice(0);
    setStockNotice(`تمت إضافة "${item.name}" إلى المخزون (${initialStock}).`);
    showCompletionSignal("تمت إضافة الصنف", `${item.name} • ${initialStock}`);
  };

  const handleAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = expTitle.trim();
    const cleanAmt = Number(expAmount);
    if (!cleanTitle || !isSafeMoneyAmount(cleanAmt)) {
      setExpNotice("أدخل بيان القيد ومبلغاً صحيحاً أكبر من صفر.");
      return;
    }

    const entry: ExpenseEntry = {
      id: `exp-${Date.now()}`,
      title: cleanTitle,
      category: expCategory,
      currency: expCurrency,
      amount: cleanAmt,
      channel: expChannel,
      note: expNote.trim() || undefined,
      dateLabel: `اليوم ${nowLabel()}`,
    };

    setExpenses((prev) => [entry, ...prev]);
    setExpTitle("");
    setExpAmount(0);
    setExpNote("");
    setExpNotice(
      `تم تسجيل "${entry.title}" (${entry.category}) بمبلغ ${formatMoney(
        entry.amount,
        entry.currency
      )} عبر ${entry.channel}.`
    );
    showCompletionSignal(
      entry.category === "سحب من المحل"
        ? "تم تسجيل السحب"
        : "تم تسجيل المصروف",
      `${entry.title} • ${formatMoney(entry.amount, entry.currency)} • ${
        entry.channel
      }`
    );
  };

  const handleDeleteExpense = (id: string) => {
    const removed = expenses.find((e) => e.id === id && !e.isVoided);
    if (!removed) return;
    const voidedAt = `اليوم ${nowLabel()}`;
    setExpenses((prev) => voidFinancialRecord(prev, id, voidedAt));
    setExpNotice(
      `تم إلغاء القيد "${removed.title}" مع الاحتفاظ به في السجل.`
    );
  };

  const handleAddSupplierBill = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSupplier = supSupplierName.trim();
    const cleanMerchant = supMerchantName.trim() || session.storeName;
    const cleanTaken = Number(supTakenAmount);
    const cleanPaid = Number(supPaidAmount);

    if (!cleanSupplier) {
      setSupNotice("يرجى إدخال اسم المورد.");
      return;
    }
    if (!isSafeMoneyAmount(cleanTaken)) {
      setSupNotice("أدخل إجمالي فاتورة صحيحاً كعدد صحيح موجب.");
      return;
    }
    if (!isSafeMoneyAmount(cleanPaid, true) || cleanPaid > cleanTaken) {
      setSupNotice("المبلغ المدفوع يجب أن يكون عدداً صحيحاً من صفر إلى إجمالي الفاتورة.");
      return;
    }

    const remainingDebt = Math.max(0, cleanTaken - cleanPaid);
    const record: SupplierBillRecord = {
      id: `SUP-${Math.floor(500 + Math.random() * 9000)}`,
      merchantName: cleanMerchant,
      supplierName: cleanSupplier,
      supplierPhone: supSupplierPhone.trim(),
      currency: supCurrency,
      takenAmount: cleanTaken,
      paidAmount: cleanPaid,
      debtAmount: remainingDebt,
      note: supNote.trim() || "فاتورة توريد بضاعة",
      createdAt: `اليوم ${nowLabel()}`,
    };

    setSupplierBills((prev) => [record, ...prev]);
    setSupSupplierName("");
    setSupSupplierPhone("");
    setSupTakenAmount(0);
    setSupPaidAmount(0);
    setSupNote("");
    setSupNotice(
      `تم تسجيل سجل المورد "${record.supplierName}" للتاجر "${
        record.merchantName
      }" — أخذ منه: ${formatMoney(
        record.takenAmount,
        record.currency
      )} | دين متبقي له: ${formatMoney(record.debtAmount, record.currency)}.`
    );
    showCompletionSignal(
      "تم حفظ فاتورة المورد",
      `${record.supplierName} • أخذ منه ${formatMoney(
        record.takenAmount,
        record.currency
      )} • دين ${formatMoney(record.debtAmount, record.currency)}`
    );
  };

  const handleUpdateSupplierRecord = (
    id: string,
    extraTaken: number,
    extraPaid: number
  ) => {
    const existingRecord = supplierBills.find((item) => item.id === id);
    if (!existingRecord || existingRecord.isVoided) {
      setSupNotice("هذا السجل ملغي ولا يمكن تعديله.");
      return;
    }
    const cleanTakenAdd = Number(extraTaken);
    const cleanPaidAdd = Number(extraPaid);
    if (
      !isSafeMoneyAmount(cleanTakenAdd, true) ||
      !isSafeMoneyAmount(cleanPaidAdd, true)
    ) {
      setSupNotice("المبالغ يجب أن تكون أعداداً صحيحة غير سالبة.");
      return;
    }
    if (cleanTakenAdd <= 0 && cleanPaidAdd <= 0) {
      setSupNotice("أدخل مبلغ توريد جديد أو مبلغ سداد للمورد.");
      return;
    }
    if (cleanPaidAdd > existingRecord.debtAmount + cleanTakenAdd) {
      setSupNotice("مبلغ السداد أكبر من الدين المتاح بعد احتساب التوريد الجديد.");
      return;
    }

    setSupplierBills((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextTaken = item.takenAmount + cleanTakenAdd;
        const nextPaid = Math.min(nextTaken, item.paidAmount + cleanPaidAdd);
        const nextDebt = Math.max(0, nextTaken - nextPaid);
        return {
          ...item,
          takenAmount: nextTaken,
          paidAmount: nextPaid,
          debtAmount: nextDebt,
          createdAt: `اليوم ${nowLabel()}`,
        };
      })
    );

    setSupplierExtraTakenAmount(0);
    setSupplierExtraPayAmount(0);
    setActiveSupplierPayId(null);
    setSupNotice("تم تحديث حساب المورد وكم أخذ منه وكم عنده له دين.");
    showCompletionSignal("تم تحديث حساب المورد", "تم تعديل المأخوذ والدين");
  };

  const handleDeleteSupplierBill = (id: string) => {
    const removed = supplierBills.find((s) => s.id === id && !s.isVoided);
    if (!removed) return;
    const voidedAt = `اليوم ${nowLabel()}`;
    setSupplierBills((prev) => voidFinancialRecord(prev, id, voidedAt));
    setActiveSupplierPayId((current) => (current === id ? null : current));
    setSupNotice(
      `تم إلغاء سجل المورد "${removed.supplierName}" مع الاحتفاظ به في السجل.`
    );
  };

  const supplierSummary = useMemo(() => {
    const activeSupplierBills = activeFinancialRecords(supplierBills);
    const takenYer = activeSupplierBills
      .filter((s) => s.currency === "YER")
      .reduce((sum, s) => sum + s.takenAmount, 0);
    const takenSar = activeSupplierBills
      .filter((s) => s.currency === "SAR")
      .reduce((sum, s) => sum + s.takenAmount, 0);
    const debtYer = activeSupplierBills
      .filter((s) => s.currency === "YER")
      .reduce((sum, s) => sum + s.debtAmount, 0);
    const debtSar = activeSupplierBills
      .filter((s) => s.currency === "SAR")
      .reduce((sum, s) => sum + s.debtAmount, 0);
    const paidYer = activeSupplierBills
      .filter((s) => s.currency === "YER")
      .reduce((sum, s) => sum + s.paidAmount, 0);
    const paidSar = activeSupplierBills
      .filter((s) => s.currency === "SAR")
      .reduce((sum, s) => sum + s.paidAmount, 0);

    return { takenYer, takenSar, debtYer, debtSar, paidYer, paidSar };
  }, [supplierBills]);

  const filteredSupplierBills = useMemo(() => {
    const q = supSearch.trim().toLowerCase();
    if (!q) return supplierBills;
    return supplierBills.filter(
      (s) =>
        s.merchantName.toLowerCase().includes(q) ||
        s.supplierName.toLowerCase().includes(q) ||
        s.supplierPhone.toLowerCase().includes(q) ||
        s.note.toLowerCase().includes(q)
    );
  }, [supplierBills, supSearch]);

  const expenseSummary = useMemo(() => {
    const activeExpenses = activeFinancialRecords(expenses);
    const operatingYer = activeExpenses
      .filter((e) => e.category === "مصروف تشغيلي" && e.currency === "YER")
      .reduce((s, e) => s + e.amount, 0);
    const operatingSar = activeExpenses
      .filter((e) => e.category === "مصروف تشغيلي" && e.currency === "SAR")
      .reduce((s, e) => s + e.amount, 0);

    const withdrawalsYer = activeExpenses
      .filter((e) => e.category === "سحب من المحل" && e.currency === "YER")
      .reduce((s, e) => s + e.amount, 0);
    const withdrawalsSar = activeExpenses
      .filter((e) => e.category === "سحب من المحل" && e.currency === "SAR")
      .reduce((s, e) => s + e.amount, 0);

    return {
      operatingYer,
      operatingSar,
      withdrawalsYer,
      withdrawalsSar,
    };
  }, [expenses]);

  const filteredExpenses = useMemo(() => {
    const q = expSearch.trim().toLowerCase();
    return expenses.filter((ex) => {
      if (expFilterKind !== "ALL" && ex.category !== expFilterKind) return false;
      if (expFilterCurrency !== "ALL" && ex.currency !== expFilterCurrency)
        return false;
      if (!q) return true;
      return (
        ex.title.toLowerCase().includes(q) ||
        ex.channel.toLowerCase().includes(q) ||
        (ex.note ?? "").toLowerCase().includes(q)
      );
    });
  }, [expenses, expFilterKind, expFilterCurrency, expSearch]);

  const normalizePhoneForLink = (phone: string) => {
    const digits = phone.replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("967")) return digits;
    return `967${digits.replace(/^0+/, "")}`;
  };

  const formatCustomerBalancesText = (cust: CustomerDebt) => {
    const parts: string[] = [];
    if (cust.balanceYer > 0) parts.push(formatMoney(cust.balanceYer, "YER"));
    if (cust.balanceSar > 0) parts.push(formatMoney(cust.balanceSar, "SAR"));
    if (parts.length === 0) return formatMoney(0, "YER");
    return parts.join(" و ");
  };

  const buildDebtMessageText = (cust: CustomerDebt) => {
    return `مرحباً ${cust.name}، نود تذكيركم بأن الرصيد المستحق عليكم لدى ${
      session.storeName
    } (${session.governorate}) هو ${formatCustomerBalancesText(
      cust
    )}. نأمل التكرم بالسداد في أقرب وقت، وشكراً لتعاملكم.`;
  };

  const buildWhatsappReminderUrl = (cust: CustomerDebt) => {
    const intlPhone = normalizePhoneForLink(cust.phone);
    return `https://wa.me/${intlPhone}?text=${encodeURIComponent(
      buildDebtMessageText(cust)
    )}`;
  };

  const buildSmsReminderUrl = (cust: CustomerDebt) => {
    const cleanPhone = cust.phone.replace(/\D/g, "");
    return `sms:${cleanPhone}?body=${encodeURIComponent(
      buildDebtMessageText(cust)
    )}`;
  };

  const filteredCustomers = useMemo(() => {
    const q = debtSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)
    );
  }, [customers, debtSearch]);

  const lowStockItems = useMemo(
    () => products.filter((p) => p.stockUnits <= p.minStockUnits),
    [products]
  );

  const visibleStockProducts = useMemo(() => {
    const base =
      stockFilter === "low"
        ? products.filter((p) => p.stockUnits <= p.minStockUnits)
        : products;
    const q = stockSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.extraField.toLowerCase().includes(q) ||
        p.cartonBarcode.toLowerCase().includes(q) ||
        p.unitBarcode.toLowerCase().includes(q)
    );
  }, [products, stockFilter, stockSearch]);

  const financialTotals = useMemo(() => {
    const yerSalesFromInvoices = invoices
      .filter((inv) => inv.currency === "YER")
      .reduce((s, inv) => s + inv.paid, 0);
    const sarSalesFromInvoices = invoices
      .filter((inv) => inv.currency === "SAR")
      .reduce((s, inv) => s + inv.paid, 0);

    const activeExpenses = activeFinancialRecords(expenses);
    const yerExpenses = activeExpenses
      .filter((ex) => ex.currency === "YER")
      .reduce((s, ex) => s + ex.amount, 0);
    const sarExpenses = activeExpenses
      .filter((ex) => ex.currency === "SAR")
      .reduce((s, ex) => s + ex.amount, 0);

    let transferNetYer = 0;
    let transferNetSar = 0;
    for (const tr of internalTransfers) {
      if (tr.direction === "SAR_TO_YER") {
        transferNetSar -= tr.sourceAmount;
        transferNetYer += tr.targetAmount;
      } else {
        transferNetYer -= tr.sourceAmount;
        transferNetSar += tr.targetAmount;
      }
    }

    const yerVault = Math.max(
      0,
      yerSalesFromInvoices +
        debtCollectionsYer -
        yerExpenses -
        supplierSummary.paidYer +
        transferNetYer
    );
    const sarVault = Math.max(
      0,
      sarSalesFromInvoices +
        debtCollectionsSar -
        sarExpenses -
        supplierSummary.paidSar +
        transferNetSar
    );

    const totalSalesYerAll = invoices.reduce((s, inv) => {
      const valYer =
        inv.currency === "SAR"
          ? inv.total * Math.max(1, sarToYerRate)
          : inv.total;
      return s + valYer;
    }, 0);

    const totalPaidSalesYerAll = invoices.reduce((s, inv) => {
      const valYer =
        inv.currency === "SAR"
          ? inv.paid * Math.max(1, sarToYerRate)
          : inv.paid;
      return s + valYer;
    }, 0);

    const collectionRatePct =
      totalSalesYerAll > 0
        ? Math.min(
            100,
            Math.round((totalPaidSalesYerAll / totalSalesYerAll) * 100)
          )
        : 100;

    const totalCostYer = invoices.reduce((s, inv) => s + inv.costYer, 0);
    const grossProfitYer = totalSalesYerAll - totalCostYer;
    const totalExpensesYerAll =
      yerExpenses + sarExpenses * Math.max(1, sarToYerRate);
    const totalOperatingExpensesYerAll =
      expenseSummary.operatingYer +
      expenseSummary.operatingSar * Math.max(1, sarToYerRate);
    const netProfitYer = grossProfitYer - totalOperatingExpensesYerAll;

    const totalReceivablesYer = customers.reduce((s, c) => s + c.balanceYer, 0);
    const totalReceivablesSar = customers.reduce((s, c) => s + c.balanceSar, 0);

    const productSalesMap = new Map<
      string,
      { name: string; qty: number; revenueYer: number }
    >();
    for (const inv of invoices) {
      for (const l of inv.lines) {
        const lineRevYer = getLineUnitPriceYer(l) * l.qty;
        const existing = productSalesMap.get(l.productId);
        if (existing) {
          existing.qty += l.qty;
          existing.revenueYer += lineRevYer;
        } else {
          productSalesMap.set(l.productId, {
            name: l.name,
            qty: l.qty,
            revenueYer: lineRevYer,
          });
        }
      }
    }

    const topProductsByRevenue = Array.from(productSalesMap.values())
      .sort((a, b) => b.revenueYer - a.revenueYer)
      .slice(0, 5);

    return {
      yerVault,
      sarVault,
      yerSalesFromInvoices,
      sarSalesFromInvoices,
      yerExpenses,
      sarExpenses,
      transferNetYer,
      transferNetSar,
      totalSalesYerAll,
      collectionRatePct,
      totalCostYer,
      grossProfitYer,
      totalExpensesYerAll,
      totalOperatingExpensesYerAll,
      netProfitYer,
      totalReceivablesYer,
      totalReceivablesSar,
      topProductsByRevenue,
    };
  }, [
    invoices,
    expenses,
    expenseSummary,
    supplierSummary,
    customers,
    debtCollectionsYer,
    debtCollectionsSar,
    internalTransfers,
    sarToYerRate,
  ]);

  const previewTargetAmount = useMemo(() => {
    const amt = Math.max(0, Math.round(Number(transferSourceAmount) || 0));
    const rate = Math.max(1, Number(transferRate) || 1);
    if (transferDirection === "SAR_TO_YER") {
      return Math.round(amt * rate);
    }
    return Math.round(amt / rate);
  }, [transferDirection, transferSourceAmount, transferRate]);

  const handleExecuteInternalTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    const srcAmt = Math.max(0, Math.round(Number(transferSourceAmount) || 0));
    const rate = Math.max(1, Number(transferRate) || 1);
    if (srcAmt <= 0) {
      setTransferNotice("أدخل مبلغ التحويل بشكل صحيح.");
      return;
    }

    const tgtAmt =
      transferDirection === "SAR_TO_YER"
        ? Math.round(srcAmt * rate)
        : Math.round(srcAmt / rate);

    if (tgtAmt <= 0) {
      setTransferNotice("المبلغ المحوّل صغير جداً مقارنة بسعر الصرف.");
      return;
    }

    if (
      transferDirection === "SAR_TO_YER" &&
      srcAmt > financialTotals.sarVault
    ) {
      setTransferNotice(
        `الرصيد السعودي المتاح (${formatMoney(
          financialTotals.sarVault,
          "SAR"
        )}) أقل من مبلغ التحويل.`
      );
      return;
    }

    if (
      transferDirection === "YER_TO_SAR" &&
      srcAmt > financialTotals.yerVault
    ) {
      setTransferNotice(
        `الرصيد اليمني المتاح (${formatMoney(
          financialTotals.yerVault,
          "YER"
        )}) أقل من مبلغ التحويل.`
      );
      return;
    }

    const entry: InternalTransferEntry = {
      id: `TR-${Date.now()}`,
      direction: transferDirection,
      sourceAmount: srcAmt,
      targetAmount: tgtAmt,
      rateUsed: rate,
      dateLabel: `اليوم ${nowLabel()}`,
    };

    setInternalTransfers((prev) => [entry, ...prev]);
    setTransferNotice(
      transferDirection === "SAR_TO_YER"
        ? `تم تحويل ${formatMoney(srcAmt, "SAR")} إلى ${formatMoney(
            tgtAmt,
            "YER"
          )} بسعر ${rate.toLocaleString("en-US")}.`
        : `تم تحويل ${formatMoney(srcAmt, "YER")} إلى ${formatMoney(
            tgtAmt,
            "SAR"
          )} بسعر ${rate.toLocaleString("en-US")}.`
    );
    showCompletionSignal(
      "تم التحويل الداخلي",
      transferDirection === "SAR_TO_YER"
        ? `${formatMoney(srcAmt, "SAR")} ← ${formatMoney(tgtAmt, "YER")}`
        : `${formatMoney(srcAmt, "YER")} ← ${formatMoney(tgtAmt, "SAR")}`
    );
  };

  const handleCopyFinancialSummary = () => {
    const summaryText = [
      `📊 التقرير المالي — ${session.storeName} (${session.governorate})`,
      `• الرصيد اليمني الفعلي: ${yer(financialTotals.yerVault)}`,
      `• الرصيد السعودي الفعلي: ${formatMoney(financialTotals.sarVault, "SAR")}`,
      `• إجمالي المبيعات (مكافئ ر.ي): ${yer(financialTotals.totalSalesYerAll)}`,
      `• صافي الربح التقديري: ${yer(financialTotals.netProfitYer)}`,
      `• ديون العملاء لنا: ${yer(
        financialTotals.totalReceivablesYer
      )} | ${formatMoney(financialTotals.totalReceivablesSar, "SAR")}`,
      `• ديون الموردين علينا: ${yer(
        supplierSummary.debtYer
      )} | ${formatMoney(supplierSummary.debtSar, "SAR")}`,
      `• نسبة التحصيل: ${financialTotals.collectionRatePct}% • نواقص المخزون: ${lowStockItems.length}`,
    ].join("\n");

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(summaryText).catch(() => {});
    }
    setReportCopied(true);
    showCompletionSignal("تم نسخ التقرير", "جاهز للصق أو الإرسال");
    setTimeout(() => setReportCopied(false), 2500);
  };

  if (!session.isAuthenticated) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-[#eef3f0] text-[#132a1e] flex items-center justify-center p-4"
      >
        <div className="w-full max-w-md bg-white rounded-3xl border border-[#d3e0d8] shadow-lg overflow-hidden">
          <div
            className={`h-1.5 bg-gradient-to-l ${currentTheme.barGradient}`}
          />

          <div
            className={`${currentTheme.primaryBg} text-[#fdfaf0] px-6 py-6 border-b border-[#c99b3b]/60`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-12 h-12 rounded-2xl ${currentTheme.badgeBg} border border-[#c99b3b]/70 flex items-center justify-center ${currentTheme.accentText}`}
                >
                  <Store className="w-6 h-6" />
                </div>
                <div>
                  <h1 className="text-xl font-extrabold tracking-tight">
                    دفتر المحل
                  </h1>
                  <p className="text-xs text-[#d5e5dc] mt-0.5">
                    إدارة حسابات التجار والمحلات (ريال يمني وسعودي)
                  </p>
                </div>
              </div>
              <span
                className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${currentTheme.badgeBg} text-[#f3d078] border border-[#c99b3b]/40 flex items-center gap-1`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>30 يوم</span>
              </span>
            </div>
          </div>

          <div className="p-5 space-y-5">
            <div className="grid grid-cols-2 gap-2 bg-[#f2f6f4] p-1.5 rounded-2xl border border-[#dce6e0]">
              <button
                type="button"
                onClick={() => {
                  setSelectedTab("trial");
                  setErrorMsg(null);
                }}
                className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition ${
                  selectedTab === "trial"
                    ? `${currentTheme.primaryBg} text-[#fdfaf0] shadow-sm`
                    : "text-[#3f574b] hover:bg-white/70"
                }`}
              >
                <Clock className={`w-4 h-4 ${currentTheme.accentText}`} />
                <span>تجربة 30 يوماً</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedTab("subscription");
                  setErrorMsg(null);
                }}
                className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition ${
                  selectedTab === "subscription"
                    ? `${currentTheme.primaryBg} text-[#fdfaf0] shadow-sm`
                    : "text-[#3f574b] hover:bg-white/70"
                }`}
              >
                <KeyRound className={`w-4 h-4 ${currentTheme.accentText}`} />
                <span>دخول باشتراك</span>
              </button>
            </div>

            <div className="rounded-2xl border border-[#e0e9e4] bg-[#fafcfb] divide-y divide-[#eaf0ec]">
              <div className="p-3">
                <label className="block text-xs font-bold text-[#274636] mb-1">
                  اسم المحل
                </label>
                <input
                  type="text"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder="مثال: بقالة الوفاء"
                  className="w-full rounded-xl border border-[#c9d8cf] bg-white px-3 py-2 text-sm text-[#132a1e] focus:outline-none focus:border-[#143d29]"
                />
              </div>

              <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#274636] mb-1">
                    المحافظة
                  </label>
                  <select
                    value={governorate}
                    onChange={(e) => setGovernorate(e.target.value)}
                    className="w-full rounded-xl border border-[#c9d8cf] bg-white px-3 py-2 text-sm text-[#132a1e] focus:outline-none focus:border-[#143d29]"
                  >
                    {YEMEN_GOVERNORATES.map((gov) => (
                      <option key={gov} value={gov}>
                        {gov}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#274636] mb-1">
                    المديرية / المدينة (اختياري)
                  </label>
                  <input
                    type="text"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="اختياري"
                    className="w-full rounded-xl border border-[#c9d8cf] bg-white px-3 py-2 text-sm text-[#132a1e] focus:outline-none focus:border-[#143d29]"
                  />
                </div>
              </div>

              <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#274636] mb-1">
                    النشاط الأساسي للمحل
                  </label>
                  <select
                    value={activity}
                    onChange={(e) => setActivity(e.target.value as StoreActivity)}
                    className="w-full rounded-xl border border-[#c9d8cf] bg-white px-3 py-2 text-sm text-[#132a1e] focus:outline-none focus:border-[#143d29]"
                  >
                    {STORE_ACTIVITIES.map((act) => (
                      <option key={act} value={act}>
                        {act}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#274636] mb-1">
                    الإغلاق اليومي المحلي
                  </label>
                  <input
                    type="time"
                    value={closeTime}
                    onChange={(e) => setCloseTime(e.target.value)}
                    className="w-full rounded-xl border border-[#c9d8cf] bg-white px-3 py-2 text-sm font-semibold text-[#132a1e] focus:outline-none focus:border-[#143d29]"
                  />
                </div>
              </div>
            </div>

            {session.clockTampered && (
              <div className="rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>
                  تم رصد اختلاف في توقيت الجهاز مقارنة بآخر دخول. يرجى ضبط الوقت الصحيح أو الدخول باشتراك.
                </span>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-2xl bg-amber-50 border border-amber-300 p-3 text-xs font-semibold text-[#6f4b08]">
                {errorMsg}
              </div>
            )}

            {selectedTab === "trial" ? (
              <form onSubmit={handleTrialEntry} className="space-y-4">
                <div className="rounded-2xl bg-[#fdfaf0] border border-[#e5c982] p-3 flex items-center justify-between text-xs">
                  <span className="font-bold text-[#5d420f]">
                    الفترة التجريبية:
                  </span>
                  <span className="font-extrabold text-[#143d29]">
                    {trialStatus.isExpired
                      ? "منتهية (30/30 يوم)"
                      : `متبقي ${trialStatus.remainingDays} من 30 يوماً`}
                  </span>
                </div>

                <button
                  type="submit"
                  className={`w-full py-3 px-4 rounded-2xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold text-sm border border-[#c99b3b]/60 shadow-sm flex items-center justify-center gap-2 transition`}
                >
                  <UserCheck className={`w-4 h-4 ${currentTheme.accentText}`} />
                  <span>بدء / متابعة تجربة 30 يوماً</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleSubscriptionLogin} className="space-y-3.5">
                <div className="space-y-3 rounded-2xl border border-[#e0e9e4] bg-[#fafcfb] p-3.5">
                  <div>
                    <label className="block text-xs font-bold text-[#274636] mb-1">
                      اسم المستخدم
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="أدخل اسم المستخدم"
                      className="w-full rounded-xl border border-[#c9d8cf] bg-white px-3 py-2 text-sm text-[#132a1e] focus:outline-none focus:border-[#143d29]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#274636] mb-1">
                      رمز الاشتراك / كلمة السر
                    </label>
                    <input
                      type="password"
                      value={accessCode}
                      onChange={(e) => setAccessCode(e.target.value)}
                      placeholder="أدخل رمز الاشتراك أو كلمة السر"
                      className="w-full rounded-xl border border-[#c9d8cf] bg-white px-3 py-2 text-sm text-[#132a1e] focus:outline-none focus:border-[#143d29]"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className={`w-full py-3 px-4 rounded-2xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold text-sm border border-[#c99b3b]/60 shadow-sm flex items-center justify-center gap-2 transition`}
                >
                  <KeyRound className={`w-4 h-4 ${currentTheme.accentText}`} />
                  <span>تسجيل الدخول بالاشتراك</span>
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-[#f3f7f4] text-[#132a1e] flex flex-col overflow-x-auto"
    >
      <div
        className={
          session.desktopViewMode
            ? "min-w-[980px] flex-1 flex flex-col"
            : "flex-1 flex flex-col"
        }
      >
        <div
          className={`h-1 bg-gradient-to-l ${currentTheme.barGradient}`}
        />

        <header
          className={`${currentTheme.primaryBg} text-[#fdfaf0] border-b border-[#c99b3b]/60 px-4 py-3 shadow-sm`}
        >
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl ${currentTheme.badgeBg} border border-[#c99b3b]/60 flex items-center justify-center ${currentTheme.accentText}`}
              >
                <Store className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-bold text-base sm:text-lg leading-tight">
                  {session.storeName}
                </h1>
                <p className="text-xs text-[#d6e5dc] flex flex-wrap items-center gap-1.5 mt-0.5">
                  <MapPin
                    className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                  />
                  <span>
                    {session.governorate}
                    {session.district ? ` — ${session.district}` : ""}
                  </span>
                  <span>•</span>
                  <span>{session.activity}</span>
                  <span>•</span>
                  <Clock
                    className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                  />
                  <span>إغلاق {session.closeTime}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSession((prev) => ({
                    ...prev,
                    desktopViewMode: !prev.desktopViewMode,
                  }))
                }
                className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition ${
                  session.desktopViewMode
                    ? "bg-[#fef08a] text-[#132a1e] border-[#eab308]"
                    : `${currentTheme.badgeBg} text-[#fdfaf0] border-[#c99b3b]/40 hover:opacity-90`
                }`}
                title="تبديل التخطيط إلى عرض كمبيوتر بدون قلب الهاتف أفقياً"
              >
                {session.desktopViewMode ? (
                  <>
                    <Smartphone className="w-4 h-4" />
                    <span>عرض هاتف</span>
                  </>
                ) : (
                  <>
                    <Monitor
                      className={`w-4 h-4 ${currentTheme.accentText}`}
                    />
                    <span>عرض كمبيوتر</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleRoleToggle}
                className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition ${
                  isOwner
                    ? "bg-[#eab308] text-[#132a1e] border-[#fef08a]"
                    : `${currentTheme.badgeBg} text-[#fdfaf0] border-[#c99b3b]/50 hover:opacity-90`
                }`}
              >
                {isOwner ? (
                  <>
                    <Unlock className="w-4 h-4" />
                    <span>وضع المالك (قفل)</span>
                  </>
                ) : (
                  <>
                    <Lock className={`w-4 h-4 ${currentTheme.accentText}`} />
                    <span>كاشير — فتح المالك</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  setSession((prev) => ({
                    ...prev,
                    isAuthenticated: false,
                    role: "cashier",
                  }))
                }
                className="px-3 py-2 rounded-xl text-xs font-semibold bg-black/25 text-[#f3e8c8] border border-[#c99b3b]/30 hover:bg-black/35 flex items-center gap-1"
              >
                <LogOut className="w-4 h-4" />
                <span>خروج</span>
              </button>
            </div>
          </div>
        </header>

        <nav className="bg-white border-b border-[#dce6e0] px-3 py-2 sticky top-0 z-20">
          <div className="max-w-6xl mx-auto flex items-center gap-1.5 overflow-x-auto">
            {[
              { id: "pos", label: "نقطة البيع", icon: ShoppingCart },
              { id: "debts", label: "الديون والواتساب", icon: Users },
              { id: "stock", label: "المخزون والنواقص", icon: Layers },
              { id: "expenses", label: "المصاريف والسحب", icon: Wallet },
              { id: "invoices", label: "الموردين والفواتير", icon: Receipt },
              { id: "reports", label: "التقرير المالي", icon: BarChart3 },
              { id: "settings", label: "الإعدادات", icon: Settings },
            ].map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              const showLowBadge =
                id === "stock" &&
                lowStockItems.length > 0 &&
                (isOwner || session.cashierPermissions.showLowStockBadge);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id as ActiveTab)}
                  className={`min-h-[42px] px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition ${
                    active
                      ? `${currentTheme.primaryBg} text-[#fdfaf0] border border-[#c99b3b]`
                      : "bg-[#f4f7f5] text-[#3a5246] hover:bg-[#e7efe9]"
                  }`}
                >
                  <Icon className={`w-4 h-4 ${currentTheme.accentText}`} />
                  <span>{label}</span>
                  {showLowBadge && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                      {lowStockItems.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        <main
          className={`flex-1 ${
            session.desktopViewMode ? "max-w-none px-6" : "max-w-6xl"
          } w-full mx-auto p-4 space-y-4`}
        >
          {completionBanner && (
            <div
              className={`rounded-2xl ${currentTheme.primaryBg} text-[#fdfaf0] border-2 border-[#eab308] px-4 py-3 shadow-md flex items-center justify-between gap-3`}
            >
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#1f7a4d] flex items-center justify-center text-white shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-extrabold text-[#fef08a]">
                    ✓ {completionBanner.title}
                  </div>
                  <div className="text-xs text-[#e3efe8]">
                    {completionBanner.detail}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCompletionBanner(null)}
                className="p-1 text-[#d5e5dc] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeTab === "pos" && (
            <div className="space-y-4">
              <div
                className={`w-full ${currentTheme.primaryBg} text-[#fdfaf0] rounded-2xl border border-[#c99b3b]/70 p-3.5 shadow-sm space-y-3`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-[#eab308] text-[#132a1e] text-[11px] font-extrabold flex items-center gap-1">
                      <Zap className="w-3.5 h-3.5" />
                      <span>الأكثر مبيعاً</span>
                    </span>
                    <span className="text-xs text-[#e2efe8] font-semibold">
                      اختيار سريع ({topSellingProducts.length}/{MAX_TOP_SELLING})
                    </span>
                  </div>

                  {nonTopProducts.length > 0 &&
                    topSellingProducts.length < MAX_TOP_SELLING && (
                      <div className="flex items-center gap-1.5">
                        <select
                          value={topPickerProductId}
                          onChange={(e) => setTopPickerProductId(e.target.value)}
                          className="rounded-xl bg-white text-[#132a1e] px-2.5 py-1.5 text-xs font-bold focus:outline-none"
                        >
                          <option value="">إضافة منتج للقائمة...</option>
                          {nonTopProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({yer(p.unitPriceYer)})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleAddToTopSelling}
                          className="px-2.5 py-1.5 rounded-xl bg-[#eab308] text-[#132a1e] text-xs font-extrabold"
                        >
                          + أضف
                        </button>
                      </div>
                    )}
                </div>

                <div className="w-full flex items-stretch gap-2 overflow-x-auto pb-1">
                  {topSellingProducts.map((item) => (
                    <div
                      key={item.id}
                      className="min-w-[138px] shrink-0 rounded-xl bg-[#fdfaf0] text-[#132a1e] border border-[#e3c67d] p-2 flex flex-col justify-between gap-1.5 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => handleTopBarQuickSell(item)}
                          className="text-right font-extrabold text-xs text-[#143d29] hover:underline leading-snug"
                        >
                          {item.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFromTopSelling(item.id)}
                          className="text-[#7a8c82] hover:text-red-700 p-0.5"
                          title="إزالة من الأكثر مبيعاً"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTopBarQuickSell(item)}
                        className={`w-full py-1 px-2 rounded-lg ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] text-[11px] font-bold flex items-center justify-between`}
                      >
                        <span>بيع سريع</span>
                        <span className="text-[#fef08a]">
                          {formatMoney(
                            convertYerToDisplay(item.unitPriceYer),
                            saleCurrency
                          )}
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {carts.map((c, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setActiveCartIndex(idx)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                          activeCartIndex === idx
                            ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                            : "bg-[#f4f7f5] text-[#3a5246] border-[#d6e2da]"
                        }`}
                      >
                        السلة {idx + 1} ({c.length})
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={handleAddCartTab}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-[#fdf6e4] text-[#7a540e] border border-[#e3c67d] flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>سلة</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center gap-1 bg-[#fdf6e4] p-1 rounded-xl border border-[#e3c67d]">
                      <button
                        type="button"
                        onClick={() => setSaleCurrency("YER")}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                          saleCurrency === "YER"
                            ? `${currentTheme.primaryBg} text-[#fdfaf0]`
                            : "text-[#7a540e]"
                        }`}
                      >
                        يمني (ر.ي)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSaleCurrency("SAR")}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                          saleCurrency === "SAR"
                            ? `${currentTheme.primaryBg} text-[#fdfaf0]`
                            : "text-[#7a540e]"
                        }`}
                      >
                        سعودي (ر.س)
                      </button>
                    </div>

                    {saleCurrency === "SAR" && (
                      <div className="flex items-center gap-1 bg-[#f4f7f5] px-2 py-1 rounded-xl border border-[#dce6e0] text-xs">
                        <span className="font-bold text-[#274636]">
                          سعر الصرف:
                        </span>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          value={sarToYerRate}
                          onChange={(e) => {
                            const r = Math.max(1, Number(e.target.value) || 1);
                            setSarToYerRate(r);
                            setTransferRate(r);
                          }}
                          className="w-16 rounded-lg border border-[#c7d6cd] bg-white px-1.5 py-0.5 text-center font-bold"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1 bg-[#f4f7f5] p-1 rounded-xl border border-[#dce6e0]">
                      {(
                        [
                          ["unit", "حبة"],
                          ["carton", "كرتون"],
                          ["kg", "كيلو"],
                          ["half_kg", "نصف كيلو"],
                          ["quarter_kg", "ربع"],
                        ] as Array<[ItemUnitOption, string]>
                      ).map(([optKey, optLabel]) => (
                        <button
                          key={optKey}
                          type="button"
                          onClick={() => setDefaultSaleType(optKey)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-bold ${
                            defaultSaleType === optKey
                              ? `${currentTheme.primaryBg} text-[#fdfaf0]`
                              : "text-[#3a5246]"
                          }`}
                        >
                          {optLabel}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setScannerModeEnabled((v) => {
                          const next = !v;
                          if (next) {
                            setTimeout(
                              () => barcodeInputRef.current?.focus(),
                              0
                            );
                          }
                          return next;
                        });
                      }}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1 transition ${
                        scannerModeEnabled
                          ? "bg-[#fdf6e4] text-[#7a540e] border-[#c99b3b]"
                          : "bg-[#f4f7f5] text-[#52695d] border-[#d6e2da]"
                      }`}
                    >
                      <Usb className="w-3.5 h-3.5 text-[#b7892b]" />
                      <span>
                        {scannerModeEnabled
                          ? "قارئ خارجي: جاهز"
                          : "قارئ خارجي: متوقف"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCameraTargetField(null);
                        setCameraModalOpen(true);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] border border-[#c99b3b]/60 flex items-center gap-1.5 transition`}
                    >
                      <Camera
                        className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                      />
                      <span>مسح الباركود عبر الكاميرا</span>
                    </button>
                  </div>
                </div>

                <form onSubmit={handleBarcodeScan} className="flex gap-2">
                  <div className="relative flex-1">
                    <ScanBarcode className="w-4 h-4 text-[#52695d] absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      ref={barcodeInputRef}
                      type="text"
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      placeholder="امسح الباركود عبر الكاميرا أو قارئ الباركود أو اكتب اسم الصنف..."
                      className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] pr-9 pl-3 py-2 text-sm focus:outline-none focus:border-[#143d29]"
                    />
                  </div>
                  <button
                    type="submit"
                    className={`px-4 py-2 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] text-xs font-bold`}
                  >
                    إضافة
                  </button>
                </form>

                {posNotice && (
                  <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3 py-2 text-xs font-semibold text-[#5d420f]">
                    {posNotice}
                  </div>
                )}
              </div>

              <div
                className={`grid grid-cols-1 ${
                  session.desktopViewMode ? "grid-cols-3" : "lg:grid-cols-3"
                } gap-4 items-start`}
              >
                <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-sm text-[#143d29]">
                      فاتورة السلة {activeCartIndex + 1} (
                      {saleCurrency === "SAR" ? "سعودي ر.س" : "يمني ر.ي"})
                    </h2>
                    {completionBanner && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#1f7a4d] text-white text-[11px] font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{completionBanner.title}</span>
                      </span>
                    )}
                  </div>

                  {postCompleteInvoice && (
                    <div className="rounded-2xl bg-[#fdfaf0] border-2 border-[#eab308] p-3 space-y-2.5 shadow-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-[#143d29]">
                          ✓ إشعار الفاتورة {postCompleteInvoice.id}
                        </span>
                        <span className="text-xs font-extrabold text-[#7a540e]">
                          {formatMoney(
                            postCompleteInvoice.total,
                            postCompleteInvoice.currency
                          )}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#5d420f]">
                        هل تريد طباعة الفاتورة للزبون أم إغلاق الإشعار وحفظها في الفواتير والتقارير فقط؟
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedInvoice(postCompleteInvoice);
                            window.print();
                          }}
                          className={`py-2 px-3 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] text-xs font-extrabold flex items-center justify-center gap-1.5`}
                        >
                          <Printer
                            className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                          />
                          <span>طباعة</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPostCompleteInvoice(null)}
                          className="py-2 px-3 rounded-xl bg-white hover:bg-[#f4f7f5] text-[#143d29] border border-[#c8d8ce] text-xs font-extrabold"
                        >
                          إغلاق (حفظ فقط)
                        </button>
                      </div>
                    </div>
                  )}

                  {currentCart.length === 0 ? (
                    <p className="text-xs text-[#647a6e] py-4 text-center bg-[#fafcfb] rounded-xl border border-dashed border-[#d6e2da]">
                      لا توجد أصناف في السلة حالياً.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#eef3f0] max-h-60 overflow-y-auto space-y-1">
                      {currentCart.map((line, idx) => {
                        const activePriceYer = getLineUnitPriceYer(line);
                        const lineDisplay = convertYerToDisplay(
                          line.qty * activePriceYer
                        );
                        return (
                          <div
                            key={`${line.productId}-${idx}`}
                            className="py-2 space-y-1.5 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-bold text-[#132a1e]">
                                  {line.name}
                                </div>
                                <div className="text-[#5c7367]">
                                  {getSaleOptionLabel(line.saleMode)} • العدد:{" "}
                                  {line.qty}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-extrabold text-[#143d29]">
                                  {formatMoney(lineDisplay, saleCurrency)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeCartLine(idx)}
                                  className="p-1 text-red-700 hover:bg-red-50 rounded-lg"
                                  title="حذف من السلة"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#fafcfb] px-2 py-1 rounded-xl border border-[#e5ede8]">
                              <select
                                value={line.saleMode}
                                onChange={(e) =>
                                  handleChangeCartLineMode(
                                    idx,
                                    e.target.value as ItemUnitOption
                                  )
                                }
                                className="rounded-lg border border-[#c7d6cd] bg-white px-2 py-0.5 text-[11px] font-bold"
                              >
                                <option value="unit">حبة</option>
                                <option value="carton">كرتون</option>
                                {line.kgPriceYer > 0 && (
                                  <option value="kg">كيلو</option>
                                )}
                                {line.halfKgPriceYer > 0 && (
                                  <option value="half_kg">نصف كيلو</option>
                                )}
                                {line.quarterKgPriceYer > 0 && (
                                  <option value="quarter_kg">ربع كيلو</option>
                                )}
                              </select>

                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={line.qty}
                                onChange={(e) =>
                                  handleChangeCartLineQty(
                                    idx,
                                    Number(e.target.value)
                                  )
                                }
                                className="w-14 rounded-lg border border-[#c7d6cd] bg-white px-1.5 py-0.5 text-center text-xs font-bold"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="space-y-2.5 pt-2 border-t border-[#eef3f0] text-xs">
                    <div>
                      <label className="block font-bold text-[#274636] mb-1">
                        نوع البيع (نقد / آجل)
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 bg-[#f4f7f5] p-1 rounded-xl border border-[#dce6e0]">
                        {(["نقد", "آجل"] as SettlementType[]).map((mode) => {
                          const creditBlocked =
                            mode === "آجل" &&
                            !isOwner &&
                            !session.cashierPermissions.allowCreditSale;
                          return (
                            <button
                              key={mode}
                              type="button"
                              disabled={creditBlocked}
                              onClick={() => {
                                setSettlementType(mode);
                                if (
                                  mode === "آجل" &&
                                  paidAmountInput === cartSummary.totalDisplay
                                ) {
                                  setPaidAmountInput(0);
                                }
                              }}
                              className={`py-1.5 rounded-lg font-bold transition ${
                                creditBlocked
                                  ? "opacity-45 cursor-not-allowed text-[#7a8c82]"
                                  : settlementType === mode
                                    ? `${currentTheme.primaryBg} text-[#fdfaf0]`
                                    : "text-[#3a5246]"
                              }`}
                            >
                              {mode}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5 bg-[#fafcfb] p-2.5 rounded-xl border border-[#dce6e0]">
                      <label className="block font-bold text-[#274636]">
                        المحفظة / قناة الدفع
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {wallets.map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setSelectedWallet(w)}
                            className={`py-1.5 px-2.5 rounded-lg text-[11px] font-bold border transition ${
                              selectedWallet === w
                                ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                                : "bg-white text-[#274636] border-[#c7d6cd]"
                            }`}
                          >
                            {w}
                          </button>
                        ))}
                      </div>

                      <div className="flex gap-1.5 pt-1">
                        <input
                          type="text"
                          value={customWalletInput}
                          onChange={(e) => setCustomWalletInput(e.target.value)}
                          placeholder="اكتب اسم محفظة أخرى..."
                          className="flex-1 min-w-0 rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={handleAddCustomWallet}
                          className={`px-2.5 py-1.5 rounded-lg ${currentTheme.primaryBg} text-[#fdfaf0] text-[11px] font-bold whitespace-nowrap`}
                        >
                          حفظ محفظة
                        </button>
                      </div>
                    </div>

                    {settlementType === "آجل" && (
                      <div className="space-y-2 bg-[#fafcfb] p-2.5 rounded-xl border border-[#dce6e0]">
                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            العملاء (أرصدة يمني وسعودي مستقلة)
                          </label>
                          <select
                            value={selectedCustomerId}
                            onChange={(e) =>
                              setSelectedCustomerId(e.target.value)
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-2.5 py-1.5 text-xs font-semibold"
                          >
                            {customers.map((c) => {
                              const canSeeBalances =
                                isOwner ||
                                session.cashierPermissions.showCustomerBalances;
                              return (
                                <option key={c.id} value={c.id}>
                                  {canSeeBalances
                                    ? `${c.name} — يمني: ${yer(
                                        c.balanceYer
                                      )} | سعودي: ${formatMoney(
                                        c.balanceSar,
                                        "SAR"
                                      )}`
                                    : `${c.name} (${c.phone})`}
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <form
                          onSubmit={handleAddCustomerForCredit}
                          className="pt-1.5 border-t border-[#e6eeea] space-y-1.5"
                        >
                          <div className="font-bold text-[#143d29] flex items-center gap-1">
                            <UserPlus className="w-3.5 h-3.5 text-[#c99b3b]" />
                            <span>إضافة عميل (الاسم والرقم)</span>
                          </div>
                          <input
                            type="text"
                            value={newCustName}
                            onChange={(e) => setNewCustName(e.target.value)}
                            placeholder="اسم العميل"
                            className="w-full rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 text-xs"
                          />
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={newCustPhone}
                              onChange={(e) => setNewCustPhone(e.target.value)}
                              placeholder="رقم الهاتف"
                              className="flex-1 rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 text-xs"
                            />
                            <button
                              type="submit"
                              className={`px-2.5 py-1.5 rounded-lg ${currentTheme.primaryBg} text-[#fdfaf0] font-bold`}
                            >
                              إضافة
                            </button>
                          </div>
                        </form>
                      </div>
                    )}

                    {(isOwner || session.cashierPermissions.allowDiscount) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#274636] flex items-center gap-1">
                          <Percent className="w-3.5 h-3.5 text-[#c99b3b]" />
                          <span>
                            الخصم ({saleCurrency === "SAR" ? "ر.س" : "ر.ي"})
                          </span>
                        </span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={discountInput}
                          onChange={(e) =>
                            setDiscountInput(
                              Math.round(Number(e.target.value) || 0)
                            )
                          }
                          className="w-28 rounded-xl border border-[#c7d6cd] px-2.5 py-1.5 text-left font-bold"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#274636]">
                        المدفوع الآن (
                        {saleCurrency === "SAR" ? "ر.س" : "ر.ي"})
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={cartSummary.totalDisplay}
                        step={1}
                        value={paidAmountInput}
                        onChange={(e) =>
                          setPaidAmountInput(
                            Math.max(
                              0,
                              Math.min(
                                cartSummary.totalDisplay,
                                Math.round(Number(e.target.value) || 0)
                              )
                            )
                          )
                        }
                        className="w-28 rounded-xl border border-[#c7d6cd] px-2.5 py-1.5 text-left font-bold"
                      />
                    </div>

                    <div className="rounded-xl bg-[#f7faf8] border border-[#dce6e0] p-3 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[#52695d]">المجموع الفرعي:</span>
                        <span className="font-bold">
                          {formatMoney(
                            cartSummary.subtotalDisplay,
                            saleCurrency
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#52695d]">الخصم:</span>
                        <span className="font-bold text-[#8a6112]">
                          {formatMoney(
                            cartSummary.cleanDiscountDisplay,
                            saleCurrency
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm font-extrabold text-[#143d29] pt-1 border-t border-[#e3ece7]">
                        <span>الصافي:</span>
                        <span>
                          {formatMoney(cartSummary.totalDisplay, saleCurrency)}
                        </span>
                      </div>
                      <div className="flex justify-between font-bold text-[#1b6b43]">
                        <span>المدفوع الآن:</span>
                        <span>
                          {formatMoney(cartSummary.paidDisplay, saleCurrency)}
                        </span>
                      </div>
                      <div className="flex justify-between font-bold text-[#7a540e]">
                        <span>الباقي آجل (على الدين):</span>
                        <span>
                          {formatMoney(cartSummary.dueDisplay, saleCurrency)}
                        </span>
                      </div>

                      {isOwner && (
                        <div className="pt-1.5 border-t border-dashed border-[#d5e0d9] text-[11px] text-[#274636] font-semibold">
                          الربح المتوقع (نص للمالك فقط):{" "}
                          {yer(cartSummary.profitYer)}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleCompleteSale}
                      className={`w-full py-2.5 px-4 rounded-2xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold text-sm border border-[#c99b3b]/60 transition`}
                    >
                      إتمام الفاتورة
                    </button>
                  </div>
                </div>

                <div
                  className={`${
                    session.desktopViewMode ? "col-span-2" : "lg:col-span-2"
                  } bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3`}
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-sm text-[#143d29]">
                      الأصناف ({products.length})
                    </h2>
                    <span className="text-[11px] text-[#5c7367]">
                      نشاط المحل الأساسي: {session.activity}
                    </span>
                  </div>

                  <div
                    className={
                      session.desktopViewMode
                        ? "grid grid-cols-2 gap-3"
                        : "divide-y divide-[#eef3f0]"
                    }
                  >
                    {products.map((prod) => (
                      <div
                        key={prod.id}
                        className={`py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                          session.desktopViewMode
                            ? "border border-[#eef3f0] rounded-xl px-3 bg-[#fafcfb]"
                            : ""
                        }`}
                      >
                        <div>
                          <div className="font-bold text-sm text-[#132a1e] flex flex-wrap items-center gap-1.5">
                            <span>{prod.name}</span>
                            {prod.weightEnabled && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#fdf6e4] text-[#7a540e] border border-[#e3c67d] font-bold">
                                أوزان متاحة
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#52695d] flex flex-wrap gap-2 mt-0.5">
                            <span>
                              حبة:{" "}
                              {formatMoney(
                                convertYerToDisplay(prod.unitPriceYer),
                                saleCurrency
                              )}
                            </span>
                            <span>•</span>
                            <span>
                              كرتون ({prod.unitsPerCarton}):{" "}
                              {formatMoney(
                                convertYerToDisplay(prod.cartonPriceYer),
                                saleCurrency
                              )}
                            </span>
                            {prod.weightEnabled && (
                              <>
                                <span>•</span>
                                <span>
                                  كيلو:{" "}
                                  {formatMoney(
                                    convertYerToDisplay(
                                      prod.kgPriceYer || prod.unitPriceYer
                                    ),
                                    saleCurrency
                                  )}
                                </span>
                              </>
                            )}
                            <span>•</span>
                            <span>المخزون: {prod.stockUnits}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {prod.weightEnabled && (
                            <>
                              <button
                                type="button"
                                onClick={() => addProductToCart(prod, "kg")}
                                className="px-2 py-1.5 rounded-xl bg-[#fdf6e4] text-[#7a540e] border border-[#e3c67d] text-[11px] font-bold"
                              >
                                + كيلو
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  addProductToCart(prod, "half_kg")
                                }
                                className="px-2 py-1.5 rounded-xl bg-[#fdf6e4] text-[#7a540e] border border-[#e3c67d] text-[11px] font-bold"
                              >
                                + نص
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  addProductToCart(prod, "quarter_kg")
                                }
                                className="px-2 py-1.5 rounded-xl bg-[#fdf6e4] text-[#7a540e] border border-[#e3c67d] text-[11px] font-bold"
                              >
                                + ربع
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              addProductToCart(prod, defaultSaleType)
                            }
                            className={`px-3 py-1.5 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] text-xs font-bold`}
                          >
                            + إضافة للسلة
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "debts" && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-bold text-sm text-[#143d29] flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#c99b3b]" />
                    <span>
                      الديون المستقلة (يمني / سعودي) والواتساب والرسائل النصية
                    </span>
                  </h2>
                  {!isOwner ? (
                    <span className="text-xs px-2.5 py-1 rounded-full bg-[#f4f7f5] text-[#4b6356] border border-[#d6e2da] flex items-center gap-1">
                      <EyeOff className="w-3.5 h-3.5 text-[#c99b3b]" />
                      <span>الإجمالي الكلي محجوب للكاشير</span>
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                      <span className="px-3 py-1 rounded-xl bg-[#fdfaf0] text-[#143d29] border border-[#e5c982]">
                        ديون يمني: {yer(financialTotals.totalReceivablesYer)}
                      </span>
                      <span className="px-3 py-1 rounded-xl bg-[#f3f7f4] text-[#143d29] border border-[#c8d8ce]">
                        ديون سعودي:{" "}
                        {formatMoney(
                          financialTotals.totalReceivablesSar,
                          "SAR"
                        )}
                      </span>
                    </div>
                  )}
                </div>

                <form
                  onSubmit={handleCreateDebtCustomer}
                  className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 pt-2 border-t border-[#eef3f0] text-xs"
                >
                  <input
                    type="text"
                    value={debtNewName}
                    onChange={(e) => setDebtNewName(e.target.value)}
                    placeholder="اسم العميل الجديد"
                    className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={debtNewPhone}
                    onChange={(e) => setDebtNewPhone(e.target.value)}
                    placeholder="رقم الهاتف / واتساب"
                    className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2"
                  />
                  <select
                    value={debtNewCurrency}
                    onChange={(e) =>
                      setDebtNewCurrency(e.target.value as CurrencyCode)
                    }
                    className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                  >
                    <option value="YER">رصيد افتتاحي: يمني (ر.ي)</option>
                    <option value="SAR">رصيد افتتاحي: سعودي (ر.س)</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={debtNewOpeningAmount || ""}
                    onChange={(e) =>
                      setDebtNewOpeningAmount(
                        Math.max(0, Math.round(Number(e.target.value) || 0))
                      )
                    }
                    placeholder="المبلغ الافتتاحي"
                    className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                  />
                  <button
                    type="submit"
                    className={`px-3.5 py-2 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold flex items-center justify-center gap-1.5`}
                  >
                    <UserPlus
                      className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                    />
                    <span>إضافة عميل</span>
                  </button>
                </form>

                <div className="pt-1">
                  <input
                    type="text"
                    value={debtSearch}
                    onChange={(e) => setDebtSearch(e.target.value)}
                    placeholder="ابحث باسم العميل أو رقم الهاتف..."
                    className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 text-xs focus:outline-none focus:border-[#143d29]"
                  />
                </div>

                {debtNotice && (
                  <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3 py-2 text-xs font-semibold text-[#5d420f]">
                    {debtNotice}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm divide-y divide-[#eef3f0]">
                {filteredCustomers.map((cust) => {
                  const isEditingThis = activeDebtCustomerId === cust.id;
                  const canViewBalance =
                    isOwner || session.cashierPermissions.showCustomerBalances;
                  return (
                    <div key={cust.id} className="py-3.5 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="font-bold text-sm text-[#132a1e]">
                            {cust.name}
                          </div>
                          <div className="text-[#52695d] mt-0.5">
                            هاتف: {cust.phone} • آخر تحديث: {cust.lastUpdated}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-extrabold px-2.5 py-1.5 rounded-xl bg-[#f4f7f5] border border-[#dce6e0]">
                            {canViewBalance
                              ? `يمني: ${yer(cust.balanceYer)}`
                              : "يمني: محجوب"}
                          </span>
                          <span className="text-xs font-extrabold px-2.5 py-1.5 rounded-xl bg-[#fdfaf0] border border-[#e5c982] text-[#7a540e]">
                            {canViewBalance
                              ? `سعودي: ${formatMoney(cust.balanceSar, "SAR")}`
                              : "سعودي: محجوب"}
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              setActiveDebtCustomerId(
                                isEditingThis ? null : cust.id
                              );
                              setDebtActionMode("سداد");
                              setDebtActionCurrency(
                                cust.balanceSar > 0 && cust.balanceYer === 0
                                  ? "SAR"
                                  : "YER"
                              );
                              setDebtActionAmount(0);
                              setDebtActionNote("");
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-[#f4f7f5] hover:bg-[#e7efe9] text-[#143d29] border border-[#c8d8ce] font-bold flex items-center gap-1"
                          >
                            <Coins className="w-3.5 h-3.5 text-[#c99b3b]" />
                            <span>سداد / قيد</span>
                          </button>

                          <a
                            href={buildWhatsappReminderUrl(cust)}
                            target="_blank"
                            rel="noreferrer"
                            className={`px-2.5 py-1.5 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-bold flex items-center gap-1`}
                          >
                            <MessageCircle
                              className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                            />
                            <span>تذكير واتساب</span>
                          </a>

                          <a
                            href={buildSmsReminderUrl(cust)}
                            className="px-2.5 py-1.5 rounded-xl bg-[#fdf6e4] hover:bg-[#faecc8] text-[#7a540e] border border-[#e3c67d] font-bold flex items-center gap-1"
                          >
                            <MessageSquareText className="w-3.5 h-3.5 text-[#b7892b]" />
                            <span>رسالة نصية</span>
                          </a>
                        </div>
                      </div>

                      {isEditingThis && (
                        <form
                          onSubmit={handleSubmitDebtMovement}
                          className="rounded-xl bg-[#fafcfb] border border-[#dce6e0] p-3 grid grid-cols-1 sm:grid-cols-6 gap-2 items-center"
                        >
                          <select
                            value={debtActionMode}
                            onChange={(e) =>
                              setDebtActionMode(
                                e.target.value as "سداد" | "إضافة دين"
                              )
                            }
                            className="rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 font-bold"
                          >
                            <option value="سداد">سداد من العميل</option>
                            <option value="إضافة دين">إضافة دين للعميل</option>
                          </select>

                          <select
                            value={debtActionCurrency}
                            onChange={(e) =>
                              setDebtActionCurrency(
                                e.target.value as CurrencyCode
                              )
                            }
                            className="rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 font-bold"
                          >
                            <option value="YER">يمني (ر.ي)</option>
                            <option value="SAR">سعودي (ر.س)</option>
                          </select>

                          {debtActionMode === "سداد" && (
                            <select
                              value={debtActionWallet}
                              onChange={(e) =>
                                setDebtActionWallet(e.target.value)
                              }
                              className="rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 font-bold"
                            >
                              {wallets.map((w) => (
                                <option key={w} value={w}>
                                  {w}
                                </option>
                              ))}
                            </select>
                          )}

                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={debtActionAmount || ""}
                            onChange={(e) =>
                              setDebtActionAmount(
                                Math.max(
                                  0,
                                  Math.round(Number(e.target.value) || 0)
                                )
                              )
                            }
                            placeholder="المبلغ"
                            className="rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 font-bold"
                          />

                          <input
                            type="text"
                            value={debtActionNote}
                            onChange={(e) => setDebtActionNote(e.target.value)}
                            placeholder="ملاحظة (اختياري)"
                            className="rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5"
                          />

                          <button
                            type="submit"
                            className={`px-3 py-1.5 rounded-lg ${currentTheme.primaryBg} text-[#fdfaf0] font-extrabold`}
                          >
                            تأكيد العملية
                          </button>
                        </form>
                      )}

                      {cust.movements && cust.movements.length > 0 && (
                        <div className="text-[11px] text-[#5c7367] bg-[#f9fbfa] px-2.5 py-1.5 rounded-lg border border-[#ebf1ed] flex flex-wrap items-center justify-between gap-2">
                          <span>
                            آخر حركة: <strong>{cust.movements[0].type}</strong>{" "}
                            (
                            {formatMoney(
                              cust.movements[0].amount,
                              cust.movements[0].currency
                            )}
                            ) — {cust.movements[0].note}
                          </span>
                          <span>{cust.movements[0].dateLabel}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === "stock" && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-[#704b08]">
                <strong>تنبيه محاسبي:</strong> أوقفنا التوريد السريع مؤقتاً لأنه كان يزيد الكمية دون تسجيل تكلفة الشراء أو حركة الصندوق. لن نسمح بتغيير المخزون بهذه الطريقة حتى تكتمل شاشة التوريد المحاسبية.
              </div>
              {lowStockItems.length > 0 && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 p-3.5 text-xs text-[#6f4b08] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                    <span>
                      تنبيه نواقص المخزون: يوجد {lowStockItems.length} صنف وصل للحد الأدنى.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setStockFilter((prev) =>
                        prev === "low" ? "all" : "low"
                      )
                    }
                    className="px-3 py-1 rounded-xl bg-amber-200/80 hover:bg-amber-200 text-[#4d3304] font-extrabold"
                  >
                    {stockFilter === "low"
                      ? "عرض كل الأصناف"
                      : "عرض النواقص فقط"}
                  </button>
                </div>
              )}

              <form
                onSubmit={handleAddProduct}
                className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef3f0] pb-2.5">
                  <h2 className="font-bold text-sm text-[#143d29] flex items-center gap-1.5">
                    <Plus className="w-4 h-4 text-[#c99b3b]" />
                    <span>إضافة صنف جديد للمخزون</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowOptionalStockFields((v) => !v)}
                    className="px-3 py-1.5 rounded-xl bg-[#f4f7f5] hover:bg-[#e7efe9] text-[#143d29] border border-[#c8d8ce] text-xs font-bold flex items-center gap-1.5"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#c99b3b]" />
                    <span>
                      {showOptionalStockFields
                        ? "إخفاء الخيارات الاختيارية"
                        : "إظهار الخيارات الاختيارية (أوزان، باركود، كرتون)"}
                    </span>
                  </button>
                </div>

                <div className="rounded-2xl bg-[#f8fbf9] border border-[#d6e3db] p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[#143d29]">
                      أولاً: الخيارات الأساسية (مباشرة وسريعة)
                    </span>
                    <span className="text-[11px] font-semibold text-[#52695d]">
                      أساسية لكل صنف
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                    <div className="lg:col-span-2">
                      <label className="block font-bold text-[#274636] mb-1">
                        اسم الصنف *
                      </label>
                      <input
                        type="text"
                        value={newProdName}
                        onChange={(e) => setNewProdName(e.target.value)}
                        placeholder="مثال: سكر، حليب، صابون، عطر..."
                        className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-semibold"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-[#274636] mb-1">
                        الوحدة الأساسية
                      </label>
                      <select
                        value={newProdBaseUnit}
                        onChange={(e) =>
                          setNewProdBaseUnit(
                            e.target.value as "unit" | "carton"
                          )
                        }
                        className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                      >
                        <option value="unit">حبة</option>
                        <option value="carton">كرتون</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-bold text-[#274636] mb-1">
                        سعر البيع الأساسي (ر.ي)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={newProdBasePrice}
                        onChange={(e) =>
                          setNewProdBasePrice(
                            Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            )
                          )
                        }
                        className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-[#274636] mb-1">
                        الكمية في المخزون
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={0.25}
                        value={newProdStockUnits}
                        onChange={(e) =>
                          setNewProdStockUnits(
                            Math.max(0, Number(e.target.value) || 0)
                          )
                        }
                        className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                    <div>
                      <label className="block font-bold text-[#274636] mb-1">
                        حد التنبيه للنواقص (ينبهك إذا وصل أو قل عن)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={newProdMinStock}
                        onChange={(e) =>
                          setNewProdMinStock(
                            Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            )
                          )
                        }
                        className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                      />
                    </div>
                    <div className="flex items-end text-[11px] text-[#52695d] pb-1">
                      إذا كان الصنف لا يحتاج أوزاناً أو باركوداً الآن، يمكنك الضغط على «حفظ الصنف» مباشرة.
                    </div>
                  </div>
                </div>

                {showOptionalStockFields && (
                  <div className="rounded-2xl bg-[#fdfaf0] border border-[#e5c982] p-3.5 space-y-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#7a540e] flex items-center gap-1.5">
                        <Scale className="w-4 h-4 text-[#b7892b]" />
                        <span>
                          ثانياً: الخيارات الاختيارية (أوزان، باركود، كرتون)
                        </span>
                      </span>
                      <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-[#143d29] bg-white px-3 py-1.5 rounded-xl border border-[#dec075]">
                        <input
                          type="checkbox"
                          checked={newProdWeightEnabled}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setNewProdWeightEnabled(checked);
                            if (checked && newProdKgPrice === 0) {
                              const base = Math.max(
                                0,
                                Number(newProdBasePrice) || 0
                              );
                              setNewProdKgPrice(base);
                              setNewProdHalfKgPrice(Math.round(base / 2));
                              setNewProdQuarterKgPrice(Math.round(base / 4));
                            }
                          }}
                          className="rounded accent-[#143d29]"
                        />
                        <span>
                          تفعيل خيارات الوزن (كيلو / نصف كيلو / ربع)
                        </span>
                      </label>
                    </div>

                    {newProdWeightEnabled && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white p-3 rounded-xl border border-[#e7cf91]">
                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            سعر الكيلو (اختياري — ر.ي)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={newProdKgPrice}
                            onChange={(e) =>
                              setNewProdKgPrice(
                                Math.max(
                                  0,
                                  Math.round(Number(e.target.value) || 0)
                                )
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            سعر نصف كيلو (اختياري — ر.ي)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={newProdHalfKgPrice}
                            onChange={(e) =>
                              setNewProdHalfKgPrice(
                                Math.max(
                                  0,
                                  Math.round(Number(e.target.value) || 0)
                                )
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            سعر ربع كيلو (اختياري — ر.ي)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={newProdQuarterKgPrice}
                            onChange={(e) =>
                              setNewProdQuarterKgPrice(
                                Math.max(
                                  0,
                                  Math.round(Number(e.target.value) || 0)
                                )
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          حبات الكرتون (اختياري)
                        </label>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          value={newProdUnitsPerCarton}
                          onChange={(e) =>
                            setNewProdUnitsPerCarton(
                              Math.max(
                                1,
                                Math.round(Number(e.target.value) || 1)
                              )
                            )
                          }
                          className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          سعر الكرتون (اختياري — ر.ي)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={newProdCartonPrice}
                          onChange={(e) =>
                            setNewProdCartonPrice(
                              Math.max(
                                0,
                                Math.round(Number(e.target.value) || 0)
                              )
                            )
                          }
                          className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          باركود الكرتون (اختياري)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            ref={stockCartonBarcodeRef}
                            type="text"
                            value={newProdCartonBc}
                            onChange={(e) => setNewProdCartonBc(e.target.value)}
                            placeholder="كتابة أو كاميرا"
                            className="flex-1 min-w-0 rounded-xl border border-[#c7d6cd] bg-white px-3 py-2"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setCameraTargetField("carton");
                              setCameraModalOpen(true);
                            }}
                            className={`px-2.5 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] flex items-center justify-center`}
                            title="مسح باركود الكرتون بالكاميرا"
                          >
                            <Camera
                              className={`w-4 h-4 ${currentTheme.accentText}`}
                            />
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          باركود الحبة (اختياري)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            ref={stockUnitBarcodeRef}
                            type="text"
                            value={newProdUnitBc}
                            onChange={(e) => setNewProdUnitBc(e.target.value)}
                            placeholder="كتابة أو كاميرا"
                            className="flex-1 min-w-0 rounded-xl border border-[#c7d6cd] bg-white px-3 py-2"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setCameraTargetField("unit");
                              setCameraModalOpen(true);
                            }}
                            className={`px-2.5 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] flex items-center justify-center`}
                            title="مسح باركود الحبة بالكاميرا"
                          >
                            <Camera
                              className={`w-4 h-4 ${currentTheme.accentText}`}
                            />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          قسم / نوع حر (اختياري)
                        </label>
                        <input
                          type="text"
                          value={newProdCategoryTag}
                          onChange={(e) =>
                            setNewProdCategoryTag(e.target.value)
                          }
                          placeholder="مثال: عطارة / تموينات / عام"
                          className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          وصف أو ملاحظة (اختياري)
                        </label>
                        <input
                          type="text"
                          value={newProdExtra}
                          onChange={(e) => setNewProdExtra(e.target.value)}
                          placeholder="مثال: وزن / مقاس / رائحة"
                          className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2"
                        />
                      </div>

                      {isOwner && (
                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            التكلفة (للمالك فقط — ر.ي)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={newProdCost}
                            onChange={(e) =>
                              setNewProdCost(
                                Math.max(
                                  0,
                                  Math.round(Number(e.target.value) || 0)
                                )
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="submit"
                    className={`px-5 py-2.5 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] text-xs font-extrabold`}
                  >
                    حفظ الصنف في المخزون
                  </button>
                  <span className="text-[11px] text-[#5c7367]">
                    يدعم الكتابة المباشرة، أو الكاميرا، أو قارئ الباركود الخارجي.
                  </span>
                </div>

                {stockNotice && (
                  <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3 py-2 text-xs font-semibold text-[#5d420f]">
                    {stockNotice}
                  </div>
                )}
              </form>

              <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setStockFilter("all")}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                        stockFilter === "all"
                          ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                          : "bg-[#f4f7f5] text-[#3a5246] border-[#d6e2da]"
                      }`}
                    >
                      كل المخزون ({products.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStockFilter("low")}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                        stockFilter === "low"
                          ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                          : "bg-[#f4f7f5] text-[#3a5246] border-[#d6e2da]"
                      }`}
                    >
                      النواقص ({lowStockItems.length})
                    </button>
                  </div>

                  <input
                    type="text"
                    value={stockSearch}
                    onChange={(e) => setStockSearch(e.target.value)}
                    placeholder="بحث باسم الصنف أو باركود الكرتون أو الحبة..."
                    className="w-full sm:w-72 rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-1.5 text-xs"
                  />
                </div>

                <div className="divide-y divide-[#eef3f0]">
                  {visibleStockProducts.length === 0 ? (
                    <p className="text-xs text-[#5c7367] py-6 text-center">
                      لا توجد أصناف مطابقة للبحث أو الفلتر الحالي.
                    </p>
                  ) : (
                    visibleStockProducts.map((p) => {
                      const isLow = p.stockUnits <= p.minStockUnits;
                      return (
                        <div
                          key={p.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="font-bold text-sm text-[#132a1e] flex flex-wrap items-center gap-2">
                              <span>{p.name}</span>
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#f3f7f4] text-[#274636] border border-[#dce6e0]">
                                {p.extraField}
                              </span>
                              {p.weightEnabled && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#fdf6e4] text-[#7a540e] border border-[#e3c67d] font-bold">
                                  أوزان: كيلو {yer(p.kgPriceYer || 0)} • نص{" "}
                                  {yer(p.halfKgPriceYer || 0)} • ربع{" "}
                                  {yer(p.quarterKgPriceYer || 0)}
                                </span>
                              )}
                              {isLow && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 font-bold">
                                  ناقص
                                </span>
                              )}
                            </div>
                            <div className="text-[#52695d]">
                              المخزون: <strong>{p.stockUnits}</strong> (حد النواقص:{" "}
                              {p.minStockUnits}) • البيع: {yer(p.unitPriceYer)} •
                              كرتون ({p.unitsPerCarton}):{" "}
                              {yer(p.cartonPriceYer)}
                              {isOwner
                                ? ` • التكلفة: ${yer(p.unitCostYer)}`
                                : ""}
                            </div>
                            <div className="text-[11px] text-[#6d8277]">
                              باركود حبة: {p.unitBarcode} • باركود كرتون:{" "}
                              {p.cartonBarcode}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleQuickRestock(p, "unit")}
                              className={`px-2.5 py-1.5 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-bold flex items-center gap-1`}
                            >
                              <PackagePlus
                                className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                              />
                              <span>توريد حبة (موقوف مؤقتاً)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickRestock(p, "carton")}
                              className="px-2.5 py-1.5 rounded-xl bg-[#fdf6e4] hover:bg-[#faecc8] text-[#7a540e] border border-[#e3c67d] font-bold"
                            >
                              توريد كرتون ({p.unitsPerCarton}) — موقوف
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicateProduct(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-[#f4f7f5] hover:bg-[#e7efe9] text-[#143d29] border border-[#c8d8ce] font-bold flex items-center gap-1"
                            >
                              <Copy className="w-3.5 h-3.5 text-[#c99b3b]" />
                              <span>نسخ</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "expenses" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white rounded-2xl border border-[#dce6e0] p-3.5 shadow-sm">
                  <div className="text-xs text-[#52695d] flex items-center justify-between font-bold">
                    <span>مصاريف تشغيلية (ر.ي)</span>
                    <ArrowUpRight className="w-4 h-4 text-[#143d29]" />
                  </div>
                  <div className="text-base font-extrabold text-[#143d29] mt-1">
                    {yer(expenseSummary.operatingYer)}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-[#e5c982] p-3.5 shadow-sm">
                  <div className="text-xs text-[#5d420f] flex items-center justify-between font-bold">
                    <span>مصاريف تشغيلية (ر.س)</span>
                    <ArrowUpRight className="w-4 h-4 text-[#b7892b]" />
                  </div>
                  <div className="text-base font-extrabold text-[#7a540e] mt-1">
                    {formatMoney(expenseSummary.operatingSar, "SAR")}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-[#dce6e0] p-3.5 shadow-sm">
                  <div className="text-xs text-[#52695d] flex items-center justify-between font-bold">
                    <span>سحب من المحل (ر.ي)</span>
                    <ArrowDownLeft className="w-4 h-4 text-[#1b6b43]" />
                  </div>
                  <div className="text-base font-extrabold text-[#143d29] mt-1">
                    {yer(expenseSummary.withdrawalsYer)}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-[#e5c982] p-3.5 shadow-sm">
                  <div className="text-xs text-[#5d420f] flex items-center justify-between font-bold">
                    <span>سحب من المحل (ر.س)</span>
                    <ArrowDownLeft className="w-4 h-4 text-[#b7892b]" />
                  </div>
                  <div className="text-base font-extrabold text-[#7a540e] mt-1">
                    {formatMoney(expenseSummary.withdrawalsSar, "SAR")}
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef3f0] pb-2.5">
                  <h2 className="font-bold text-sm text-[#143d29] flex items-center gap-1.5">
                    <Wallet className="w-4 h-4 text-[#c99b3b]" />
                    <span>تسجيل مصروف تشغيلي أو سحب من المحل</span>
                  </h2>
                  <div className="flex items-center gap-1.5 text-xs">
                    {(["مصروف تشغيلي", "سحب من المحل"] as ExpenseKind[]).map(
                      (kind) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => setExpCategory(kind)}
                          className={`px-3 py-1.5 rounded-xl font-bold border transition ${
                            expCategory === kind
                              ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                              : "bg-[#f4f7f5] text-[#3a5246] border-[#d6e2da]"
                          }`}
                        >
                          {kind}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <form
                  onSubmit={handleAddExpense}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs"
                >
                  <input
                    type="text"
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                    placeholder={
                      expCategory === "سحب من المحل"
                        ? "سبب السحب أو المستلم (مثال: سحب مالك)"
                        : "بيان المصروف (مثال: كهرباء، إيجار، نظافة)"
                    }
                    className="lg:col-span-2 rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2"
                  />

                  <select
                    value={expCurrency}
                    onChange={(e) =>
                      setExpCurrency(e.target.value as CurrencyCode)
                    }
                    className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                  >
                    <option value="YER">يمني (ر.ي)</option>
                    <option value="SAR">سعودي (ر.س)</option>
                  </select>

                  <select
                    value={expChannel}
                    onChange={(e) => setExpChannel(e.target.value)}
                    className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                  >
                    {wallets.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={expAmount || ""}
                    onChange={(e) =>
                      setExpAmount(Number(e.target.value) || 0)
                    }
                    placeholder="المبلغ"
                    className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                  />

                  <button
                    type="submit"
                    className={`px-3.5 py-2 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold whitespace-nowrap`}
                  >
                    حفظ القيد
                  </button>

                  <input
                    type="text"
                    value={expNote}
                    onChange={(e) => setExpNote(e.target.value)}
                    placeholder="ملاحظة إضافية (اختياري)"
                    className="sm:col-span-2 lg:col-span-6 rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2"
                  />
                </form>

                {expNotice && (
                  <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3 py-2 text-xs font-semibold text-[#5d420f]">
                    {expNotice}
                  </div>
                )}

                <div className="pt-2 border-t border-[#eef3f0] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["ALL", "الكل"],
                          ["مصروف تشغيلي", "مصاريف تشغيلية"],
                          ["سحب من المحل", "سحب من المحل"],
                        ] as const
                      ).map(([key, lbl]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setExpFilterKind(key)}
                          className={`px-2.5 py-1 rounded-xl font-bold border ${
                            expFilterKind === key
                              ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                              : "bg-[#f4f7f5] text-[#3a5246] border-[#d6e2da]"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}

                      <select
                        value={expFilterCurrency}
                        onChange={(e) =>
                          setExpFilterCurrency(
                            e.target.value as "ALL" | CurrencyCode
                          )
                        }
                        className="rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-2.5 py-1 font-bold"
                      >
                        <option value="ALL">كل العملات</option>
                        <option value="YER">ر.ي فقط</option>
                        <option value="SAR">ر.س فقط</option>
                      </select>
                    </div>

                    <input
                      type="text"
                      value={expSearch}
                      onChange={(e) => setExpSearch(e.target.value)}
                      placeholder="بحث في البيان أو المحفظة أو الملاحظة..."
                      className="w-full sm:w-64 rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-1.5 text-xs"
                    />
                  </div>

                  <div className="divide-y divide-[#eef3f0] text-xs">
                    {filteredExpenses.length === 0 ? (
                      <p className="text-[#5c7367] py-6 text-center">
                        لا توجد قيود مطابقة للعرض الحالي.
                      </p>
                    ) : (
                      filteredExpenses.map((ex) => (
                        <div
                          key={ex.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm text-[#132a1e]">
                                {ex.title}
                              </span>
                              {ex.isVoided && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold border bg-red-50 text-red-700 border-red-200">
                                  ملغي
                                </span>
                              )}
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${
                                  ex.category === "سحب من المحل"
                                    ? "bg-[#fdf6e4] text-[#7a540e] border-[#e3c67d]"
                                    : "bg-[#f3f7f4] text-[#143d29] border-[#c8d8ce]"
                                }`}
                              >
                                {ex.category}
                              </span>
                            </div>
                            <div className="text-[#5c7367]">
                              {ex.channel} • {ex.dateLabel}
                              {ex.note ? ` • ${ex.note}` : ""}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-sm text-[#143d29]">
                              {formatMoney(ex.amount, ex.currency)}
                            </span>
                            {!ex.isVoided && (
                              <button
                                type="button"
                                onClick={() => handleDeleteExpense(ex.id)}
                                className="p-1.5 rounded-lg text-red-700 hover:bg-red-50"
                                title="إلغاء القيد"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "invoices" && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-[#dce6e0] p-3 shadow-sm flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setInvoicesSubTab("suppliers")}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border flex items-center gap-1.5 transition ${
                      invoicesSubTab === "suppliers"
                        ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                        : "bg-[#f4f7f5] text-[#3a5246] border-[#d6e2da]"
                    }`}
                  >
                    <Truck
                      className={`w-4 h-4 ${currentTheme.accentText}`}
                    />
                    <span>
                      الموردين وفواتير التوريد ({supplierBills.filter((item) => !item.isVoided).length})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setInvoicesSubTab("sales")}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border flex items-center gap-1.5 transition ${
                      invoicesSubTab === "sales"
                        ? `${currentTheme.primaryBg} text-[#fdfaf0] border-[#c99b3b]`
                        : "bg-[#f4f7f5] text-[#3a5246] border-[#d6e2da]"
                    }`}
                  >
                    <Receipt
                      className={`w-4 h-4 ${currentTheme.accentText}`}
                    />
                    <span>فواتير المبيع للزبائن ({invoices.length})</span>
                  </button>
                </div>
              </div>

              {invoicesSubTab === "suppliers" ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="bg-white rounded-2xl border border-[#dce6e0] p-3.5 shadow-sm">
                      <div className="text-xs text-[#52695d] font-bold">
                        إجمالي ما أُخذ من الموردين (ر.ي)
                      </div>
                      <div className="text-base font-extrabold text-[#143d29] mt-1">
                        {yer(supplierSummary.takenYer)}
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-[#e5c982] p-3.5 shadow-sm">
                      <div className="text-xs text-[#5d420f] font-bold">
                        دين متبقي للموردين (ر.ي)
                      </div>
                      <div className="text-base font-extrabold text-[#7a540e] mt-1">
                        {yer(supplierSummary.debtYer)}
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-[#dce6e0] p-3.5 shadow-sm">
                      <div className="text-xs text-[#52695d] font-bold">
                        إجمالي ما أُخذ من الموردين (ر.س)
                      </div>
                      <div className="text-base font-extrabold text-[#143d29] mt-1">
                        {formatMoney(supplierSummary.takenSar, "SAR")}
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-[#e5c982] p-3.5 shadow-sm">
                      <div className="text-xs text-[#5d420f] font-bold">
                        دين متبقي للموردين (ر.س)
                      </div>
                      <div className="text-base font-extrabold text-[#7a540e] mt-1">
                        {formatMoney(supplierSummary.debtSar, "SAR")}
                      </div>
                    </div>
                  </div>

                  <form
                    onSubmit={handleAddSupplierBill}
                    className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3 text-xs"
                  >
                    <div className="flex items-center justify-between border-b border-[#eef3f0] pb-2">
                      <h2 className="font-bold text-sm text-[#143d29] flex items-center gap-1.5">
                        <Truck className="w-4 h-4 text-[#c99b3b]" />
                        <span>
                          إضافة فاتورة / حساب مورد (التاجر والمورد والدين)
                        </span>
                      </h2>
                      <span className="text-[11px] font-bold text-[#1b6b43]">
                        الدين المتبقي له:{" "}
                        {formatMoney(
                          Math.max(
                            0,
                            (Number(supTakenAmount) || 0) -
                              (Number(supPaidAmount) || 0)
                          ),
                          supCurrency
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          اسم التاجر / المحل *
                        </label>
                        <input
                          type="text"
                          value={supMerchantName}
                          onChange={(e) => setSupMerchantName(e.target.value)}
                          placeholder="مثال: محمد التاجر / محل النور"
                          className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-semibold"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          اسم المورد *
                        </label>
                        <input
                          type="text"
                          value={supSupplierName}
                          onChange={(e) => setSupSupplierName(e.target.value)}
                          placeholder="مثال: شركة السلام للتوريد"
                          className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-semibold"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          رقم المورد (اختياري)
                        </label>
                        <input
                          type="text"
                          value={supSupplierPhone}
                          onChange={(e) => setSupSupplierPhone(e.target.value)}
                          placeholder="77xxxxxxx"
                          className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          العملة
                        </label>
                        <select
                          value={supCurrency}
                          onChange={(e) =>
                            setSupCurrency(e.target.value as CurrencyCode)
                          }
                          className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                        >
                          <option value="YER">ريال يمني (ر.ي)</option>
                          <option value="SAR">ريال سعودي (ر.س)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          كم أخذ منه (إجمالي الفاتورة) *
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={supTakenAmount || ""}
                          onChange={(e) =>
                            setSupTakenAmount(Number(e.target.value) || 0)
                          }
                          placeholder="مثال: 150000"
                          className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          المدفوع للمورد الآن
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={supPaidAmount || ""}
                          onChange={(e) =>
                            setSupPaidAmount(Number(e.target.value) || 0)
                          }
                          placeholder="0 إذا كامل الفاتورة دين"
                          className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2 font-bold"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#274636] mb-1">
                          ملاحظة / بيان الفاتورة (اختياري)
                        </label>
                        <input
                          type="text"
                          value={supNote}
                          onChange={(e) => setSupNote(e.target.value)}
                          placeholder="مثال: دفعة سكر ودقيق..."
                          className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-2"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="submit"
                        className={`px-5 py-2.5 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold`}
                      >
                        حفظ فاتورة المورد
                      </button>
                      <span className="text-[11px] text-[#5c7367]">
                        يُحسب «كم عنده له دين» تلقائياً من (كم أخذ منه − المدفوع).
                      </span>
                    </div>

                    {supNotice && (
                      <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3 py-2 font-semibold text-[#5d420f]">
                        {supNotice}
                      </div>
                    )}
                  </form>

                  <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold text-sm text-[#143d29]">
                        سجل الموردين وفواتير التوريد (
                        {filteredSupplierBills.length})
                      </h3>
                      <input
                        type="text"
                        value={supSearch}
                        onChange={(e) => setSupSearch(e.target.value)}
                        placeholder="ابحث باسم التاجر أو المورد أو الملاحظة..."
                        className="w-full sm:w-72 rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3 py-1.5 text-xs"
                      />
                    </div>

                    {filteredSupplierBills.length === 0 ? (
                      <p className="text-[#5c7367] py-6 text-center">
                        لا توجد فواتير موردين مطابقة للبحث.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#eef3f0]">
                        {filteredSupplierBills.map((sb) => {
                          const isEditingRow = activeSupplierPayId === sb.id;
                          return (
                            <div key={sb.id} className="py-3.5 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="space-y-0.5">
                                  <div className="font-bold text-sm text-[#132a1e] flex flex-wrap items-center gap-2">
                                    <span>المورد: {sb.supplierName}</span>
                                    <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#f3f7f4] text-[#143d29] border border-[#c8d8ce]">
                                      التاجر: {sb.merchantName}
                                    </span>
                                  </div>
                                  <div className="text-[#52695d]">
                                    {sb.id} • {sb.note} • {sb.createdAt}
                                    {sb.isVoided ? " • ملغي" : ""}
                                    {sb.supplierPhone
                                      ? ` • هاتف: ${sb.supplierPhone}`
                                      : ""}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="px-2.5 py-1.5 rounded-xl bg-[#f4f7f5] border border-[#dce6e0] font-extrabold text-[#143d29]">
                                    أخذ منه:{" "}
                                    {formatMoney(sb.takenAmount, sb.currency)}
                                  </span>
                                  <span className="px-2.5 py-1.5 rounded-xl bg-[#fdfaf0] border border-[#e5c982] font-extrabold text-[#7a540e]">
                                    دين له:{" "}
                                    {formatMoney(sb.debtAmount, sb.currency)}
                                  </span>
                                  {!sb.isVoided && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveSupplierPayId(
                                            isEditingRow ? null : sb.id
                                          );
                                          setSupplierExtraTakenAmount(0);
                                          setSupplierExtraPayAmount(0);
                                        }}
                                        className={`px-2.5 py-1.5 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-bold`}
                                      >
                                        سداد / توريد إضافي
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteSupplierBill(sb.id)}
                                        className="p-1.5 rounded-lg text-red-700 hover:bg-red-50"
                                        title="إلغاء سجل المورد"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>

                              {isEditingRow && (
                                <div className="rounded-xl bg-[#fafcfb] border border-[#dce6e0] p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                                  <div>
                                    <label className="block font-bold text-[#274636] mb-1">
                                      أخذ منه إضافي (
                                      {sb.currency === "SAR" ? "ر.س" : "ر.ي"})
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      step={1}
                                      value={supplierExtraTakenAmount || ""}
                                      onChange={(e) =>
                                        setSupplierExtraTakenAmount(
                                          Number(e.target.value) || 0
                                        )
                                      }
                                      className="w-full rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 font-bold"
                                    />
                                  </div>

                                  <div>
                                    <label className="block font-bold text-[#274636] mb-1">
                                      سداد للمورد الآن (
                                      {sb.currency === "SAR" ? "ر.س" : "ر.ي"})
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      step={1}
                                      value={supplierExtraPayAmount || ""}
                                      onChange={(e) =>
                                        setSupplierExtraPayAmount(
                                          Number(e.target.value) || 0
                                        )
                                      }
                                      className="w-full rounded-lg border border-[#c7d6cd] bg-white px-2.5 py-1.5 font-bold"
                                    />
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateSupplierRecord(
                                        sb.id,
                                        supplierExtraTakenAmount,
                                        supplierExtraPayAmount
                                      )
                                    }
                                    className={`py-2 px-3 rounded-lg ${currentTheme.primaryBg} text-[#fdfaf0] font-extrabold`}
                                  >
                                    تحديث الحساب
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  className={`grid grid-cols-1 ${
                    session.desktopViewMode ? "grid-cols-2" : "lg:grid-cols-2"
                  } gap-4 items-start`}
                >
                  <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-2">
                    <h2 className="font-bold text-sm text-[#143d29]">
                      سجل فواتير المبيع ({invoices.length})
                    </h2>
                    <div className="divide-y divide-[#eef3f0] text-xs">
                      {invoices.map((inv) => (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => setSelectedInvoice(inv)}
                          className={`w-full py-2.5 flex items-center justify-between text-right px-2.5 rounded-xl transition ${
                            selectedInvoice?.id === inv.id
                              ? "bg-[#f2f7f4] border border-[#c8d8ce]"
                              : "hover:bg-[#fafcfb]"
                          }`}
                        >
                          <div>
                            <div className="font-bold text-[#132a1e]">
                              {inv.id} — {inv.customerName}
                            </div>
                            <div className="text-[#5c7367]">
                              {inv.paymentMethodLabel} • {inv.createdAt}
                            </div>
                          </div>
                          <span className="font-extrabold text-[#143d29]">
                            {formatMoney(inv.total, inv.currency)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="font-bold text-sm text-[#143d29] flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-[#c99b3b]" />
                        <span>
                          الفاتورة الصادرة للزبون (بدون أرباح أو تكاليف)
                        </span>
                      </h2>
                      {selectedInvoice && (
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="px-3 py-1 rounded-xl bg-[#f4f7f5] border border-[#c8d8ce] text-xs font-bold flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5 text-[#143d29]" />
                          <span>طباعة الفاتورة</span>
                        </button>
                      )}
                    </div>

                    {!selectedInvoice ? (
                      <p className="text-xs text-[#5c7367] py-6 text-center">
                        اختر فاتورة لعرضها.
                      </p>
                    ) : (
                      <div className="rounded-2xl border border-[#e0e9e4] bg-[#fafcfb] p-4 space-y-2.5 text-xs">
                        <div className="border-b border-[#e5ede8] pb-2 flex justify-between">
                          <div>
                            <div className="font-extrabold text-sm text-[#143d29]">
                              {session.storeName}
                            </div>
                            <div className="text-[#52695d]">
                              {session.governorate}
                              {session.district ? ` — ${session.district}` : ""}
                            </div>
                          </div>
                          <div className="text-left">
                            <div className="font-bold">{selectedInvoice.id}</div>
                            <div className="text-[#52695d]">
                              {selectedInvoice.createdAt}
                            </div>
                          </div>
                        </div>

                        <div className="flex justify-between font-semibold">
                          <span>العميل: {selectedInvoice.customerName}</span>
                          <span>
                            طريقة الدفع: {selectedInvoice.paymentMethodLabel}
                          </span>
                        </div>

                        <div className="divide-y divide-[#eef3f0] border-y border-[#eef3f0] py-1">
                          {selectedInvoice.lines.map((l, i) => {
                            const linePriceYer = getLineUnitPriceYer(l);
                            const lineDisplay =
                              selectedInvoice.currency === "SAR"
                                ? Math.round(
                                    (l.qty * linePriceYer) /
                                      Math.max(1, sarToYerRate)
                                  )
                                : l.qty * linePriceYer;
                            return (
                              <div
                                key={i}
                                className="py-1.5 flex justify-between"
                              >
                                <span>
                                  {l.name} ({l.qty}{" "}
                                  {getSaleOptionLabel(l.saleMode)})
                                </span>
                                <span className="font-bold">
                                  {formatMoney(
                                    lineDisplay,
                                    selectedInvoice.currency
                                  )}
                                </span>
                              </div>
                            );
                          })}
                        </div>

                        <div className="space-y-1 pt-1">
                          <div className="flex justify-between">
                            <span>الخصم:</span>
                            <span>
                              {formatMoney(
                                selectedInvoice.discount,
                                selectedInvoice.currency
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between font-extrabold text-sm text-[#143d29]">
                            <span>الإجمالي:</span>
                            <span>
                              {formatMoney(
                                selectedInvoice.total,
                                selectedInvoice.currency
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between font-semibold text-[#1b6b43]">
                            <span>المدفوع:</span>
                            <span>
                              {formatMoney(
                                selectedInvoice.paid,
                                selectedInvoice.currency
                              )}
                            </span>
                          </div>
                          {selectedInvoice.due > 0 && (
                            <div className="flex justify-between font-bold text-[#7a540e]">
                              <span>المتبقي آجل:</span>
                              <span>
                                {formatMoney(
                                  selectedInvoice.due,
                                  selectedInvoice.currency
                                )}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* التقرير المالي المطور والمفصل */}
          {activeTab === "reports" && (
            <div className="space-y-4">
              <div className="bg-white rounded-3xl border border-[#dce6e0] shadow-sm overflow-hidden">
                <div
                  className={`${currentTheme.primaryBg} text-[#fdfaf0] px-5 py-4 border-b border-[#c99b3b]/60 flex flex-wrap items-center justify-between gap-3`}
                >
                  <div>
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/25 text-[#fef08a] text-[11px] font-bold border border-[#eab308]/40 mb-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>كشف مالي تفصيلي للمالك</span>
                    </div>
                    <h2 className="font-extrabold text-base sm:text-lg leading-snug">
                      التقرير المالي — {session.storeName}
                    </h2>
                    <p className="text-xs text-[#dcebe3]">
                      {session.governorate}
                      {session.district ? ` — ${session.district}` : ""} •{" "}
                      {session.activity} • سعر الصرف المعتمد:{" "}
                      {sarToYerRate.toLocaleString("en-US")} ر.ي / ر.س
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={handleCopyFinancialSummary}
                          className="px-3 py-2 rounded-xl bg-[#fef08a] hover:bg-[#fde047] text-[#132a1e] text-xs font-extrabold flex items-center gap-1.5 transition"
                        >
                          {reportCopied ? (
                            <Check className="w-3.5 h-3.5 text-[#1b6b43]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {reportCopied ? "تم نسخ الملخص" : "نسخ التقرير"}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => window.print()}
                          className={`px-3 py-2 rounded-xl ${currentTheme.badgeBg} text-[#fdfaf0] border border-[#c99b3b]/50 text-xs font-bold flex items-center gap-1.5 transition`}
                        >
                          <Printer
                            className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                          />
                          <span>طباعة</span>
                        </button>
                      </>
                    )}

                    {!isOwner && (
                      <span className="text-xs px-3 py-1.5 rounded-xl bg-black/25 text-[#fef08a] border border-[#eab308]/40 font-bold flex items-center gap-1">
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>محجوب في وضع الكاشير</span>
                      </span>
                    )}
                  </div>
                </div>

                {!isOwner ? (
                  <div className="p-8 text-center space-y-3 bg-[#fafcfb]">
                    <div className="w-12 h-12 rounded-2xl bg-[#fdfaf0] border border-[#e5c982] flex items-center justify-center mx-auto text-[#b7892b]">
                      <Lock className="w-6 h-6" />
                    </div>
                    <p className="text-sm font-extrabold text-[#143d29]">
                      التقارير المالية والأرباح والتكاليف والأرصدة محمية برمز المالك
                    </p>
                    <p className="text-xs text-[#5c7367] max-w-md mx-auto">
                      يمكنك الانتقال إلى وضع المالك لإظهار كشف السيولة، صافي الربح، ديون العملاء والموردين، والتحويلات الداخلية.
                    </p>
                    <button
                      type="button"
                      onClick={handleRoleToggle}
                      className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] text-xs font-extrabold`}
                    >
                      <Unlock
                        className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                      />
                      <span>فتح وضع المالك (PIN)</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-4 sm:p-5 space-y-5">
                    {/* البطاقة الرئيسية لصافي الربح والمبيعات */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
                      <div
                        className={`lg:col-span-2 rounded-2xl ${currentTheme.primaryBg} text-[#fdfaf0] p-4 sm:p-5 border border-[#c99b3b]/70 flex flex-col justify-between gap-4`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-xs font-bold text-[#d9e9e0]">
                              صافي الربح التقديري (بعد التكاليف والمصاريف والسحب)
                            </span>
                            <div className="text-2xl sm:text-3xl font-black text-[#fef08a] mt-1">
                              {yer(financialTotals.netProfitYer)}
                            </div>
                          </div>
                          <span className="px-3 py-1 rounded-full bg-black/25 text-[#fef08a] text-xs font-extrabold border border-[#eab308]/40">
                            تحصيل {financialTotals.collectionRatePct}%
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/15 text-xs">
                          <div>
                            <span className="text-[#cde0d6] block">
                              إجمالي المبيعات (ر.ي)
                            </span>
                            <strong className="text-white text-sm">
                              {yer(financialTotals.totalSalesYerAll)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#cde0d6] block">
                              تكلفة البضاعة
                            </span>
                            <strong className="text-white text-sm">
                              {yer(financialTotals.totalCostYer)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#cde0d6] block">
                              مصاريف وسحب (مكافئ)
                            </span>
                            <strong className="text-[#fef08a] text-sm">
                              {yer(financialTotals.totalExpensesYerAll)}
                            </strong>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-2xl bg-[#fdfaf0] border border-[#e5c982] p-4 flex flex-col justify-between gap-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-extrabold text-sm text-[#7a540e]">
                            ملخص النشاط السريع
                          </span>
                          <TrendingUp className="w-4 h-4 text-[#b7892b]" />
                        </div>
                        <div className="space-y-2 divide-y divide-[#efe0b5]">
                          <div className="pt-1 flex justify-between">
                            <span className="text-[#6c4b0c]">
                              عدد الفواتير الصادرة:
                            </span>
                            <strong className="text-[#143d29]">
                              {invoices.length} فاتورة
                            </strong>
                          </div>
                          <div className="pt-1.5 flex justify-between">
                            <span className="text-[#6c4b0c]">
                              إجمالي الربح الإجمالي:
                            </span>
                            <strong className="text-[#143d29]">
                              {yer(financialTotals.grossProfitYer)}
                            </strong>
                          </div>
                          <div className="pt-1.5 flex justify-between">
                            <span className="text-[#6c4b0c]">
                              الأصناف منخفضة المخزون:
                            </span>
                            <strong
                              className={
                                lowStockItems.length > 0
                                  ? "text-red-700"
                                  : "text-[#1b6b43]"
                              }
                            >
                              {lowStockItems.length} صنف
                            </strong>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* كشف السيولة التفصيلي لكل عملة */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="rounded-2xl border border-[#d6e3db] bg-[#f9fcfa] p-4 space-y-3">
                        <div className="flex items-center justify-between border-b border-[#e3ece7] pb-2">
                          <div className="flex items-center gap-2">
                            <span className="w-8 h-8 rounded-xl bg-[#143d29] text-[#fef08a] flex items-center justify-center font-extrabold">
                              ر.ي
                            </span>
                            <div>
                              <div className="font-extrabold text-sm text-[#143d29]">
                                السيولة الفعلية — الريال اليمني
                              </div>
                              <div className="text-[11px] text-[#5c7367]">
                                الصندوق والمحافظ بالعملة اليمنية
                              </div>
                            </div>
                          </div>
                          <div className="text-base font-black text-[#143d29]">
                            {yer(financialTotals.yerVault)}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="bg-white rounded-xl p-2.5 border border-[#e3ece7]">
                            <span className="text-[#5c7367] block">
                              مبيعات محصلة
                            </span>
                            <strong className="text-[#1b6b43]">
                              +{yer(financialTotals.yerSalesFromInvoices)}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-[#e3ece7]">
                            <span className="text-[#5c7367] block">
                              تحصيلات ديون
                            </span>
                            <strong className="text-[#1b6b43]">
                              +{yer(debtCollectionsYer)}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-[#e3ece7]">
                            <span className="text-[#5c7367] block">
                              مصاريف وسحب
                            </span>
                            <strong className="text-red-700">
                              -{yer(financialTotals.yerExpenses)}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-[#e3ece7]">
                            <span className="text-[#5c7367] block">
                              صافي التحويل الداخلي
                            </span>
                            <strong className="text-[#143d29]">
                              {financialTotals.transferNetYer >= 0 ? "+" : ""}
                              {yer(financialTotals.transferNetYer)}
                            </strong>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-[#e5c982] bg-[#fdfaf2] p-4 space-y-3">
                        <div className="flex items-center justify-between border-b border-[#f0dfb0] pb-2">
                          <div className="flex items-center gap-2">
                            <span className="w-8 h-8 rounded-xl bg-[#7a540e] text-[#fef08a] flex items-center justify-center font-extrabold">
                              ر.س
                            </span>
                            <div>
                              <div className="font-extrabold text-sm text-[#7a540e]">
                                السيولة الفعلية — الريال السعودي
                              </div>
                              <div className="text-[11px] text-[#7a540e]/80">
                                الصندوق والمحافظ بالعملة السعودية
                              </div>
                            </div>
                          </div>
                          <div className="text-base font-black text-[#7a540e]">
                            {formatMoney(financialTotals.sarVault, "SAR")}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="bg-white rounded-xl p-2.5 border border-[#efe0b5]">
                            <span className="text-[#7a540e]/80 block">
                              مبيعات محصلة
                            </span>
                            <strong className="text-[#1b6b43]">
                              +
                              {formatMoney(
                                financialTotals.sarSalesFromInvoices,
                                "SAR"
                              )}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-[#efe0b5]">
                            <span className="text-[#7a540e]/80 block">
                              تحصيلات ديون
                            </span>
                            <strong className="text-[#1b6b43]">
                              +{formatMoney(debtCollectionsSar, "SAR")}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-[#efe0b5]">
                            <span className="text-[#7a540e]/80 block">
                              مصاريف وسحب
                            </span>
                            <strong className="text-red-700">
                              -{formatMoney(financialTotals.sarExpenses, "SAR")}
                            </strong>
                          </div>
                          <div className="bg-white rounded-xl p-2.5 border border-[#efe0b5]">
                            <span className="text-[#7a540e]/80 block">
                              صافي التحويل الداخلي
                            </span>
                            <strong className="text-[#7a540e]">
                              {financialTotals.transferNetSar >= 0 ? "+" : ""}
                              {formatMoney(
                                financialTotals.transferNetSar,
                                "SAR"
                              )}
                            </strong>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* الذمم: لنا عند العملاء vs علينا للموردين */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-2.5">
                        <div className="font-extrabold text-sm text-[#143d29] flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Users className="w-4 h-4 text-[#1b6b43]" />
                            <span>لنا عند العملاء (ديون مستحقة لنا)</span>
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#e9f3ed] text-[#143d29] font-bold">
                            {customers.length} عميل
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 pt-1 font-extrabold">
                          <div className="px-3 py-2 rounded-xl bg-white border border-[#dce6e0] text-[#143d29]">
                            <span className="block text-[11px] text-[#5c7367] font-semibold">
                              بالريال اليمني
                            </span>
                            {yer(financialTotals.totalReceivablesYer)}
                          </div>
                          <div className="px-3 py-2 rounded-xl bg-[#fdfaf0] border border-[#e5c982] text-[#7a540e]">
                            <span className="block text-[11px] text-[#7a540e]/80 font-semibold">
                              بالريال السعودي
                            </span>
                            {formatMoney(
                              financialTotals.totalReceivablesSar,
                              "SAR"
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-2xl bg-[#fdfaf0] border border-[#e5c982] p-4 space-y-2.5">
                        <div className="font-extrabold text-sm text-[#7a540e] flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Truck className="w-4 h-4 text-[#b7892b]" />
                            <span>علينا للموردين (ديون مستحقة عليهم)</span>
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#faecc8] text-[#7a540e] font-bold">
                            {supplierBills.length} سجل
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 pt-1 font-extrabold">
                          <div className="px-3 py-2 rounded-xl bg-white border border-[#e5c982] text-[#143d29]">
                            <span className="block text-[11px] text-[#5c7367] font-semibold">
                              بالريال اليمني
                            </span>
                            {yer(supplierSummary.debtYer)}
                          </div>
                          <div className="px-3 py-2 rounded-xl bg-white border border-[#e5c982] text-[#7a540e]">
                            <span className="block text-[11px] text-[#7a540e]/80 font-semibold">
                              بالريال السعودي
                            </span>
                            {formatMoney(supplierSummary.debtSar, "SAR")}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* أفضل الأصناف مبيعاً وتنبيهات النواقص */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-2.5">
                        <div className="font-extrabold text-sm text-[#143d29]">
                          الأصناف الأعلى إيراداً ومبيعاً
                        </div>
                        {financialTotals.topProductsByRevenue.length === 0 ? (
                          <p className="text-[#5c7367] py-3">
                            لا توجد مبيعات مسجلة بعد.
                          </p>
                        ) : (
                          <div className="divide-y divide-[#eef3f0]">
                            {financialTotals.topProductsByRevenue.map(
                              (tp, idx) => (
                                <div
                                  key={`${tp.name}-${idx}`}
                                  className="py-2 flex items-center justify-between"
                                >
                                  <span className="font-bold text-[#132a1e]">
                                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#143d29] text-[#fef08a] text-[10px] ml-1.5">
                                      {idx + 1}
                                    </span>
                                    {tp.name}{" "}
                                    <span className="text-[#5c7367] font-normal">
                                      (الكمية: {tp.qty})
                                    </span>
                                  </span>
                                  <span className="font-extrabold text-[#143d29]">
                                    {yer(tp.revenueYer)}
                                  </span>
                                </div>
                              )
                            )}
                          </div>
                        )}
                      </div>

                      <div className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-2.5">
                        <div className="font-extrabold text-sm text-[#143d29] flex items-center justify-between">
                          <span>مراقبة نواقص المخزون</span>
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">
                            {lowStockItems.length} ناقص
                          </span>
                        </div>
                        {lowStockItems.length === 0 ? (
                          <p className="text-[#1b6b43] font-semibold py-3">
                            جميع الأصناف متوفرة فوق الحد الأدنى الآمن.
                          </p>
                        ) : (
                          <div className="divide-y divide-[#eef3f0]">
                            {lowStockItems.slice(0, 5).map((item) => (
                              <div
                                key={item.id}
                                className="py-2 flex items-center justify-between"
                              >
                                <span className="font-bold text-[#132a1e]">
                                  {item.name}
                                </span>
                                <span className="font-extrabold text-[#7a540e]">
                                  المتبقي: {item.stockUnits} / الحد:{" "}
                                  {item.minStockUnits}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* التحويل الداخلي بين العملتين */}
                    <form
                      onSubmit={handleExecuteInternalTransfer}
                      className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-3 text-xs"
                    >
                      <div className="font-extrabold text-sm text-[#143d29] flex items-center gap-1.5">
                        <ArrowLeftRight className="w-4 h-4 text-[#c99b3b]" />
                        <span>تحويل داخلي بين الريال اليمني والسعودي</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            اتجاه التحويل
                          </label>
                          <select
                            value={transferDirection}
                            onChange={(e) =>
                              setTransferDirection(
                                e.target.value as "SAR_TO_YER" | "YER_TO_SAR"
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-2.5 py-2 font-bold"
                          >
                            <option value="SAR_TO_YER">
                              من سعودي (ر.س) إلى يمني (ر.ي)
                            </option>
                            <option value="YER_TO_SAR">
                              من يمني (ر.ي) إلى سعودي (ر.س)
                            </option>
                          </select>
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            المبلغ المحوَّل (
                            {transferDirection === "SAR_TO_YER"
                              ? "ر.س"
                              : "ر.ي"}
                            )
                          </label>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={transferSourceAmount || ""}
                            onChange={(e) =>
                              setTransferSourceAmount(
                                Math.max(
                                  0,
                                  Math.round(Number(e.target.value) || 0)
                                )
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-2.5 py-2 font-bold"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            سعر التحويل (ر.ي مقابل 1 ر.س)
                          </label>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={transferRate || ""}
                            onChange={(e) =>
                              setTransferRate(
                                Math.max(1, Number(e.target.value) || 1)
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-2.5 py-2 font-bold"
                          />
                        </div>

                        <button
                          type="submit"
                          className={`py-2 px-3.5 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold`}
                        >
                          تنفيذ التحويل الداخلي
                        </button>
                      </div>

                      <div className="text-[11px] font-bold text-[#274636]">
                        الناتج المتوقع:{" "}
                        {transferDirection === "SAR_TO_YER"
                          ? formatMoney(previewTargetAmount, "YER")
                          : formatMoney(previewTargetAmount, "SAR")}
                      </div>

                      {transferNotice && (
                        <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3 py-2 font-semibold text-[#5d420f]">
                          {transferNotice}
                        </div>
                      )}

                      {internalTransfers.length > 0 && (
                        <div className="divide-y divide-[#eef3f0] pt-2 border-t border-[#e5ede8]">
                          {internalTransfers.map((tr) => (
                            <div
                              key={tr.id}
                              className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="font-bold text-[#132a1e]">
                                {tr.direction === "SAR_TO_YER"
                                  ? `تحويل ${formatMoney(
                                      tr.sourceAmount,
                                      "SAR"
                                    )} إلى ${formatMoney(
                                      tr.targetAmount,
                                      "YER"
                                    )}`
                                  : `تحويل ${formatMoney(
                                      tr.sourceAmount,
                                      "YER"
                                    )} إلى ${formatMoney(
                                      tr.targetAmount,
                                      "SAR"
                                    )}`}
                              </span>
                              <span className="text-[#5c7367]">
                                سعر: {tr.rateUsed.toLocaleString("en-US")} •{" "}
                                {tr.dateLabel}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </form>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "settings" && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-[#dce6e0] p-4 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef3f0] pb-3">
                  <div>
                    <h2 className="font-bold text-sm sm:text-base text-[#143d29] flex items-center gap-1.5">
                      <Settings className="w-4 h-4 text-[#c99b3b]" />
                      <span>الإعدادات والتحكم الكامل والنسخ الاحتياطي</span>
                    </h2>
                    <p className="text-[11px] text-[#52695d] mt-0.5">
                      الرموز السرية، ألوان الواجهة، صلاحيات الكاشير، هوية المحل، المحافظ، وتصدير/استيراد البيانات.
                    </p>
                  </div>

                  {!isOwner && (
                    <span className="text-xs px-2.5 py-1 rounded-full bg-[#fdfaf0] text-[#7a540e] border border-[#e5c982] font-bold flex items-center gap-1">
                      <Lock className="w-3.5 h-3.5 text-[#b7892b]" />
                      <span>تعديل الإعدادات يتطلب وضع المالك</span>
                    </span>
                  )}
                </div>

                {!isOwner ? (
                  <div className="rounded-2xl bg-[#fafcfb] border border-dashed border-[#c9d8cf] p-6 text-center space-y-2.5">
                    <Lock className="w-6 h-6 text-[#c99b3b] mx-auto" />
                    <p className="text-sm font-bold text-[#143d29]">
                      لوحة الإعدادات والصلاحيات وتغيير الرموز والألوان مخصصة للمالك
                    </p>
                    <button
                      type="button"
                      onClick={handleRoleToggle}
                      className={`mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] text-xs font-extrabold`}
                    >
                      <Unlock
                        className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                      />
                      <span>فتح وضع المالك (PIN)</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4 text-xs">
                    {settingsNotice && (
                      <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3.5 py-2.5 font-bold text-[#5d420f]">
                        {settingsNotice}
                      </div>
                    )}

                    <form
                      onSubmit={handleSaveSecurityPins}
                      className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-3"
                    >
                      <div className="font-extrabold text-sm text-[#143d29] flex items-center gap-1.5">
                        <Key className="w-4 h-4 text-[#c99b3b]" />
                        <span>رموز الدخول (المالك والكاشير)</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            رمز PIN جديد للمالك (الحالي: {session.ownerPin})
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            value={settingsOwnerPinInput}
                            onChange={(e) =>
                              setSettingsOwnerPinInput(e.target.value)
                            }
                            placeholder="4 إلى 8 أرقام (اتركه فارغاً للإبقاء)"
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            رمز الكاشير (PIN)
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={settingsCashierPinInput}
                            onChange={(e) =>
                              setSettingsCashierPinInput(e.target.value)
                            }
                            placeholder="مثال: 0000 أو 1122"
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                          />
                        </div>

                        <div className="flex items-center justify-between bg-white px-3 py-2 rounded-xl border border-[#c7d6cd]">
                          <span className="font-bold text-[#274636]">
                            تفعيل رمز الكاشير عند الدخول
                          </span>
                          <input
                            type="checkbox"
                            checked={session.cashierPinEnabled}
                            onChange={(e) =>
                              setSession((prev) => ({
                                ...prev,
                                cashierPinEnabled: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-[#143d29]"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        className={`px-4 py-2 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold`}
                      >
                        حفظ رموز الدخول
                      </button>
                    </form>

                    <div className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-3">
                      <div className="font-extrabold text-sm text-[#143d29] flex items-center gap-1.5">
                        <Palette className="w-4 h-4 text-[#c99b3b]" />
                        <span>لون الواجهة والهوية البصرية</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {(
                          Object.entries(THEME_PRESETS) as Array<
                            [
                              ThemePresetId,
                              (typeof THEME_PRESETS)[ThemePresetId],
                            ]
                          >
                        ).map(([tId, preset]) => {
                          const selected = session.themeId === tId;
                          return (
                            <button
                              key={tId}
                              type="button"
                              onClick={() => {
                                setSession((prev) => ({
                                  ...prev,
                                  themeId: tId,
                                }));
                                setSettingsNotice(
                                  `تم تطبيق لون الواجهة: ${preset.label}`
                                );
                              }}
                              className={`p-3 rounded-2xl border text-right flex items-center justify-between gap-2 transition ${
                                selected
                                  ? "bg-[#fdfaf0] border-2 border-[#eab308] font-extrabold"
                                  : "bg-white border-[#c7d6cd] hover:bg-[#f4f7f5] font-bold"
                              }`}
                            >
                              <span className="text-[#132a1e]">
                                {preset.label}
                              </span>
                              <span
                                className={`w-6 h-6 rounded-full ${preset.primaryBg} border-2 border-[#eab308] shrink-0`}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-3">
                      <div className="font-extrabold text-sm text-[#143d29] flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#c99b3b]" />
                        <span>تحكم المالك بصلاحيات الكاشير وسلوك العمل</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {(
                          [
                            [
                              "allowDiscount",
                              "السماح للكاشير بتطبيق خصم على الفاتورة",
                            ],
                            [
                              "allowCreditSale",
                              "السماح للكاشير بإتمام البيع الآجل (الدين)",
                            ],
                            [
                              "showCustomerBalances",
                              "إظهار أرصدة العملاء المستحقة للكاشير",
                            ],
                            [
                              "showLowStockBadge",
                              "إظهار عداد نواقص المخزون في شريط التنقل",
                            ],
                            [
                              "showPrintPromptAfterSale",
                              "إظهار نافذة خيار الطباعة بعد كل فاتورة",
                            ],
                          ] as Array<[keyof CashierPermissions, string]>
                        ).map(([permKey, permLabel]) => (
                          <label
                            key={permKey}
                            className="flex items-center justify-between gap-2 bg-white px-3 py-2.5 rounded-xl border border-[#dce6e0] cursor-pointer"
                          >
                            <span className="font-bold text-[#132a1e]">
                              {permLabel}
                            </span>
                            <input
                              type="checkbox"
                              checked={session.cashierPermissions[permKey]}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setSession((prev) => ({
                                  ...prev,
                                  cashierPermissions: {
                                    ...prev.cashierPermissions,
                                    [permKey]: checked,
                                  },
                                }));
                              }}
                              className="w-4 h-4 accent-[#143d29]"
                            />
                          </label>
                        ))}

                        <label className="flex items-center justify-between gap-2 bg-white px-3 py-2.5 rounded-xl border border-[#dce6e0] cursor-pointer">
                          <span className="font-bold text-[#132a1e]">
                            تفعيل قارئ الباركود الخارجي تلقائياً
                          </span>
                          <input
                            type="checkbox"
                            checked={scannerModeEnabled}
                            onChange={(e) =>
                              setScannerModeEnabled(e.target.checked)
                            }
                            className="w-4 h-4 accent-[#143d29]"
                          />
                        </label>
                      </div>
                    </div>

                    <form
                      onSubmit={handleSaveStoreIdentitySettings}
                      className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-3"
                    >
                      <div className="font-extrabold text-sm text-[#143d29] flex items-center gap-1.5">
                        <Store className="w-4 h-4 text-[#c99b3b]" />
                        <span>هوية المحل والنشاط وموعد الإغلاق</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            اسم المحل
                          </label>
                          <input
                            type="text"
                            value={settingsStoreName}
                            onChange={(e) =>
                              setSettingsStoreName(e.target.value)
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-semibold"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            المحافظة
                          </label>
                          <select
                            value={settingsGovernorate}
                            onChange={(e) =>
                              setSettingsGovernorate(e.target.value)
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                          >
                            {YEMEN_GOVERNORATES.map((gov) => (
                              <option key={gov} value={gov}>
                                {gov}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            المديرية / المدينة
                          </label>
                          <input
                            type="text"
                            value={settingsDistrict}
                            onChange={(e) =>
                              setSettingsDistrict(e.target.value)
                            }
                            placeholder="اختياري"
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            النشاط الأساسي
                          </label>
                          <select
                            value={settingsActivity}
                            onChange={(e) =>
                              setSettingsActivity(
                                e.target.value as StoreActivity
                              )
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                          >
                            {STORE_ACTIVITIES.map((act) => (
                              <option key={act} value={act}>
                                {act}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block font-bold text-[#274636] mb-1">
                            موعد الإغلاق اليومي
                          </label>
                          <input
                            type="time"
                            value={settingsCloseTime}
                            onChange={(e) =>
                              setSettingsCloseTime(e.target.value)
                            }
                            className="w-full rounded-xl border border-[#c7d6cd] bg-white px-3 py-2 font-bold"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        className={`px-4 py-2 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-extrabold`}
                      >
                        حفظ هوية المحل
                      </button>
                    </form>

                    <div className="rounded-2xl bg-[#fafcfb] border border-[#dce6e0] p-4 space-y-3">
                      <div className="font-extrabold text-sm text-[#143d29] flex items-center gap-1.5">
                        <Wallet className="w-4 h-4 text-[#c99b3b]" />
                        <span>إدارة المحافظ وقنوات الدفع</span>
                      </div>

                      <form
                        onSubmit={handleAddSettingsWallet}
                        className="flex flex-wrap gap-2"
                      >
                        <input
                          type="text"
                          value={settingsNewWalletName}
                          onChange={(e) =>
                            setSettingsNewWalletName(e.target.value)
                          }
                          placeholder="اسم محفظة جديدة (مثال: كاك بنك، ون كاش، فلوسك)"
                          className="flex-1 min-w-[200px] rounded-xl border border-[#c7d6cd] bg-white px-3 py-2"
                        />
                        <button
                          type="submit"
                          className={`px-4 py-2 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] font-extrabold`}
                        >
                          + إضافة محفظة
                        </button>
                      </form>

                      <div className="flex flex-wrap gap-2">
                        {wallets.map((w) => (
                          <span
                            key={w}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#c7d6cd] font-bold text-[#132a1e]"
                          >
                            <span>{w}</span>
                            {wallets.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveWallet(w)}
                                className="text-red-600 hover:text-red-800"
                                title="حذف المحفظة"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-[#fdfaf0] border border-[#e5c982] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-extrabold text-sm text-[#7a540e] flex items-center gap-1.5">
                            <Download className="w-4 h-4 text-[#b7892b]" />
                            <span>
                              النسخ الاحتياطي واستيراد البيانات (جاهز للربط السحابي)
                            </span>
                          </div>
                          <p className="text-[11px] text-[#6c4b0c] mt-0.5">
                            الفترة التجريبية الحالية: {trialStatus.isExpired ? "منتهية" : `متبقي ${trialStatus.remainingDays} يوم`}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleExportBackupJson}
                            className={`px-3.5 py-2 rounded-xl ${currentTheme.primaryBg} text-[#fdfaf0] font-extrabold flex items-center gap-1.5`}
                          >
                            <Download
                              className={`w-3.5 h-3.5 ${currentTheme.accentText}`}
                            />
                            <span>تصدير نسخة JSON</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleResetTrialWindow}
                            className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#faecc8] text-[#7a540e] border border-[#dec075] font-extrabold flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>إعادة ضبط تجربة 30 يوماً</span>
                          </button>
                        </div>
                      </div>

                      <form
                        onSubmit={handleImportBackupJson}
                        className="space-y-2"
                      >
                        <textarea
                          rows={3}
                          value={backupImportText}
                          onChange={(e) => setBackupImportText(e.target.value)}
                          placeholder="يمكنك هنا معاينة النسخة المصدرة أو لصق JSON لاستيراد البيانات..."
                          className="w-full rounded-xl border border-[#dec075] bg-white px-3 py-2 text-[11px] font-mono text-[#132a1e]"
                        />
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-xl bg-[#7a540e] hover:bg-[#5e4009] text-white font-extrabold inline-flex items-center gap-1.5"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>استيراد البيانات من JSON</span>
                        </button>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {cameraModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#c99b3b] shadow-xl overflow-hidden text-xs">
            <div
              className={`${currentTheme.primaryBg} text-[#fdfaf0] px-4 py-3 flex items-center justify-between border-b border-[#c99b3b]/60`}
            >
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <Camera className={`w-4 h-4 ${currentTheme.accentText}`} />
                <span>
                  {cameraTargetField === "carton"
                    ? "مسح باركود الكرتون بالكاميرا"
                    : cameraTargetField === "unit"
                      ? "مسح باركود الحبة بالكاميرا"
                      : "مسح الباركود بالكاميرا (تلقائي)"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCameraModalOpen(false);
                  setCameraTargetField(null);
                }}
                className="p-1 text-[#d5e5dc] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="relative rounded-2xl overflow-hidden bg-black aspect-video border border-[#dce6e0]">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                <div className="pointer-events-none absolute inset-6 border-2 border-[#eab308]/80 rounded-xl" />
              </div>

              <div className="rounded-xl bg-[#fdfaf0] border border-[#e5c982] px-3 py-2 font-semibold text-[#5d420f]">
                {cameraStatusText}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setCameraModalOpen(false);
                    setCameraTargetField(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#f4f7f5] text-[#143d29] border border-[#c8d8ce] font-bold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pinModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-3xl border border-[#c99b3b] shadow-xl overflow-hidden">
            <div
              className={`${currentTheme.primaryBg} text-[#fdfaf0] px-5 py-4 flex items-center justify-between border-b border-[#c99b3b]/60`}
            >
              <div className="flex items-center gap-2">
                <Key
                  className={`w-4 h-4 ${currentTheme.accentText}`}
                />
                <h3 className="font-bold text-sm">
                  {pinModalPurpose === "owner"
                    ? "رمز الدخول لوضع المالك"
                    : "رمز الدخول للكاشير"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="p-1 text-[#d5e5dc] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleVerifyPin} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#274636] mb-1.5">
                  {pinModalPurpose === "owner"
                    ? `أدخل رمز PIN الخاص بالمالك (الافتراضي: ${session.ownerPin})`
                    : "أدخل رمز PIN الخاص بالكاشير"}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoFocus
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="****"
                  className="w-full rounded-xl border border-[#c7d6cd] bg-[#fafcfb] px-3.5 py-2.5 text-center text-base font-extrabold tracking-widest focus:outline-none focus:border-[#143d29]"
                />
              </div>

              {pinError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">
                  {pinError}
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="submit"
                  className={`flex-1 py-2.5 px-4 rounded-xl ${currentTheme.primaryBg} ${currentTheme.primaryHover} text-[#fdfaf0] font-bold text-xs border border-[#c99b3b]/60`}
                >
                  تأكيد
                </button>
                <button
                  type="button"
                  onClick={() => setPinModalOpen(false)}
                  className="py-2.5 px-4 rounded-xl bg-[#f2f6f4] text-[#3a5246] font-bold text-xs"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}export default DaftarAlMahallMobile;