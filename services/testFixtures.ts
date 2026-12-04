import type { CartItem, InventoryItem, MenuItem, Order } from '../types';
import { buildDefaultChart } from './accounting/chart';
import type { BusinessOptions, BusinessState } from './business';

export const menu: MenuItem[] = [
  { id: 'm1', nameAr: 'برجر', nameEn: 'Burger', basePrice: 23, cost: 8, categoryId: 'c', image: '', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'i-meat', quantity: 0.2 }, { inventoryItemId: 'i-bun', quantity: 1 }] },
  { id: 'm2', nameAr: 'قهوة', nameEn: 'Coffee', basePrice: 11.5, cost: 2, categoryId: 'c', image: '', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'i-coffee', quantity: 0.02 }] },
  { id: 'm3', nameAr: 'ماء', nameEn: 'Water', basePrice: 2, cost: 0.5, categoryId: 'c', image: '', available: true, variants: [], addons: [] },
];

export const cartItem = (id: string, quantity: number): CartItem => {
  const m = menu.find(x => x.id === id)!;
  return { ...m, quantity, selectedAddons: [], totalItemPrice: m.basePrice };
};

export const makeInventory = (): InventoryItem[] => [
  { id: 'i-meat', nameAr: 'لحم', nameEn: 'Meat', unit: 'kg', minLevel: 1, costPerUnit: 40, warehouseQuantities: { w1: 10, w2: 0 } },
  { id: 'i-bun', nameAr: 'خبز', nameEn: 'Bun', unit: 'pc', minLevel: 10, costPerUnit: 0.5, warehouseQuantities: { w1: 100, w2: 0 } },
  { id: 'i-coffee', nameAr: 'قهوة', nameEn: 'Coffee', unit: 'kg', minLevel: 1, costPerUnit: 120, warehouseQuantities: { w1: 5, w2: 0 } },
];

export const makeState = (): BusinessState => ({
  inventory: makeInventory(), stockMovements: [], treasury: [],
  customers: [{ id: 'c1', name: 'عميل', phone: '', balance: 0 }],
  suppliers: [{ id: 's1', name: 'مورد', phone: '', balance: 0 }],
  orders: [], purchases: [], counters: {}, cancelled: [],
  ledger: { accounts: buildDefaultChart(), entries: [], lock: { closedThrough: null } },
});

export const opts = (over: Partial<BusinessOptions> = {}): BusinessOptions => ({
  menuItems: menu, warehouseId: 'w1', allowNegativeStock: false, now: '2026-03-01T10:00:00.000Z', by: { name: 'tester', role: 'admin' }, ...over,
});

export const makeOrder = (id: string, lines: [string, number][], method: Order['paymentMethod'], extra: Partial<Order> = {}): Order => {
  const items = lines.map(([m, q]) => cartItem(m, q));
  const gross = items.reduce((s, i) => s + i.totalItemPrice * i.quantity, 0);
  const total = gross; // inclusive price, no service
  const subtotal = Math.round((total / 1.15) * 100) / 100;
  const tax = Math.round((total - subtotal) * 100) / 100;
  return {
    id, items, subtotal, discount: 0, tax, serviceCharge: 0, total, paymentMethod: method, type: 'takeaway',
    status: 'pending', createdAt: '2026-03-01T10:00:00.000Z', ...extra,
  };
};
