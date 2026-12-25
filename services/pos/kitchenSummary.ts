// "Needed now" strip on the kitchen screen: how many of each drink, as it has to be made.
import type { CartItem, Order } from '../../types';

export interface NeededLine { key: string; qty: number; name: string }

/** Lines are added together only when size and add-ons are the same: a large almond latte is its own cup. */
export const neededItems = (orders: readonly Pick<Order, 'items'>[], ar: boolean): NeededLine[] => {
  const label = (x: { nameAr: string; nameEn: string }) => (ar ? x.nameAr || x.nameEn : x.nameEn || x.nameAr);
  const out = new Map<string, NeededLine>();
  for (const item of orders.flatMap((o) => o.items as CartItem[])) {
    const addons = [...(item.selectedAddons ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    const key = `${item.id}|${item.selectedVariant?.id ?? ''}|${addons.map((a) => a.id).join(',')}`;
    const seen = out.get(key);
    if (seen) { seen.qty = Math.round((seen.qty + item.quantity) * 1000) / 1000; continue; }
    const extras = [item.selectedVariant ? label(item.selectedVariant) : '', ...addons.map((a) => `+ ${label(a)}`)].filter(Boolean);
    out.set(key, { key, qty: item.quantity, name: extras.length ? `${label(item)} (${extras.join(' ')})` : label(item) });
  }
  return [...out.values()];
};
