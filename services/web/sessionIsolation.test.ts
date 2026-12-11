// A shared browser must not carry one store's work into the next session (another store or another cashier).
import { beforeEach, describe, expect, it } from 'vitest';
import { clearBusinessStorage } from './webBridge';
import { useCartStore } from '../../store/cartStore';

class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

describe('clearing a session on a shared browser', () => {
  let storage: MemStorage;
  beforeEach(() => {
    storage = new MemStorage();
    (globalThis as any).sessionStorage = new MemStorage();
  });

  it('removes business data and the persisted cart but keeps device preferences', () => {
    for (const [k, v] of Object.entries({ 'app-theme': 'dark', language: 'ar', web_last_store: 'store-a', 'smart-pos-cart-storage-v2': '{"state":{}}', accounting_ledger: '[]', customers: '[]' })) storage.setItem(k, v);
    clearBusinessStorage(storage as unknown as Storage);
    expect(storage.getItem('smart-pos-cart-storage-v2')).toBeNull();
    expect(storage.getItem('accounting_ledger')).toBeNull();
    expect(storage.getItem('customers')).toBeNull();
    expect(storage.getItem('app-theme')).toBe('dark');
    expect(storage.getItem('web_last_store')).toBe('store-a');
  });

  it('empties the in-memory cart and held orders, so they are not written back under the next store', () => {
    const item = { id: 'i1', nameAr: 'خبز', nameEn: 'Bread', basePrice: 2, cost: 1, categoryId: 'c', image: '', available: true, variants: [], addons: [] };
    useCartStore.getState().addToCart(item, null, []);
    useCartStore.getState().holdOrder();
    useCartStore.getState().addToCart(item, null, []);
    expect(useCartStore.getState().heldOrders).toHaveLength(1);
    expect(useCartStore.getState().cart).toHaveLength(1);
    clearBusinessStorage(storage as unknown as Storage);
    expect(useCartStore.getState().cart).toEqual([]);
    expect(useCartStore.getState().heldOrders).toEqual([]);
  });
});
