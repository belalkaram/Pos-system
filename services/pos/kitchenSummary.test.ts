import { describe, expect, it } from 'vitest';
import { neededItems } from './kitchenSummary';
import { menu } from '../testFixtures';
import type { CartItem } from '../../types';

const line = (quantity: number, variant?: string, addons: string[] = []): CartItem => ({
  ...menu[0], id: 'latte', nameAr: 'لاتيه', nameEn: 'Latte', quantity, totalItemPrice: 15,
  ...(variant ? { selectedVariant: { id: variant, nameAr: 'كبير', nameEn: 'Large', price: 4 } } : {}),
  selectedAddons: addons.map((id) => ({ id, nameAr: id, nameEn: id, price: 0 })),
});

describe('kitchen "needed now" summary', () => {
  it('keeps sizes and add-ons apart and names them', () => {
    const out = neededItems([{ items: [line(1), line(2, 'v-l', ['almond'])] }, { items: [line(1, 'v-l', ['almond']), line(1, 'v-l')] }], false);
    expect(out.map((x) => [x.qty, x.name])).toEqual([[1, 'Latte'], [3, 'Latte (Large + almond)'], [1, 'Latte (Large)']]);
  });
});
