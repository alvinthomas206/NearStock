export const WORKING_MODULES = {
  pos: ['POS billing', 'Create counter sales and use the cash register.'],
  gst: ['GST billing', 'Apply configured tax on new sales.'],
  quotes: ['Quotation management', 'Issue quotations and proforma invoices.', 'pos'],
  returns: ['Sales returns', 'Issue credit notes and refunds.'],
  barcode: ['Barcode billing', 'Scan and search barcodes in POS.', 'pos'],
  stockIn: ['Stock in register', 'Receive units into stock.'],
  stockOut: ['Stock out register', 'Record damaged or returned units.'],
  adjustment: ['Stock adjustment', 'Count and reconcile stock balances.'],
  transfer: ['Stock transfer', 'Move stock between approved locations.'],
  warehouse: ['Warehouse management', 'Create warehouse locations.'],
  lowStock: ['Low stock alerts', 'Receive alerts when available stock drops.'],
  purchases: ['Purchase orders', 'Create supplier orders.', 'suppliers'],
  purchaseRegister: ['Purchase register', 'Post supplier invoices and payments.', 'purchases'],
  purchaseReturns: ['Supplier returns', 'Return billed units to suppliers.', 'purchaseRegister'],
  grn: ['Goods received note (GRN)', 'Receive deliveries against purchase orders.', 'purchases'],
  journal: ['Journal entries', 'View accounting activity by transaction.'],
  trial: ['Trial balance', 'Review account debit and credit activity.'],
  expenses: ['Expense management', 'Record operating expenses.', 'journal'],
  customers: ['Customer profiles', 'Manage saved customers.'],
  credit: ['Customer credit / Udhar', 'Bill sales to customer credit.', 'customers', 'pos'],
  collections: ['Payment collection', 'Record customer credit repayments.', 'credit'],
  suppliers: ['Supplier profiles', 'Manage suppliers and view historical balances.'],
  cash: ['Cash payments', 'Record cash on new POS sales.', 'pos'],
  upi: ['UPI / QR payments', 'Record UPI on new POS sales.', 'pos'],
  card: ['Card payments', 'Record card payments on new POS sales.', 'pos'],
  split: ['Split payments', 'Allocate a sale across tenders.', 'pos'],
  branches: ['Multiple branches', 'Create additional selling locations.'],
  reports: ['Advanced analytics', 'View daily sales and current stock.'],
  productReports: ['Product-wise sales reports', 'See products ranked by quantity sold.', 'reports'],
  gstReports: ['GST reports', 'View and export recorded taxes.'],
  connect: ['NearStock Customer Connect', 'Use customer consent to link a checkout to POS.', 'customers', 'pos'],
  offline: ['Offline billing', 'Allocate stock for offline terminals.', 'pos'],
} as const;

export type Module = keyof typeof WORKING_MODULES;
export type ModuleFlags = Record<Module, boolean>;
type Group = { title: string; active: Module[]; planned: string[] };
export const moduleGroups: Group[] = [
  { title: 'Billing & sales', active: ['pos','gst','quotes','returns','barcode'], planned: ['Sales order management','Delivery challan'] },
  { title: 'Stock & inventory', active: ['stockIn','stockOut','adjustment','transfer','warehouse','lowStock'], planned: ['Batch management','Expiry tracking','Serial number tracking'] },
  { title: 'GST & taxation', active: [], planned: ['GST management','CGST / SGST / IGST controls','HSN / SAC management','E-invoice','E-way bill'] },
  { title: 'Purchase management', active: ['purchases','purchaseRegister','purchaseReturns','grn'], planned: [] },
  { title: 'Accounting', active: ['journal','trial','expenses'], planned: ['Cash book','Day book','General ledger','Profit & loss','Balance sheet','Bank reconciliation'] },
  { title: 'Customer management', active: ['customers','credit','collections'], planned: ['Customer ledger controls','Outstanding payments controls','Loyalty points','Customer purchase history controls'] },
  { title: 'Supplier management', active: ['suppliers'], planned: ['Supplier ledger controls','Supplier outstanding controls','Supplier payment history controls'] },
  { title: 'Payment management', active: ['cash','upi','card','split'], planned: ['Payment reminders'] },
  { title: 'Advanced management', active: ['branches'], planned: ['Multiple counters','Employee management','Cashier management'] },
  { title: 'Reports', active: ['reports','productReports','gstReports'], planned: ['Profit reports','Stock valuation reports','Purchase reports'] },
  { title: 'Integrations', active: ['connect'], planned: ['TallyPrime','Marg','Vyapar','External billing synchronisation','Standalone barcode scanner integration'] },
  { title: 'Advanced operations', active: ['offline'], planned: ['Automatic data backup','Manufacturing / product assembly'] },
];

export const modules = Object.keys(WORKING_MODULES) as Module[];
export const dependencies = (module: Module): readonly Module[] => WORKING_MODULES[module].slice(2) as Module[];
export const DEFAULT_HOLD_MINUTES = 120;
export const HOLD_OPTIONS = [15,30,45,60,120] as const;
export type BookingPolicy = { preBooking: boolean; holdMinutes: number };
export type MerchantSettings = BookingPolicy & { enabled: ModuleFlags; version: number };

export function moduleFlags(active: readonly Module[] = modules): ModuleFlags {
  return Object.fromEntries(modules.map((module) => [module, active.includes(module)])) as ModuleFlags;
}

export function readMerchantSettings(value?: Partial<MerchantSettings>): MerchantSettings {
  const enabled = moduleFlags();
  for (const module of modules) if (value?.enabled?.[module] === false) enabled[module] = false;
  return { enabled, version: value?.version ?? 0, preBooking: value?.preBooking !== false,
    holdMinutes: HOLD_OPTIONS.some((minutes) => minutes === value?.holdMinutes) ? value!.holdMinutes! : DEFAULT_HOLD_MINUTES };
}

export function requiredModules(module: Module): Module[] {
  return [...new Set(dependencies(module).flatMap((dependency) => [dependency, ...requiredModules(dependency)]))];
}

export const pageModules: Record<string, Module> = {
  '/merchant/pos': 'pos',
  '/merchant/reports': 'reports',
};
