// Item profitability calculation shared between ItemProfits screen and MCP item_profitability tool.
// Money is summed in integer minor units (halalas) via services/money.ts.
import { isServiceLine } from '../delivery';
import { ordersInRange } from '../dashboard/aggregates';
import type { ResolvedRange } from '../dashboard/range';
import { recipeCost } from '../inventory';
import { fromMinor, round2, toMinor } from '../money';
import type { InventoryItem, MenuItem, Order } from '../../types';

export interface ItemProfitRow {
  id: string;
  name: string;
  totalSold: number;
  totalRevenue: number;
  totalCost: number;
  profit: number;
  margin: number;
}

export interface ItemProfitStats {
  totalRevenue: number;
  totalCost: number;
  totalProfit: number;
  avgMargin: number;
}

export interface ItemProfitabilityResult {
  items: ItemProfitRow[];
  stats: ItemProfitStats;
}

export interface ComputeItemProfitabilityParams {
  menuItems: readonly MenuItem[];
  inventory: readonly InventoryItem[];
  orders: readonly Order[];
  language: 'ar' | 'en';
  range?: ResolvedRange;
}

export function computeItemProfitability({
  menuItems,
  inventory,
  orders,
  language,
  range,
}: ComputeItemProfitabilityParams): ItemProfitabilityResult {
  const invArray = inventory as InventoryItem[];
  const invCostById = new Map<string, number>(inventory.map((inv) => [inv.id, inv.costPerUnit || 0]));
  const salesByItem = new Map<string, { qty: number; revenueMinor: number }>();

  const filteredOrders = ordersInRange(orders as Order[], range ?? { from: null, to: null });

  for (const order of filteredOrders) {
    const returnedMap = ((order as unknown as { returnedQty?: Record<string, number> }).returnedQty ?? {}) as Record<
      string,
      number
    >;
    const qtyByItemInOrder = new Map<string, number>();
    for (const line of order.items || []) {
      qtyByItemInOrder.set(line.id, (qtyByItemInOrder.get(line.id) ?? 0) + (line.quantity || 0));
    }

    // Net ex-VAT revenue: allocate (subtotal - discount) across lines proportionally.
    const grossMinor = (order.items || []).reduce(
      (s, l) => s + toMinor((l.totalItemPrice || 0) * (l.quantity || 0)),
      0,
    );
    const netMinor = Math.max(0, toMinor(order.subtotal ?? 0) - toMinor(order.discount || 0));
    const allocFactor = grossMinor > 0 && order.subtotal != null ? netMinor / grossMinor : 1;

    for (const line of order.items || []) {
      if (isServiceLine(line)) continue;
      const lineQty = line.quantity || 0;
      const totalForItem = qtyByItemInOrder.get(line.id) ?? 0;
      if (lineQty <= 0 || totalForItem <= 0) continue;
      const returnedForItem = Math.max(0, returnedMap[line.id] ?? 0);
      const keptRatio = Math.max(0, totalForItem - returnedForItem) / totalForItem;
      const netLineQty = lineQty * keptRatio;
      const lineRevMinor = Math.round(toMinor((line.totalItemPrice || 0) * netLineQty) * allocFactor);

      const acc = salesByItem.get(line.id) ?? { qty: 0, revenueMinor: 0 };
      acc.qty += netLineQty;
      acc.revenueMinor += lineRevMinor;
      salesByItem.set(line.id, acc);
    }
  }

  const items: ItemProfitRow[] = menuItems
    .map((item) => {
      const itemName = language === 'ar' ? item.nameAr : item.nameEn;
      const rec = salesByItem.get(item.id) ?? { qty: 0, revenueMinor: 0 };
      const totalSold = Math.round(rec.qty * 1000) / 1000;
      const totalRevenue = fromMinor(rec.revenueMinor);

      const fromRecipe = item.recipe && item.recipe.length > 0 ? recipeCost(item.recipe, invArray) : null;
      const unitCost = round2(
        fromRecipe !== null
          ? fromRecipe
          : (invCostById.get(item.id) ?? invCostById.get(`FG-${item.id}`) ?? item.cost ?? 0),
      );

      const totalCost = round2(totalSold * unitCost);
      const profit = fromMinor(toMinor(totalRevenue) - toMinor(totalCost));
      const margin = totalRevenue > 0 ? (profit / totalRevenue) * 100 : 0;

      return {
        id: item.id,
        name: itemName,
        totalSold,
        totalRevenue,
        totalCost,
        profit,
        margin,
      };
    })
    .sort((a, b) => b.profit - a.profit);

  const totalRevenueMinor = items.reduce((s, i) => s + toMinor(i.totalRevenue), 0);
  const totalCostMinor = items.reduce((s, i) => s + toMinor(i.totalCost), 0);
  const totalProfitMinor = items.reduce((s, i) => s + toMinor(i.profit), 0);
  const soldItems = items.filter((i) => i.totalSold > 0);

  return {
    items,
    stats: {
      totalProfit: fromMinor(totalProfitMinor),
      totalCost: fromMinor(totalCostMinor),
      totalRevenue: fromMinor(totalRevenueMinor),
      avgMargin: soldItems.length > 0 ? soldItems.reduce((s, i) => s + i.margin, 0) / soldItems.length : 0,
    },
  };
}
