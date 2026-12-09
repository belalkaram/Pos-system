import { fromMinor, mulBp, toBp, toMinor } from './money';

export interface TotalsInput {
  /** Sum of line totals, as shown on the menu (VAT-inclusive when pricesIncludeTax). */
  itemsGross: number;
  /** Discount in the same basis as itemsGross. Capped to itemsGross. */
  discount?: number;
  /** Discount as a percentage 0-100 (used only if `discount` is not given). */
  discountPercent?: number;
  serviceRate?: number; // e.g. 0.12
  applyService?: boolean;
  taxRate: number; // e.g. 0.15
  pricesIncludeTax?: boolean; // default true (KSA retail)
}

export interface Totals {
  /** Items value excluding VAT, after discount. */
  subtotal: number;
  discount: number;
  serviceCharge: number;
  /** Amount subject to VAT (subtotal + serviceCharge). */
  taxableAmount: number;
  tax: number;
  total: number;
}

/**
 * Pure totals calculation in integer halalas.
 * Service charge is calculated on the ex-VAT items value and is itself taxable (ZATCA treatment).
 * Invariant: subtotal + serviceCharge + tax === total (exactly, in halalas).
 */
export const calculateTotals = (input: TotalsInput): Totals => {
  const inclusive = input.pricesIncludeTax !== false;
  const taxBp = toBp(input.taxRate);
  const gross = Math.max(0, toMinor(input.itemsGross));
  let discount = input.discount !== undefined
    ? Math.max(0, toMinor(input.discount))
    : mulBp(gross, toBp(Math.min(100, Math.max(0, input.discountPercent ?? 0)) / 100));
  discount = Math.min(discount, gross);
  const afterDiscount = gross - discount;

  // value ex-VAT of items
  const netItems = inclusive ? Math.round((afterDiscount * 10000) / (10000 + taxBp)) : afterDiscount;
  const service = input.applyService ? mulBp(netItems, toBp(input.serviceRate ?? 0)) : 0;
  const taxable = netItems + service;
  // Inclusive prices without service: the customer pays exactly the menu price, VAT is the remainder.
  const tax = inclusive && service === 0 ? afterDiscount - netItems : mulBp(taxable, taxBp);
  const total = taxable + tax;

  return {
    subtotal: fromMinor(netItems),
    discount: fromMinor(discount),
    serviceCharge: fromMinor(service),
    taxableAmount: fromMinor(taxable),
    tax: fromMinor(tax),
    total: fromMinor(total),
  };
};

/**
 * One cart line in SAR, rounded to the halala like the printed receipt: unit price x quantity, where the
 * quantity may be a weight (0.840 kg). Sum lines with this, never the unrounded products.
 */
export const lineTotal = (unitPrice: number, quantity: number): number => fromMinor(Math.round(toMinor(unitPrice) * quantity));
