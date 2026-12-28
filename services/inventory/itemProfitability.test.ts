import { describe, expect, it } from 'vitest';
import { computeItemProfitability } from './itemProfitability';
import type { InventoryItem, MenuItem, Order } from '../../types';

const makeMenuItem = (overrides: Partial<MenuItem>): MenuItem => ({
  id: 'm1',
  nameAr: 'قهوة',
  nameEn: 'Coffee',
  basePrice: 20,
  cost: 5,
  categoryId: 'cat1',
  image: '',
  available: true,
  variants: [],
  addons: [],
  ...overrides,
});

const makeInventoryItem = (overrides: Partial<InventoryItem>): InventoryItem => ({
  id: 'inv1',
  nameAr: 'بن',
  nameEn: 'Beans',
  unit: 'kg',
  minLevel: 5,
  costPerUnit: 40,
  warehouseQuantities: { w1: 10 },
  ...overrides,
});

const makeOrder = (overrides: Partial<Order> & { returnedQty?: Record<string, number> }): Order => ({
  id: 'o1',
  items: [],
  subtotal: 0,
  discount: 0,
  tax: 0,
  serviceCharge: 0,
  total: 0,
  paymentMethod: 'cash',
  type: 'takeaway',
  status: 'completed',
  createdAt: '2026-03-10T10:00:00.000Z',
  ...overrides,
});

describe('computeItemProfitability', () => {
  it('computes revenue, recipe/inventory/fallback cost, returns, discounts, and skips cancelled & service lines', () => {
    const menuItems: MenuItem[] = [
      makeMenuItem({
        id: 'espresso',
        nameAr: 'اسبريسو',
        nameEn: 'Espresso',
        basePrice: 15,
        cost: 3,
        recipe: [{ inventoryItemId: 'beans', quantity: 20, unit: 'g' }], // 0.02 kg * 100 SAR/kg = 2.00 SAR
      }),
      makeMenuItem({
        id: 'water',
        nameAr: 'ماء',
        nameEn: 'Water',
        basePrice: 5,
        cost: 1,
      }),
      makeMenuItem({
        id: 'cake',
        nameAr: 'كيك',
        nameEn: 'Cake',
        basePrice: 25,
        cost: 8,
      }),
    ];

    const inventory: InventoryItem[] = [
      makeInventoryItem({ id: 'beans', costPerUnit: 100 }),
      makeInventoryItem({ id: 'FG-water', costPerUnit: 1.5 }),
    ];

    const orders: Order[] = [
      // Order 1: 2 espresso (30) + 1 water (5) + delivery fee (10) = 45 gross, discount 9 => net 36 (allocFactor = 0.8)
      makeOrder({
        id: 'o1',
        createdAt: '2026-03-10T10:00:00.000Z',
        subtotal: 45,
        discount: 9,
        total: 41.4,
        items: [
          { ...menuItems[0], quantity: 2, selectedAddons: [], totalItemPrice: 15 },
          { ...menuItems[1], quantity: 1, selectedAddons: [], totalItemPrice: 5 },
          { ...menuItems[2], id: '__delivery_fee__', nameAr: 'رسوم توصيل', nameEn: 'Delivery Fee', quantity: 1, selectedAddons: [], totalItemPrice: 10 } as unknown as Order['items'][number],
        ],
      }),
      // Order 2: 2 cake (50), 1 returned => net 1 cake = 25
      makeOrder({
        id: 'o2',
        createdAt: '2026-03-12T10:00:00.000Z',
        subtotal: 50,
        discount: 0,
        total: 57.5,
        returnedQty: { cake: 1 },
        items: [{ ...menuItems[2], quantity: 2, selectedAddons: [], totalItemPrice: 25 }],
      }),
      // Cancelled order should be ignored
      makeOrder({
        id: 'o3',
        status: 'cancelled',
        createdAt: '2026-03-12T11:00:00.000Z',
        subtotal: 100,
        total: 115,
        items: [{ ...menuItems[0], quantity: 10, selectedAddons: [], totalItemPrice: 10 }],
      }),
    ];

    const res = computeItemProfitability({ menuItems, inventory, orders, language: 'en' });

    const espresso = res.items.find((i) => i.id === 'espresso')!;
    expect(espresso.totalSold).toBe(2);
    expect(espresso.totalRevenue).toBe(24); // 30 * 0.8
    expect(espresso.totalCost).toBe(4); // 2 * 2.00
    expect(espresso.profit).toBe(20);

    const water = res.items.find((i) => i.id === 'water')!;
    expect(water.totalSold).toBe(1);
    expect(water.totalRevenue).toBe(4); // 5 * 0.8
    expect(water.totalCost).toBe(1.5); // FG-water
    expect(water.profit).toBe(2.5);

    const cake = res.items.find((i) => i.id === 'cake')!;
    expect(cake.totalSold).toBe(1);
    expect(cake.totalRevenue).toBe(25);
    expect(cake.totalCost).toBe(8);
    expect(cake.profit).toBe(17);

    expect(res.stats.totalRevenue).toBe(53);
    expect(res.stats.totalCost).toBe(13.5);
    expect(res.stats.totalProfit).toBe(39.5);
  });

  it('filters orders by optional ResolvedRange for MCP reporting', () => {
    const item = makeMenuItem({ id: 'espresso', nameAr: 'اسبريسو', nameEn: 'Espresso', basePrice: 10, cost: 2 });
    const orders: Order[] = [
      makeOrder({
        id: 'o1',
        createdAt: '2026-03-01T10:00:00.000Z',
        subtotal: 10,
        total: 11.5,
        items: [{ ...item, quantity: 1, selectedAddons: [], totalItemPrice: 10 }],
      }),
      makeOrder({
        id: 'o2',
        createdAt: '2026-03-10T10:00:00.000Z',
        subtotal: 20,
        total: 23,
        items: [{ ...item, quantity: 2, selectedAddons: [], totalItemPrice: 10 }],
      }),
    ];

    const ranged = computeItemProfitability({
      menuItems: [item],
      inventory: [],
      orders,
      language: 'ar',
      range: {
        from: new Date('2026-03-05T00:00:00.000Z'),
        to: new Date('2026-03-15T23:59:59.999Z'),
      },
    });
    expect(ranged.items[0].name).toBe('اسبريسو');
    expect(ranged.items[0].totalSold).toBe(2);
    expect(ranged.items[0].totalRevenue).toBe(20);
    expect(ranged.items[0].totalCost).toBe(4);
    expect(ranged.items[0].profit).toBe(16);
  });
});
