
export type Language = 'en' | 'ar';

export type UserRole = 'admin' | 'manager' | 'cashier' | 'accountant' | 'chef';

export interface User {
  id: string;
  name: string;
  role: UserRole;
  pin: string;
}

export interface Category {
  id: string;
  nameAr: string;
  nameEn: string;
  icon?: string;
}

export interface ProductVariant {
  id: string;
  nameAr: string;
  nameEn: string;
  price: number;
}

export interface ProductAddon {
  id: string;
  nameAr: string;
  nameEn: string;
  price: number;
  /** set when the choice came from a modifier group: a copy taken at the time of sale */
  groupId?: string;
  /** stock one unit of this choice consumes */
  stock?: { itemId: string; qty: number; unit?: string };
}

export interface RecipeItem {
  inventoryItemId: string;
  quantity: number;
  /** unit the quantity is written in (g for an ingredient stocked in kg); absent = the stock item's unit */
  unit?: string;
}

export interface MenuItem {
  id: string;
  nameEn: string;
  nameAr: string;
  basePrice: number;
  cost: number;
  categoryId: string;
  image: string;
  available: boolean;
  variants: ProductVariant[];
  addons: ProductAddon[];
  recipe?: RecipeItem[]; // Linked ingredients
  /** retail (R7): barcode printed on the product */
  barcode?: string;
  /** retail (R7): item code on in-store scale labels */
  plu?: string;
  /** retail (R7): basePrice is per kg and the cart quantity is a weight */
  isWeighted?: boolean;
}

export interface CartItem extends MenuItem {
  quantity: number;
  notes?: string;
  selectedVariant?: ProductVariant;
  selectedAddons: ProductAddon[];
  totalItemPrice: number;
}

export interface Order {
  id: string;
  /** delivery orders (module `delivery`): travels with the invoice; the server creates the delivery row from it */
  delivery?: import('./services/delivery').OrderDelivery;
  orderNumber?: string;
  issuedAt?: string;
  printed?: boolean;
  printedAt?: string;
  items: CartItem[];
  subtotal: number;
  discount: number;
  tax: number;
  serviceCharge: number;
  total: number;
  paymentMethod: 'cash' | 'card' | 'credit' | 'split';
  splitPayment?: { cash: number; card: number };
  amountReceived?: number;
  changeAmount?: number;
  customerId?: string;
  type: 'dine-in' | 'takeaway' | 'delivery';
  tableId?: string;
  status: 'pending' | 'preparing' | 'ready' | 'completed' | 'cancelled';
  createdAt: string;
  completedAt?: string;
  shiftId?: string;
  branchId?: string;
  performedBy?: { name: string; role: string };
  salesRepId?: string;
  salesRepName?: string;
  /** promotions included in `discount` (R7) */
  promotions?: { promotionId: string; name: string; amount: number }[];
}

export interface Shift {
  id: string;
  userId: string;
  userName: string;
  startTime: string;
  endTime?: string;
  startBalance: number;
  endBalance?: number;
  expectedBalance?: number;
  totalSales: number;
  cashSales?: number;
  cardSales?: number;
  creditSales?: number;
  cashRefunds?: number;
  cashExpenses?: number;
  cashReceipts?: number;
  variance?: number;
  status: 'open' | 'closed';
  branchId?: string;
}

/** One round of items sent from a table to the kitchen (restaurant/cafe open tab). */
export interface TableTabBatch {
  id: string;
  sentAt: string;
  lines: CartItem[];
  status: 'pending' | 'preparing' | 'ready' | 'served';
}

/** An open, unpaid bill sitting on a table: rounds are added, then paid in full or split. */
export interface TableTab {
  openedAt: string;
  batches: TableTabBatch[];
}

export interface Table {
  id: string;
  name: string;
  capacity: number;
  status: 'available' | 'occupied' | 'reserved' | 'bill_requested';
  currentOrderId?: string;
  /** open unpaid bill (see services/pos/tableTabs.ts) */
  tab?: TableTab;
  x?: number;
  y?: number;
}

export interface AppSettings {
  /** retail (R7): how in-store scale labels are read; default GS1 20-29 + 5-digit item code + weight in grams */
  scaleBarcode?: { prefixes: string[]; itemDigits: number; mode: 'weight' | 'price' };
  restaurantNameEn: string;
  restaurantNameAr: string;
  branchNameAr: string;
  taxId: string;
  addressAr: string;
  phone: string;
  taxRate: number;
  serviceRate: number;
  currencyEn: string;
  currencyAr: string;
  /** ISO 3166-1 alpha-2, chosen in Settings together with the currency (services/currencies.ts) */
  countryCode?: string;
  printerName: string;
  printFormat: 'a4' | 'thermal';
  autoBackup: boolean;
  defaultAutoPrint?: boolean;
  defaultCompactView?: boolean;
  salesWarehouseId?: string;
  allowNegativeStock?: boolean;
  /** customer order display: list delivery orders too (takeaway is always listed) */
  orderDisplayDelivery?: boolean;
  adminUsername?: string;
  adminPassword?: string;
  receiptFooter?: string;
}

export interface Notification {
  id: string;
  titleAr: string;
  titleEn: string;
  messageAr: string;
  messageEn: string;
  type: 'info' | 'success' | 'warning' | 'error';
  createdAt: string;
  isRead: boolean;
}

export interface Warehouse {
  id: string;
  name: string;
  location?: string;
}

export interface InventoryItem {
  id: string;
  nameEn: string;
  nameAr: string;
  unit: string;
  minLevel: number;
  costPerUnit: number;
  warehouseQuantities: { [warehouseId: string]: number };
}

export interface StockMovement {
  id: string;
  itemId: string;
  warehouseId: string;
  type: 'purchase' | 'sale' | 'transfer_in' | 'transfer_out' | 'adjustment' | 'production';
  quantity: number;
  date: string;
  notes?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address?: string;
  balance: number;
  creditLimit?: number;
  vatNumber?: string;
  crNumber?: string;
  email?: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  address?: string;
  companyName?: string;
  balance: number;
  vatNumber?: string;
  crNumber?: string;
}

export interface PurchaseItem {
  inventoryItemId: string;
  itemName: string;
  quantity: number;
  cost: number;
  total: number;
}

export interface Purchase {
  id: string;
  supplierId?: string;
  supplierName?: string;
  warehouseId: string;
  invoiceNumber: string;
  date: string;
  dueDate?: string;
  branchId?: string;
  items: PurchaseItem[];
  totalAmount: number;
  vat?: number;
  paymentMethod: 'cash' | 'credit';
  notes?: string;
  performedBy?: { name: string; role: string };
}

export interface TreasuryTransaction {
  id: string;
  type: 'income' | 'expense';
  category: 'purchases' | 'salaries' | 'sales' | 'general' | 'debt_payment' | 'rent' | 'maintenance' | 'utilities' | 'other';
  amount: number;
  paymentMethod?: 'cash' | 'bank';
  date: string;
  description: string;
  referenceId?: string; // Order ID or Invoice ID
  shiftId?: string;
  branchId?: string;
  performedBy?: {
    name: string;
    role: string;
  };
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  date: string;
  checkIn: string;
  checkOut?: string;
  hoursWorked: number;
  status: 'present' | 'absent' | 'late';
}

/** Production order: makes `quantity` units of a menu item from that item's recipe (see services/manufacturing). */
export interface ManufacturingOrder {
  id: string;
  orderNumber: string;
  outputItemId: string;
  outputName: string;
  quantity: number;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  startDate?: string;
  endDate?: string;
  notes?: string;
  createdAt: string;
}

export interface Loan {
  id: string;
  employeeId: string;
  amount: number;
  date: string;
  note?: string;
}

export interface Employee {
  id: string;
  nameEn: string;
  nameAr: string;
  role: string;
  baseSalary: number;
  penaltyDays: number;
  absenceDays: number;
  bonuses: number;
  insurance: number;
  status: 'active' | 'inactive';
  joinDate: string;
  leftDate?: string;
  shiftStart: string;
  shiftEnd: string;
  phone: string;
  username?: string;
  password?: string;
}
