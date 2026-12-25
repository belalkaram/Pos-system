
import React, { createContext, useContext, useState, useEffect, useRef, ReactNode, useMemo } from 'react';
import { isVehicleWarehouse } from '../services/mobileSales';
import { ManufacturingOrder } from '../types';
import { convertLegacyManufacturing, LegacyBomRecipe, LegacyManufacturingOrder, productionInputFor, hasRecipe } from '../services/manufacturing';
import { getActiveDeviceCode, maxSeqFromDocs, mergeCountersMax } from '../services/device';
import { isWebRuntime } from '../services/web/runtime';
import { MenuItem, Order, InventoryItem, Employee, AppSettings, AttendanceRecord, Loan, Purchase, Warehouse, Customer, Supplier, TreasuryTransaction, StockMovement, Notification, Category, Table, CartItem, Shift } from '../types';
import {
  INITIAL_MENU, INITIAL_INVENTORY, INITIAL_EMPLOYEES, INITIAL_SETTINGS,
  INITIAL_ATTENDANCE, INITIAL_WAREHOUSES, INITIAL_CUSTOMERS, INITIAL_SUPPLIERS,
  INITIAL_CATEGORIES, INITIAL_TREASURY
} from '../constants';
import {
  BusinessState, BusinessOptions, Result as BizResult, SaleOrder, PurchaseDoc, processSale, cancelSale, processPurchase, cancelPurchase,
  processTransfer, processOpeningStock, processOpeningParty, processHrCash, revertHrCash as bizRevertHrCash, HrCashInput, processCheckStatus, CheckDoc, processBankOpening, revertBankOpening, processSupplierDiscount, revertSupplierDiscount, SupplierDiscountInput, processAssetPurchase, revertAssetPurchase as bizRevertAssetPurchase, processDepreciation, processProduction, ProductionInput, processStockAdjustment, StockAdjustmentInput, processCashTransfer, processShiftVariance, recordTreasury, removeTreasury, returnSaleItems, returnPurchaseItems,
} from '../services/business';
import { useAuth } from './AuthContext';
import { fromMinor, round2, toMinor } from '../services/money';
import { loadLedger, saveLedger, loadCounters, saveCounters, loadCancelled, saveCancelled } from '../services/store';
import { DEMO_MODE, SEED_ORDERS, SEED_PURCHASES, SEED_TABLES, SEED_STOCK_MOVEMENTS } from '../seedData';

interface DataContextType {
  categories: Category[];
  addCategory: (c: Category) => void;
  updateCategory: (c: Category) => void;
  deleteCategory: (id: string) => void;

  menuItems: MenuItem[];
  setMenuItems: React.Dispatch<React.SetStateAction<MenuItem[]>>;
  addMenuItem: (item: MenuItem) => void;
  updateMenuItem: (item: MenuItem) => void;
  deleteMenuItem: (id: string) => void;

  orders: Order[];
  setOrders: React.Dispatch<React.SetStateAction<Order[]>>;
  /** `tableAfter`: the table's state after this sale (table tabs); otherwise a dine-in sale occupies its table. */
  addOrder: (order: Order, opts?: { tableAfter?: Table }) => ActionResult;
  /** resolves true once the sale is stored for good; show the receipt only then */
  confirmSaved: (orderId: string) => Promise<boolean>;
  /** Delivered mobile-sales operation: sells strictly from the vehicle's own warehouse. */
  addVehicleSale: (order: Order, vehicleWarehouseId: string) => ActionResult;
  updateOrderStatus: (id: string, status: Order['status'], reason?: string) => ActionResult;
  recallLastOrder: () => void;
  lastCompletedOrderId: string | null;
  nextOrderNumber: number;

  tables: Table[];
  addTable: (t: Table) => void;
  updateTable: (t: Table) => void;
  deleteTable: (id: string) => void;

  inventory: InventoryItem[];
  setInventory: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  addInventoryItem: (item: InventoryItem) => ActionResult;
  ensureRetailInventoryItem: (menuItemId: string) => InventoryItem | null;
  /** payroll / employee advances: writes the treasury row and the journal entry (idempotent per id) */
  postHrCash: (input: HrCashInput) => ActionResult;
  revertHrCash: (kind: 'loan_issue' | 'loan_repay', id: string, opts?: { hasRepayments?: boolean }) => ActionResult;
  postSupplierDiscount: (d: SupplierDiscountInput) => ActionResult;
  undoSupplierDiscount: (id: string, amount: number, supplierId: string) => ActionResult;
  setCheckStatus: (check: CheckDoc, status: 'pending' | 'collected' | 'bounced') => ActionResult;
  /** applies stock count differences / add & issue vouchers (stock movement + journal); all-or-nothing */
  adjustStock: (items: StockAdjustmentInput[]) => ActionResult;
  postBankOpening: (bank: { id: string; name: string; amount: number }) => ActionResult;
  undoBankOpening: (bankId: string) => ActionResult;
  postCashTransfer: (t: { id: string; from: 'cash' | 'bank'; to: 'cash' | 'bank'; amount: number; notes?: string; date?: string }) => ActionResult;
  postAssetPurchase: (a: { id: string; name: string; value: number; date?: string }) => ActionResult;
  revertAssetPurchase: (assetId: string) => ActionResult;
  postDepreciation: (d: { assetId: string; name: string; amount: number; period: string }) => ActionResult;
  /** completes a manufacturing order: raw material out, finished product in (see services/business.processProduction) */
  completeProduction: (p: ProductionInput) => ActionResult;
  editInventoryItem: (item: InventoryItem) => void;
  deleteInventoryItem: (id: string) => ActionResult;
  transferStock: (itemId: string, fromWarehouseId: string, toWarehouseId: string, quantity: number, notes?: string) => ActionResult;

  warehouses: Warehouse[];
  addWarehouse: (w: Warehouse) => void;
  updateWarehouse: (w: Warehouse) => void;
  deleteWarehouse: (id: string) => ActionResult;

  stockMovements: StockMovement[];

  customers: Customer[];
  addCustomer: (c: Customer) => ActionResult;
  updateCustomer: (c: Customer) => void;
  deleteCustomer: (id: string) => ActionResult;

  suppliers: Supplier[];
  addSupplier: (s: Supplier) => ActionResult;
  updateSupplier: (s: Supplier) => void;
  deleteSupplier: (id: string) => ActionResult;

  treasury: TreasuryTransaction[];
  addTransaction: (t: TreasuryTransaction) => ActionResult;
  updateTransaction: (t: TreasuryTransaction) => ActionResult;
  deleteTransaction: (id: string) => ActionResult;

  purchases: Purchase[];
  addPurchase: (purchase: Purchase) => ActionResult;
  /** "Delete" = cancel with a reason (stock/treasury/balances reversed; the document is kept). */
  deletePurchase: (id: string, reason?: string) => ActionResult;
  /** Partial/full sales return of whole units: restores stock, refunds treasury / customer balance, posts reversal journal. */
  returnSale: (orderId: string, items: { id: string; quantity: number }[], reason: string) => ActionResult;
  returnPurchase: (purchaseId: string, items: { inventoryItemId: string; quantity: number }[], reason: string) => ActionResult;

  employees: Employee[];
  setEmployees: React.Dispatch<React.SetStateAction<Employee[]>>;
  addEmployee: (employee: Employee) => void;
  updateEmployee: (employee: Employee) => void;
  deleteEmployee: (id: string) => void;

  attendance: AttendanceRecord[];
  setAttendance: React.Dispatch<React.SetStateAction<AttendanceRecord[]>>;
  checkIn: (employeeId: string) => void;
  checkOut: (employeeId: string) => void;
  addManualAttendance: (record: AttendanceRecord) => void;

  loans: Loan[];
  addLoan: (loan: Loan) => void;
  deleteLoan: (id: string) => void;

  /** production orders; the recipe is the output menu item's recipe (see services/manufacturing) */
  manufacturingOrders: ManufacturingOrder[];
  addManufacturingOrder: (order: ManufacturingOrder) => void;
  setManufacturingOrderStatus: (id: string, status: ManufacturingOrder['status']) => ActionResult;
  deleteManufacturingOrder: (id: string) => void;

  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  updateSettings: (settings: AppSettings) => void;

  notifications: Notification[];
  addNotification: (n: Omit<Notification, 'id' | 'createdAt' | 'isRead'>) => void;
  markAsRead: (id: string) => void;
  clearNotifications: () => void;

  // Shift Management
  activeShift: Shift | null;
  shiftHistory: Shift[];
  openShift: (userId: string, userName: string, startBalance: number) => void;
  closeShift: (endBalance: number) => void;

  restoreData: (data: any) => void;
  /** Persist the latest state right now (call before blocking operations like window.print). */
  flushNow: () => Promise<boolean>;
}

/** Result of a business action. `ok:false` means nothing was changed. */
export interface ActionResult { ok: boolean; message?: string; order?: SaleOrder }

const DataContext = createContext<DataContextType | undefined>(undefined);

export const DataProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [categories, setCategories] = useState<Category[]>(() => {
    const saved = localStorage.getItem('categories');
    return saved ? JSON.parse(saved) : INITIAL_CATEGORIES;
  });

  const [menuItems, setMenuItems] = useState<MenuItem[]>(() => {
    const saved = localStorage.getItem('menuItems');
    return saved ? JSON.parse(saved) : INITIAL_MENU;
  });

  const [orders, setOrders] = useState<Order[]>(() => {
    const saved = localStorage.getItem('orders');
    return saved ? JSON.parse(saved) : (DEMO_MODE ? SEED_ORDERS : []);
  });

  const [lastCompletedOrderId, setLastCompletedOrderId] = useState<string | null>(null);

  const [tables, setTables] = useState<Table[]>(() => {
    const saved = localStorage.getItem('tables');
    return saved ? JSON.parse(saved) : (DEMO_MODE ? SEED_TABLES : []);
  });

  const [nextOrderNumber, setNextOrderNumber] = useState<number>(() => {
    const saved = localStorage.getItem('nextOrderNumber');
    if (saved) return parseInt(saved);
    return 1;
  });

  const [inventory, setInventory] = useState<InventoryItem[]>(() => {
    const saved = localStorage.getItem('inventory');
    return saved ? JSON.parse(saved) : INITIAL_INVENTORY;
  });

  const [warehouses, setWarehouses] = useState<Warehouse[]>(() => {
    const saved = localStorage.getItem('warehouses');
    return saved ? JSON.parse(saved) : INITIAL_WAREHOUSES;
  });

  const [stockMovements, setStockMovements] = useState<StockMovement[]>(() => {
    const saved = localStorage.getItem('stockMovements');
    return saved ? JSON.parse(saved) : (DEMO_MODE ? SEED_STOCK_MOVEMENTS : []);
  });

  const [customers, setCustomers] = useState<Customer[]>(() => {
    const saved = localStorage.getItem('customers');
    return saved ? JSON.parse(saved) : INITIAL_CUSTOMERS;
  });

  const [suppliers, setSuppliers] = useState<Supplier[]>(() => {
    const saved = localStorage.getItem('suppliers');
    return saved ? JSON.parse(saved) : INITIAL_SUPPLIERS;
  });

  const [treasury, setTreasury] = useState<TreasuryTransaction[]>(() => {
    const saved = localStorage.getItem('treasury');
    return saved ? JSON.parse(saved) : INITIAL_TREASURY;
  });

  const [employees, setEmployees] = useState<Employee[]>(() => {
    const saved = localStorage.getItem('employees');
    return saved ? JSON.parse(saved) : INITIAL_EMPLOYEES;
  });

  const [attendance, setAttendance] = useState<AttendanceRecord[]>(() => {
    const saved = localStorage.getItem('attendance');
    return saved ? JSON.parse(saved) : INITIAL_ATTENDANCE;
  });

  const [loans, setLoans] = useState<Loan[]>(() => {
    const saved = localStorage.getItem('loans');
    return saved ? JSON.parse(saved) : [];
  });

  const [manufacturingOrders, setManufacturingOrders] = useState<ManufacturingOrder[]>(() => {
    const saved = localStorage.getItem('manufacturingOrders');
    return saved ? JSON.parse(saved) : [];
  });

  const [purchases, setPurchases] = useState<Purchase[]>(() => {
    const saved = localStorage.getItem('purchases');
    if (saved) return JSON.parse(saved);
    return DEMO_MODE ? SEED_PURCHASES : [];
  });

  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = localStorage.getItem('settings');
    return saved ? JSON.parse(saved) : INITIAL_SETTINGS;
  });

  // Shift Logic
  const [activeShift, setActiveShift] = useState<Shift | null>(() => {
    const saved = localStorage.getItem('activeShift');
    return saved ? JSON.parse(saved) : null;
  });

  const [shiftHistory, setShiftHistory] = useState<Shift[]>(() => {
    const saved = localStorage.getItem('shiftHistory');
    return saved ? JSON.parse(saved) : [];
  });

  const [notifications, setNotifications] = useState<Notification[]>(() => {
    const saved = localStorage.getItem('notifications');
    return saved ? JSON.parse(saved) : [
      { id: '1', titleAr: 'مرحباً بك', titleEn: 'Welcome', messageAr: 'تم تفعيل نظام سمارت جورميه بنجاح', messageEn: 'Smart Gourmet activated', type: 'success', createdAt: new Date().toISOString(), isRead: false }
    ];
  });

  // ==================== CRITICAL: حفظ الموظفين والإعدادات فوراً في localStorage ====================
  // هذا ضروري لأن AuthContext يقرأ منه عند تسجيل الدخول
  useEffect(() => {
    localStorage.setItem('employees', JSON.stringify(employees));
    console.log('✅ Employees synced to localStorage:', employees.length);
  }, [employees]);

  useEffect(() => {
    localStorage.setItem('settings', JSON.stringify(settings));
    console.log('✅ Settings synced to localStorage');
  }, [settings]);

  // ==================== PERSISTENCE LAYER (SQLite via IPC, diff-sync) ====================
  // Source of truth in Electron = SQLite (main process). In a plain browser (dev / demo) the
  // collections fall back to per-key localStorage.
  // Rules:
  //  * Never write to the DB before the initial read finished (otherwise default/empty state would wipe it).
  //  * A read failure leaves the DB untouched (no writes) - see dbReady.
  //  * A never-saved DB (db-read -> null) is seeded ONCE from localStorage / legacy pos_cache.
  const [dbReady, setDbReady] = useState(() => !(window as any).ipcRenderer);
  const [bizRev, setBizRev] = useState(0);

  const applyPersisted = (d: any) => {
    if (d.categories) setCategories(d.categories);
    if (d.menuItems) setMenuItems(d.menuItems);
    if (d.orders) setOrders(d.orders);
    if (d.tables) setTables(d.tables);
    if (d.nextOrderNumber) setNextOrderNumber(Number(d.nextOrderNumber) || 1);
    if (d.inventory) setInventory(d.inventory);
    if (d.warehouses) setWarehouses(d.warehouses);
    if (d.stockMovements) setStockMovements(d.stockMovements);
    if (d.customers) setCustomers(d.customers);
    if (d.suppliers) setSuppliers(d.suppliers);
    if (d.treasury) setTreasury(d.treasury);
    if (d.employees) setEmployees(d.employees);
    if (d.attendance) setAttendance(d.attendance);
    if (d.loans) setLoans(d.loans);
    if (d.manufacturingOrders) setManufacturingOrders(d.manufacturingOrders);
    if (d.purchases) setPurchases(d.purchases);
    if (d.settings) setSettings({ ...INITIAL_SETTINGS, ...d.settings });
    if (d.notifications) setNotifications(d.notifications);
    if (d.activeShift !== undefined) setActiveShift(d.activeShift || null);
    if (d.shiftHistory) setShiftHistory(d.shiftHistory);
  };

  // 1. Load authoritative data from SQLite on startup
  useEffect(() => {
    const ipc = (window as any).ipcRenderer;
    if (!ipc) { console.log('ℹ️ Browser mode: no ipcRenderer, using localStorage fallback'); return; }
    let cancelled = false;
    (async () => {
      try {
        const dbData = await ipc.invoke('db-read');
        if (cancelled) return;
        if (dbData) {
          applyPersisted(dbData);
        } else {
          // Fresh DB: current state already came from localStorage/seed; also adopt the legacy fallback cache if present.
          try {
            const legacy = localStorage.getItem('pos_cache');
            if (legacy) applyPersisted(JSON.parse(legacy));
          } catch { /* ignore corrupt legacy cache */ }
        }
        setDbReady(true); // triggers the first save => one-time localStorage -> SQLite migration for a fresh DB
      } catch (error) {
        console.error('❌ Failed to load from SQLite - persistence disabled this session to protect existing data:', error);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 2. Save to SQLite (debounced) on any change. Latest snapshot kept in a ref so it can also be flushed on unload.
  const latestData = {
    categories, menuItems, orders, tables, nextOrderNumber, inventory,
    warehouses, stockMovements, customers, suppliers, treasury, employees,
    attendance, loans, purchases, settings, notifications, activeShift, shiftHistory, manufacturingOrders
  };
  const latestRef = useRef(latestData);
  latestRef.current = latestData;

  const persistNow = async (): Promise<boolean> => {
    const ipc = (window as any).ipcRenderer;
    const data = latestRef.current;
    if (ipc) {
      try {
        const ok = await ipc.invoke('db-write', data);
        if (!ok) console.error('❌ db-write returned false - data NOT saved (see main-process log)');
        return !!ok;
      } catch (error) {
        console.error('❌ Failed to save to SQLite:', error);
        return false;
      }
    }
    // Browser fallback (dev / demo only): per-key localStorage so the useState initializers can read it back
    try {
      for (const [k, v] of Object.entries(data)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      return true;
    } catch (error) {
      console.error('❌ localStorage fallback save failed:', error);
      return false;
    }
  };

  /**
   * True once this sale is stored for good: SQLite on the desktop, this device's outbox (or the server) on the web.
   * The receipt is shown only after that.
   */
  const confirmSaved = async (orderId: string): Promise<boolean> => {
    const has = () => latestRef.current.orders.some((o) => o.id === orderId);
    for (let i = 0; i < 100 && !has(); i++) await new Promise<void>(r => setTimeout(r, i < 5 ? 0 : 20));
    if (!has()) return false;
    const ipc = (window as any).ipcRenderer;
    if (!ipc?.isWeb) return persistNow();
    try { return !!(await ipc.invoke('db-save-local', latestRef.current)); } catch { return false; }
  };

  // Wait one tick so pending React state updates are in latestRef, then write immediately.
  const flushNow = async (): Promise<boolean> => {
    await new Promise<void>(r => setTimeout(r, 0));
    return persistNow();
  };

  useEffect(() => {
    if (!dbReady) return;
    const handler = setTimeout(() => { void persistNow(); }, 1000);
    return () => clearTimeout(handler);
  }, [
    dbReady, categories, menuItems, orders, tables, nextOrderNumber, inventory,
    warehouses, stockMovements, customers, suppliers, treasury, employees,
    attendance, loans, purchases, settings, notifications, activeShift, shiftHistory, manufacturingOrders
  ]);

  // Financial records are written immediately (journal entries are written synchronously by the ledger,
  // so orders / purchases / treasury must not lag a debounce window behind them).
  useEffect(() => {
    if (!dbReady) return;
    void flushNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbReady, orders.length, purchases.length, treasury.length, stockMovements.length, bizRev]);

  // One-time move of the old BOM documents (bom_recipes, manufacturing_orders) into the typed model: the recipes
  // become recipes of their output menu items, the orders become rows. Legacy keys are removed only after the save worked.
  useEffect(() => {
    if (!dbReady) return;
    const rawRecipes = localStorage.getItem('bom_recipes');
    const rawOrders = localStorage.getItem('manufacturing_orders');
    if (rawRecipes === null && rawOrders === null) return;
    (async () => {
      try {
        const recipes: LegacyBomRecipe[] = rawRecipes ? JSON.parse(rawRecipes) : [];
        const legacyOrders: LegacyManufacturingOrder[] = rawOrders ? JSON.parse(rawOrders) : [];
        const cur = latestRef.current;
        const conv = convertLegacyManufacturing({
          recipes, orders: legacyOrders, menuItems: cur.menuItems, inventory: cur.inventory, existingOrders: cur.manufacturingOrders,
        });
        latestRef.current = { ...cur, menuItems: conv.menuItems, manufacturingOrders: [...conv.orders, ...cur.manufacturingOrders] };
        const saved = await persistNow();
        if (!saved) { console.error('❌ Manufacturing migration: save failed, legacy data kept'); return; }
        setMenuItems(conv.menuItems);
        setManufacturingOrders(prev => [...conv.orders, ...prev]);
        localStorage.removeItem('bom_recipes');
        localStorage.removeItem('manufacturing_orders');
        if (conv.skippedRecipes.length) console.warn('Manufacturing migration: recipes not attached:', conv.skippedRecipes);
      } catch (error) {
        console.error('❌ Manufacturing migration failed, legacy data kept:', error);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbReady]);

  // Web: merge what other devices changed (cashier ↔ kitchen ↔ back office) every few seconds.
  useEffect(() => {
    const ipc = (window as any).ipcRenderer;
    if (!dbReady || !ipc?.isWeb) return;
    const setters: Record<string, React.Dispatch<React.SetStateAction<any[]>>> = {
      categories: setCategories, menuItems: setMenuItems, orders: setOrders, tables: setTables, inventory: setInventory,
      warehouses: setWarehouses, stockMovements: setStockMovements, customers: setCustomers, suppliers: setSuppliers,
      treasury: setTreasury, employees: setEmployees, attendance: setAttendance, loans: setLoans, purchases: setPurchases, manufacturingOrders: setManufacturingOrders,
      notifications: setNotifications, shiftHistory: setShiftHistory,
    };
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      try {
        const ch = await ipc.invoke('db-changes');
        if (stopped) return;
        for (const [name, change] of Object.entries(ch.collections ?? {})) {
          setters[name]?.((prev) => ipc.mergeInto(name, prev, change));
        }
        const v = ch.values ?? {};
        if (v.settings) setSettings({ ...INITIAL_SETTINGS, ...(v.settings as any) });
        if (typeof v.nextOrderNumber === 'number') setNextOrderNumber((n) => Math.max(n, v.nextOrderNumber as number));
        if ('activeShift' in v) setActiveShift((v.activeShift as Shift | null) || null);
      } catch { /* offline for a moment: try again on the next tick */ }
      finally { busy = false; }
    };
    const handle = setInterval(tick, 4000);
    return () => { stopped = true; clearInterval(handle); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbReady]);

  // Flush pending changes when the window is closing / hidden so the last second of work is not lost
  useEffect(() => {
    if (!dbReady) return;
    const flush = () => { void persistNow(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [dbReady]);

  // تزامن بين الـ tabs - لما tab تانية تعدل في البيانات، الـ tab دي هتتحدث تلقائياً
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (!e.key || !e.newValue) return;

      try {
        const newData = JSON.parse(e.newValue);

        switch (e.key) {
          case 'orders':
            setOrders(newData);
            break;
          case 'categories':
            setCategories(newData);
            break;
          case 'menuItems':
            setMenuItems(newData);
            break;
          case 'tables':
            setTables(newData);
            break;
          case 'inventory':
            setInventory(newData);
            break;
          case 'warehouses':
            setWarehouses(newData);
            break;
          case 'customers':
            setCustomers(newData);
            break;
          case 'suppliers':
            setSuppliers(newData);
            break;
          case 'treasury':
            setTreasury(newData);
            break;
          case 'employees':
            setEmployees(newData);
            break;
          case 'attendance':
            setAttendance(newData);
            break;
          case 'purchases':
            setPurchases(newData);
            break;
          case 'settings':
            setSettings(newData);
            break;
          case 'notifications':
            setNotifications(newData);
            break;
          case 'activeShift':
            setActiveShift(newData);
            break;
          case 'shiftHistory':
            setShiftHistory(newData);
            break;
          case 'nextOrderNumber':
            setNextOrderNumber(parseInt(e.newValue) || 1);
            break;
        }
      } catch (error) {
        console.error('Error syncing data from other tab:', error);
      }
    };

    // الاستماع لتغييرات localStorage من tabs أخرى
    window.addEventListener('storage', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  const addNotification = (n: Omit<Notification, 'id' | 'createdAt' | 'isRead'>) => {
    const newNotif: Notification = { ...n, id: Date.now().toString(), createdAt: new Date().toISOString(), isRead: false };
    setNotifications(prev => [newNotif, ...prev].slice(0, 50));
  };

  const markAsRead = (id: string) => setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
  const clearNotifications = () => setNotifications([]);

  const addCategory = (c: Category) => setCategories(prev => [...prev, c]);
  const updateCategory = (c: Category) => setCategories(prev => prev.map(cat => cat.id === c.id ? c : cat));
  const deleteCategory = (id: string) => setCategories(prev => prev.filter(c => c.id !== id));

  const addMenuItem = (item: MenuItem) => {
    setMenuItems(prev => [...prev, item]);
    addNotification({ titleAr: 'صنف جديد', titleEn: 'New Item', messageAr: `تم إضافة الصنف: ${item.nameAr}`, messageEn: `Added item: ${item.nameEn}`, type: 'success' });
  };
  const updateMenuItem = (item: MenuItem) => setMenuItems(prev => prev.map(i => i.id === item.id ? item : i));
  const deleteMenuItem = (id: string) => setMenuItems(prev => prev.filter(i => i.id !== id));

  const addTable = (t: Table) => setTables(prev => [...prev, t]);
  const updateTable = (t: Table) => setTables(prev => prev.map(tbl => tbl.id === t.id ? t : tbl));
  const deleteTable = (id: string) => setTables(prev => prev.filter(t => t.id !== id));

  const addWarehouse = (w: Warehouse) => setWarehouses(prev => [...prev, w]);
  const updateWarehouse = (w: Warehouse) => setWarehouses(prev => prev.map(wh => wh.id === w.id ? w : wh));
  const deleteWarehouse = (id: string): ActionResult => {
    if (id === '1') {
      const message = 'لا يمكن حذف المخزن الرئيسي';
      addNotification({ titleAr: 'تعذر الحذف', titleEn: 'Delete rejected', messageAr: message, messageEn: 'Cannot delete main warehouse', type: 'error' });
      return { ok: false, message };
    }
    if (inventory.some(item => Math.abs(item.warehouseQuantities?.[id] ?? 0) > 0.0001)) {
      const message = 'لا يمكن حذف مخزن يحتوي على أرصدة مخزنية';
      addNotification({ titleAr: 'تعذر الحذف', titleEn: 'Delete rejected', messageAr: message, messageEn: 'Cannot delete warehouse with stock on hand', type: 'error' });
      return { ok: false, message };
    }
    setWarehouses(prev => prev.filter(w => w.id !== id));
    return { ok: true };
  };

  const addCustomer = (c: Customer): ActionResult => run(processOpeningParty(currentBiz(), 'customer', c, bizOptions()));
  const updateCustomer = (c: Customer) =>
    setCustomers(prev => prev.map(cust => cust.id === c.id ? { ...cust, ...c, balance: cust.balance } : cust));
  const deleteCustomer = (id: string): ActionResult => {
    const cust = customers.find(c => c.id === id);
    if (cust && Math.abs(cust.balance) > 0.001) {
      const message = 'لا يمكن حذف عميل له رصيد قائم';
      addNotification({ titleAr: 'تعذر الحذف', titleEn: 'Delete rejected', messageAr: message, messageEn: 'Cannot delete customer with non-zero balance', type: 'error' });
      return { ok: false, message };
    }
    setCustomers(prev => prev.filter(c => c.id !== id));
    return { ok: true };
  };

  const addSupplier = (s: Supplier): ActionResult => run(processOpeningParty(currentBiz(), 'supplier', s, bizOptions()));
  const updateSupplier = (s: Supplier) =>
    setSuppliers(prev => prev.map(sup => sup.id === s.id ? { ...sup, ...s, balance: sup.balance } : sup));
  const deleteSupplier = (id: string): ActionResult => {
    const sup = suppliers.find(s => s.id === id);
    if (sup && Math.abs(sup.balance) > 0.001) {
      const message = 'لا يمكن حذف مورد له رصيد قائم';
      addNotification({ titleAr: 'تعذر الحذف', titleEn: 'Delete rejected', messageAr: message, messageEn: 'Cannot delete supplier with non-zero balance', type: 'error' });
      return { ok: false, message };
    }
    setSuppliers(prev => prev.filter(s => s.id !== id));
    return { ok: true };
  };

  // Manual treasury rows also post a balanced journal entry (see services/business.recordTreasury).
  const addTransaction = (t: TreasuryTransaction): ActionResult => {
    const tx: TreasuryTransaction =
      activeShift && t.paymentMethod !== 'bank' && t.shiftId === undefined
        ? { ...t, shiftId: activeShift.id }
        : t;
    return run(recordTreasury(currentBiz(), tx, bizOptions(tx.performedBy)));
  };
  const updateTransaction = (t: TreasuryTransaction): ActionResult => {
    const old = treasury.find(x => x.id === t.id);
    if (!old) return { ok: false, message: 'المستند غير موجود' };
    if (
      old.amount === t.amount
      && old.type === t.type
      && old.category === t.category
      && old.referenceId === t.referenceId
      && (old.paymentMethod ?? 'cash') === (t.paymentMethod ?? 'cash')
    ) {
      setTreasury(prev => prev.map(x => x.id === t.id ? t : x)); // description/date only: no accounting impact
      return { ok: true };
    }
    // amount/type/category/paymentMethod changed: reverse the old posting and post the new one (history stays auditable)
    const removed = removeTreasury(currentBiz(), t.id, bizOptions());
    if (!removed.ok) return run(removed);
    return run(recordTreasury(removed.state, t, bizOptions(t.performedBy)));
  };
  const deleteTransaction = (id: string): ActionResult => run(removeTreasury(currentBiz(), id, bizOptions()));

  // New items go through the business layer so opening stock is posted to the ledger (Dr Inventory / Cr Capital).
  const adjustStock = (items: StockAdjustmentInput[]): ActionResult => {
    let st = currentBiz();
    for (const it of items) {
      const r = processStockAdjustment(st, it, bizOptions());
      if (!r.ok) return run(r);
      st = r.state;
    }
    return run({ ok: true, state: st });
  };
  const postCashTransfer = (t: { id: string; from: 'cash' | 'bank'; to: 'cash' | 'bank'; amount: number; notes?: string; date?: string }): ActionResult => run(processCashTransfer(currentBiz(), t, bizOptions()));
  const postAssetPurchase = (a: { id: string; name: string; value: number; date?: string }): ActionResult => run(processAssetPurchase(currentBiz(), a, bizOptions()));
  const revertAssetPurchase = (assetId: string): ActionResult => run(bizRevertAssetPurchase(currentBiz(), assetId, bizOptions()));
  const postDepreciation = (d: { assetId: string; name: string; amount: number; period: string }): ActionResult => run(processDepreciation(currentBiz(), d, bizOptions()));
  const completeProduction = (p: ProductionInput): ActionResult => run(processProduction(currentBiz(), p, bizOptions()));
  const postHrCash = (input: HrCashInput): ActionResult => run(processHrCash(currentBiz(), input, bizOptions()));
  const revertHrCash = (kind: 'loan_issue' | 'loan_repay', id: string, opts?: { hasRepayments?: boolean }): ActionResult =>
    run(bizRevertHrCash(currentBiz(), kind, id, bizOptions(), opts));
  const postSupplierDiscount = (x: SupplierDiscountInput): ActionResult => run(processSupplierDiscount(currentBiz(), x, bizOptions()));
  const undoSupplierDiscount = (id: string, amount: number, supplierId: string): ActionResult => run(revertSupplierDiscount(currentBiz(), id, amount, supplierId, bizOptions()));
  const postBankOpening = (bank: { id: string; name: string; amount: number }): ActionResult => run(processBankOpening(currentBiz(), bank, bizOptions()));
  const undoBankOpening = (bankId: string): ActionResult => run(revertBankOpening(currentBiz(), bankId, bizOptions()));
  const setCheckStatus = (check: CheckDoc, status: 'pending' | 'collected' | 'bounced'): ActionResult => run(processCheckStatus(currentBiz(), check, status, bizOptions()));
  const addInventoryItem = (item: InventoryItem): ActionResult => run(processOpeningStock(currentBiz(), item, bizOptions()));
  const ensureRetailInventoryItem = (menuItemId: string): InventoryItem | null => {
    const existing = (bizRef.current?.inventory ?? inventory).find(i => i.id === menuItemId);
    if (existing) return existing;
    const menu = menuItems.find(m => m.id === menuItemId);
    if (!menu) return null;
    const newItem: InventoryItem = {
      id: menu.id,
      nameEn: menu.nameEn,
      nameAr: menu.nameAr,
      unit: menu.isWeighted ? 'kg' : 'piece',
      minLevel: 0,
      costPerUnit: menu.cost || 0,
      warehouseQuantities: {},
    };
    const res = run(processOpeningStock(currentBiz(), newItem, bizOptions()));
    return res.ok ? newItem : null;
  };
  const editInventoryItem = (item: InventoryItem) => setInventory(prev => prev.map(i => i.id === item.id ? item : i));
  const deleteInventoryItem = (id: string): ActionResult => {
    const item = inventory.find(i => i.id === id);
    if (item) {
      const totalStock = Object.values(item.warehouseQuantities ?? {}).reduce((s, q) => s + Math.abs(q || 0), 0);
      if (totalStock > 0.0001) {
        const message = 'لا يمكن حذف صنف له رصيد مخزني قائم';
        addNotification({ titleAr: 'تعذر الحذف', titleEn: 'Delete rejected', messageAr: message, messageEn: 'Cannot delete inventory item with stock on hand', type: 'error' });
        return { ok: false, message };
      }
    }
    setInventory(prev => prev.filter(i => i.id !== id));
    return { ok: true };
  };

  // ==================== BUSINESS ACTIONS (delegate to pure, tested services/) ====================
  // Latest slices are mirrored in a ref so two actions in the same tick see each other's result.
  const bizRef = useRef<BusinessState | null>(null);
  const snapshot = (): BusinessState => {
    const ledger = loadLedger();
    const docMax = maxSeqFromDocs({ orders, purchases, entries: ledger.entries }, getActiveDeviceCode());
    return {
      inventory, stockMovements, treasury, customers, suppliers,
      orders: orders as SaleOrder[], purchases: purchases as PurchaseDoc[],
      counters: mergeCountersMax(loadCounters(), docMax), ledger, cancelled: loadCancelled(),
    };
  };
  const currentBiz = (): BusinessState => bizRef.current ?? snapshot();
  // Reset the mirror after every render: React state is the source of truth between actions.
  bizRef.current = null;

  const { user: authUser, userRole: authRole, currentEmployee, access } = useAuth();
  const defaultActor = useMemo(() => ({
    name: authUser || currentEmployee?.nameAr || currentEmployee?.nameEn || authRole || 'system',
    role: authRole || 'staff',
  }), [authUser, currentEmployee, authRole]);

  const readCostCenters = () => {
    try { return JSON.parse(localStorage.getItem('cost_centers') || '[]'); } catch { return []; }
  };

  const bizOptions = (by?: { name: string; role: string }): BusinessOptions => ({
    menuItems,
    // vehicle warehouses hold van stock only: the POS must never sell from them
    warehouseId: (settings as any).salesWarehouseId || warehouses.find(w => !isVehicleWarehouse(w.id))?.id || '',
    warehouseIds: warehouses.filter(w => !isVehicleWarehouse(w.id)).map(w => w.id),
    allowNegativeStock: (settings as any).allowNegativeStock === true,
    now: new Date().toISOString(),
    by: by ?? defaultActor,
    deviceCode: getActiveDeviceCode(),
    costCenters: readCostCenters(),
  });

  const commitBiz = (st: BusinessState): void => {
    bizRef.current = st;
    setInventory(st.inventory); setStockMovements(st.stockMovements); setTreasury(st.treasury);
    setCustomers(st.customers); setSuppliers(st.suppliers);
    setOrders(st.orders); setPurchases(st.purchases);
    saveLedger(st.ledger); saveCounters(st.counters); saveCancelled(st.cancelled);
    setBizRev(r => r + 1);
  };

  const run = (r: BizResult): ActionResult => {
    if (r.ok) { commitBiz(r.state); return { ok: true }; }
    const f = r as { error: string; message: string };
    addNotification({ titleAr: 'تعذر تنفيذ العملية', titleEn: 'Action rejected', messageAr: arabicReason(f.error, f.message), messageEn: f.message, type: 'error' });
    return { ok: false, message: arabicReason(f.error, f.message) };
  };

  const arabicReason = (code: string, fallback: string): string => ({
    insufficient_stock: 'الكمية غير كافية في المخزن',
    customer_required: 'يجب اختيار عميل للبيع الآجل',
    customer_not_found: 'العميل غير موجود',
    supplier_required: 'يجب اختيار مورد للشراء الآجل',
    total_mismatch: 'إجمالي الفاتورة لا يساوي مجموع الأصناف',
    reason_required: 'سبب الإلغاء مطلوب',
    already_cancelled: 'الفاتورة ملغاة مسبقاً',
    duplicate: 'رقم مكرر',
    not_found: 'المستند غير موجود',
    credit_limit_exceeded: 'تجاوز الحد الائتماني للعميل',
    asset_has_depreciation: 'لا يمكن حذف أصل تم تسجيل إهلاك له',
    loan_has_repayments: 'لا يمكن حذف سلفة تم سداد جزء منها',
    invalid_split_payment: 'بيانات الدفع المقسم غير صحيحة',
  } as Record<string, string>)[code] ?? fallback;

  const transferStock = (itemId: string, fromWarehouseId: string, toWarehouseId: string, quantity: number, notes?: string): ActionResult =>
    run(processTransfer(currentBiz(), itemId, fromWarehouseId, toWarehouseId, quantity, notes, bizOptions()));

  const addOrder = (order: Order, opts?: { tableAfter?: Table }): ActionResult => {
    if (isWebRuntime() && !getActiveDeviceCode()) {
      return { ok: false, message: 'يجب الاتصال بالخادم مرة واحدة لتسجيل هذا الجهاز قبل البيع' };
    }
    if (access?.capabilities) {
      const caps = new Set(access.capabilities);
      if (order.paymentMethod === 'credit' && !caps.has('pos.credit_sale')) {
        return { ok: false, message: 'البيع الآجل غير مفعّل لمتجرك' };
      }
      if ((order.paymentMethod === 'split' || (order as any).splitPayment) && !caps.has('pos.split_payment')) {
        return { ok: false, message: 'الدفع المقسّم غير مفعّل لمتجرك' };
      }
      if ((order.type === 'dine-in' || order.tableId) && !caps.has('pos.table_select')) {
        const tbl = tables.find(t => t.id === order.tableId);
        const hasOpenTab = !!tbl && (tbl.status === 'occupied' || Array.isArray((tbl as any).tab) || Boolean(tbl.currentOrderId));
        if (!hasOpenTab) return { ok: false, message: 'اختيار الطاولة غير مفعّل لمتجرك' };
      }
    }
    const bizResult = processSale(currentBiz(), { ...order, shiftId: activeShift ? activeShift.id : undefined }, bizOptions(order.performedBy));
    const res = run(bizResult);
    if (!res.ok) return res;
    const savedOrder = bizResult.ok ? bizResult.state.orders.find(o => o.id === order.id) : undefined;
    setNextOrderNumber(prev => prev + 1);
    if (activeShift) setActiveShift({ ...activeShift, totalSales: round2(activeShift.totalSales + order.total) });
    if (opts?.tableAfter) {
      const after = opts.tableAfter;
      setTables(prev => prev.map(t => t.id === after.id ? after : t));
    } else if (order.type === 'dine-in' && order.tableId) {
      setTables(prev => prev.map(t => t.id === order.tableId ? { ...t, status: 'occupied', currentOrderId: order.id } : t));
    }
    return { ...res, order: savedOrder };
  };

  const addVehicleSale = (order: Order, vehicleWarehouseId: string): ActionResult => {
    if (isWebRuntime() && !getActiveDeviceCode()) {
      return { ok: false, message: 'يجب الاتصال بالخادم مرة واحدة لتسجيل هذا الجهاز قبل البيع' };
    }
    const bizResult = processSale(currentBiz(), order, { ...bizOptions(order.performedBy), warehouseId: vehicleWarehouseId, warehouseIds: [vehicleWarehouseId] });
    const res = run(bizResult);
    const savedOrder = bizResult.ok ? bizResult.state.orders.find(o => o.id === order.id) : undefined;
    if (res.ok) setNextOrderNumber(prev => prev + 1);
    return { ...res, order: savedOrder };
  };

  const updateOrderStatus = (id: string, status: Order['status'], reason?: string): ActionResult => {
    const order = orders.find(o => o.id === id);
    if (status === 'cancelled' && order && order.status !== 'cancelled') {
      const res = run(cancelSale(currentBiz(), id, reason || 'إلغاء الطلب', bizOptions()));
      if (!res.ok) return res;
      if (activeShift && order.shiftId === activeShift.id) {
        const remaining = round2(order.total - ((order as SaleOrder).refunded?.total ?? 0));
        setActiveShift(prev => prev && prev.id === activeShift.id
          ? { ...prev, totalSales: round2(prev.totalSales - remaining) }
          : prev);
      }
    } else {
      if (status === 'completed') setLastCompletedOrderId(id);
      setOrders(prev => prev.map(o => o.id === id ? { ...o, status } : o));
    }
    if ((status === 'completed' || status === 'cancelled') && order && order.tableId) {
      // only the paid kitchen order that holds the table frees it; an open tab on the table stays
      setTables(prev => prev.map(t => t.id === order.tableId && t.currentOrderId === id && !t.tab ? { ...t, status: 'available', currentOrderId: undefined } : t));
    }
    return { ok: true };
  };

  const recallLastOrder = () => {
    if (!lastCompletedOrderId) return;
    setOrders(prev => prev.map(o => o.id === lastCompletedOrderId ? { ...o, status: 'ready' } : o));
    setLastCompletedOrderId(null);
  };

  const addPurchase = (purchase: Purchase): ActionResult => {
    if (access?.capabilities && purchase.paymentMethod === 'credit' && !new Set(access.capabilities).has('purchases.credit')) {
      return { ok: false, message: 'الشراء الآجل غير مفعّل لمتجرك' };
    }
    return run(processPurchase(currentBiz(), purchase, bizOptions(purchase.performedBy)));
  };

  const deletePurchase = (id: string, reason?: string): ActionResult =>
    run(cancelPurchase(currentBiz(), id, reason || 'إلغاء فاتورة شراء', bizOptions()));

  // Returns are logged (display only) under the key the Returns pages read; the accounting source of truth is the journal.
  const logReturn = (key: 'sales_returns' | 'purchase_returns', row: Record<string, unknown>) => {
    try { localStorage.setItem(key, JSON.stringify([...JSON.parse(localStorage.getItem(key) || '[]'), row])); } catch { /* ignore */ }
  };

  const returnSale = (orderId: string, items: { id: string; quantity: number }[], reason: string): ActionResult => {
    const before = currentBiz();
    const order = before.orders.find(o => o.id === orderId);
    const res = returnSaleItems(before, orderId, items, reason, bizOptions());
    const out = run(res);
    if (out.ok && order && res.ok) {
      const after = res.state.orders.find(o => o.id === orderId);
      const refund = round2((after?.refunded?.total ?? 0) - (order.refunded?.total ?? 0));
      if (activeShift && order.shiftId === activeShift.id && refund > 0) {
        setActiveShift(prev => prev && prev.id === activeShift.id
          ? { ...prev, totalSales: round2(prev.totalSales - refund) }
          : prev);
      }
      logReturn('sales_returns', {
        id: `${Date.now()}`, date: new Date().toISOString().split('T')[0], originalInvoice: order.invoiceNumber ?? order.id, orderId,
        customerId: order.customerId ?? '', customerName: customers.find(c => c.id === order.customerId)?.name ?? '-',
        items: items.filter(i => i.quantity > 0).map(i => { const it = order.items.find(x => x.id === i.id); return { itemId: i.id, name: it?.nameAr ?? i.id, qty: i.quantity, price: it?.totalItemPrice ?? 0 }; }),
        total: refund, reason,
      });
    }
    return out;
  };

  const returnPurchase = (purchaseId: string, items: { inventoryItemId: string; quantity: number }[], reason: string): ActionResult => {
    const before = currentBiz();
    const p = before.purchases.find(x => x.id === purchaseId);
    const res = returnPurchaseItems(before, purchaseId, items, reason, bizOptions());
    const out = run(res);
    if (out.ok && p && res.ok) {
      const after = res.state.purchases.find(x => x.id === purchaseId);
      logReturn('purchase_returns', {
        id: `${Date.now()}`, date: new Date().toISOString().split('T')[0], originalInvoice: p.docNumber ?? p.invoiceNumber, purchaseId,
        supplierId: p.supplierId ?? '', supplierName: p.supplierName ?? '-',
        items: items.filter(i => i.quantity > 0).map(i => ({ itemId: i.inventoryItemId, name: p.items.find(x => x.inventoryItemId === i.inventoryItemId)?.itemName ?? i.inventoryItemId, qty: i.quantity })),
        total: round2((after?.refunded ?? 0) - (p.refunded ?? 0)), reason,
      });
    }
    return out;
  };

  const addEmployee = (e: Employee) => setEmployees(prev => [...prev, e]);
  const updateEmployee = (e: Employee) => setEmployees(prev => prev.map(emp => emp.id === e.id ? e : emp));
  const deleteEmployee = (id: string) => setEmployees(prev => prev.filter(emp => emp.id !== id));

  // Local calendar date (toISOString() is UTC and shifts the day for KSA between 00:00-03:00).
  const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const checkIn = (employeeId: string) => {
    const today = localDate();
    // no second open check-in for the same employee on the same day
    if (attendance.some(r => r.employeeId === employeeId && r.date === today && !r.checkOut)) return;
    setAttendance(prev => [{ id: Date.now().toString(), employeeId, date: today, checkIn: new Date().toISOString(), hoursWorked: 0, status: 'present' }, ...prev]);
  };

  const checkOut = (employeeId: string) => {
    const today = localDate();
    setAttendance(prev => prev.map(record => {
      if (record.employeeId === employeeId && record.date === today && !record.checkOut) {
        const checkOutTime = new Date();
        const checkInTime = new Date(record.checkIn);
        const hours = (checkOutTime.getTime() - checkInTime.getTime()) / (1000 * 60 * 60);
        return { ...record, checkOut: checkOutTime.toISOString(), hoursWorked: parseFloat(hours.toFixed(2)) };
      }
      return record;
    }));
  };

  const addManualAttendance = (record: AttendanceRecord) => setAttendance(prev => [record, ...prev]);
  const addLoan = (loan: Loan) => setLoans(prev => [loan, ...prev]);
  const deleteLoan = (id: string) => setLoans(prev => prev.filter(l => l.id !== id));

  const addManufacturingOrder = (order: ManufacturingOrder) => setManufacturingOrders(prev => [order, ...prev]);
  const deleteManufacturingOrder = (id: string) => setManufacturingOrders(prev => prev.filter(o => o.id !== id));

  /**
   * Starting or cancelling an order only changes its status. Completing it runs the production (raw material out,
   * finished product in) and marks the order completed in the same action, so the two cannot disagree.
   * processProduction rejects a second completion of the same order id (idempotent).
   */
  const setManufacturingOrderStatus = (id: string, status: ManufacturingOrder['status']): ActionResult => {
    const order = manufacturingOrders.find(o => o.id === id);
    if (!order) return { ok: false, message: 'أمر التصنيع غير موجود' };
    const now = new Date().toISOString();
    if (status !== 'completed') {
      setManufacturingOrders(prev => prev.map(o => (o.id === id ? {
        ...o, status, startDate: status === 'in_progress' && !o.startDate ? now : o.startDate,
      } : o)));
      return { ok: true };
    }
    const item = menuItems.find(m => m.id === order.outputItemId);
    if (!item || !hasRecipe(item)) return { ok: false, message: 'لا توجد وصفة للمنتج المطلوب تصنيعه' };
    const res = run(processProduction(currentBiz(), productionInputFor(order, item, inventory), bizOptions()));
    if (!res.ok) return res;
    setManufacturingOrders(prev => prev.map(o => (o.id === id ? { ...o, status: 'completed', endDate: now } : o)));
    return { ok: true };
  };
  const updateSettings = (newSettings: AppSettings) => setSettings(newSettings);

  const openShift = (userId: string, userName: string, startBalance: number) => {
    const newShift: Shift = {
      id: `SH-${Date.now()}`,
      userId,
      userName,
      startTime: new Date().toISOString(),
      startBalance,
      totalSales: 0,
      status: 'open'
    };
    setActiveShift(newShift);
    addNotification({
      titleAr: 'تم فتح الوردية', titleEn: 'Shift Opened',
      messageAr: `تم بدء وردية جديدة للمستخدم: ${userName}`, messageEn: `New shift started by: ${userName}`,
      type: 'info'
    });
  };

  const closeShift = (endBalance: number) => {
    if (!activeShift) return;
    const shiftOrders = (orders as SaleOrder[]).filter(o => o.shiftId === activeShift.id);
    const netOf = (o: SaleOrder) => Math.max(0, toMinor(o.total) - toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0)));
    let cashSalesM = 0;
    let cashRefundsM = 0;
    let cardSalesM = 0;
    let creditSalesM = 0;
    for (const o of shiftOrders) {
      if (o.paymentMethod === 'cash') {
        cashSalesM += toMinor(o.total);
        cashRefundsM += toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0));
      } else if (o.paymentMethod === 'card') {
        cardSalesM += netOf(o);
      } else if (o.paymentMethod === 'credit') {
        creditSalesM += netOf(o);
      } else if (o.paymentMethod === 'split' && o.splitPayment) {
        cashSalesM += toMinor(o.splitPayment.cash);
        const refTotalM = toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0));
        let cashRefM = 0;
        if (refTotalM > 0) {
          const fromTx = treasury
            .filter(t => t.referenceId === o.id && t.id.startsWith('TX-R-') && t.id.endsWith('-C'))
            .reduce((s, t) => s + toMinor(t.amount), 0);
          cashRefM = fromTx > 0
            ? Math.min(refTotalM, fromTx)
            : (toMinor(o.total) > 0 ? Math.min(refTotalM, Math.round((refTotalM * toMinor(o.splitPayment.cash)) / toMinor(o.total))) : 0);
        }
        cashRefundsM += cashRefM;
        cardSalesM += Math.max(0, toMinor(o.splitPayment.card) - (refTotalM - cashRefM));
      }
    }
    const cashSales = fromMinor(cashSalesM);
    const cashRefunds = fromMinor(cashRefundsM);
    const cardSales = fromMinor(cardSalesM);
    const creditSales = fromMinor(creditSalesM);
    const shiftCashTx = treasury.filter(t =>
      t.shiftId === activeShift.id
      && !t.id.startsWith('TX-S-')
      && !t.id.startsWith('TX-R-')
      && !t.id.startsWith('VAR-')
      && t.paymentMethod !== 'bank'
    );
    const cashReceipts = fromMinor(shiftCashTx.filter(t => t.type === 'income').reduce((s, t) => s + toMinor(t.amount), 0));
    const cashExpenses = fromMinor(shiftCashTx.filter(t => t.type === 'expense').reduce((s, t) => s + toMinor(t.amount), 0));
    const expectedBalance = fromMinor(
      toMinor(activeShift.startBalance) + toMinor(cashSales) - toMinor(cashRefunds) + toMinor(cashReceipts) - toMinor(cashExpenses)
    );
    const variance = round2(endBalance - expectedBalance);
    if (Math.abs(variance) >= 0.01) {
      run(processShiftVariance(currentBiz(), { id: activeShift.id, userName: activeShift.userName, variance }, bizOptions()));
    }
    const closedShift: Shift = {
      ...activeShift,
      endTime: new Date().toISOString(),
      endBalance,
      expectedBalance,
      cashSales,
      cardSales,
      creditSales,
      cashRefunds,
      cashExpenses,
      cashReceipts,
      variance,
      status: 'closed'
    };
    setShiftHistory(prev => [closedShift, ...prev]);
    setActiveShift(null);
    addNotification({
      titleAr: 'تم إغلاق الوردية', titleEn: 'Shift Closed',
      messageAr: `تم إغلاق وردية المستخدم: ${closedShift.userName}`, messageEn: `Shift closed for: ${closedShift.userName}`,
      type: 'success'
    });
  };

  // Restores every persisted collection (not just 4). The Electron restore flow replaces the SQLite data in the main
  // process and reloads the window; this is used by browser-mode restores / in-memory refreshes.
  const restoreData = (data: any) => applyPersisted(data || {});

  return (
    <DataContext.Provider value={{
      categories, addCategory, updateCategory, deleteCategory,
      menuItems, setMenuItems, addMenuItem, updateMenuItem, deleteMenuItem,
      orders, setOrders, addOrder, confirmSaved, addVehicleSale, updateOrderStatus, recallLastOrder, lastCompletedOrderId, nextOrderNumber,
      tables, addTable, updateTable, deleteTable,
      inventory, setInventory, addInventoryItem, ensureRetailInventoryItem, postHrCash, revertHrCash, setCheckStatus, postBankOpening, undoBankOpening, postSupplierDiscount, undoSupplierDiscount, adjustStock, postCashTransfer, postAssetPurchase, revertAssetPurchase, postDepreciation, completeProduction, editInventoryItem, deleteInventoryItem, transferStock,
      warehouses, addWarehouse, updateWarehouse, deleteWarehouse,
      stockMovements,
      customers, addCustomer, updateCustomer, deleteCustomer,
      suppliers, addSupplier, updateSupplier, deleteSupplier,
      treasury, addTransaction, updateTransaction, deleteTransaction,
      purchases, addPurchase, deletePurchase, returnSale, returnPurchase,
      employees, setEmployees, addEmployee, updateEmployee, deleteEmployee,
      attendance, setAttendance, checkIn, checkOut, addManualAttendance,
      loans, addLoan, deleteLoan,
      manufacturingOrders, addManufacturingOrder, setManufacturingOrderStatus, deleteManufacturingOrder,
      settings, setSettings, updateSettings,
      notifications, addNotification, markAsRead, clearNotifications,
      activeShift, shiftHistory, openShift, closeShift,
      restoreData, flushNow
    }}>
      {children}
    </DataContext.Provider>
  );
};

export const useData = () => {
  const context = useContext(DataContext);
  if (context === undefined) throw new Error('useData must be used within a DataProvider');
  return context;
};
