import { describe, expect, it } from 'vitest';
import { DEFAULT_SCALE_CONFIG, createScanDetector, ean13CheckDigit, isValidEan13, parseScaleBarcode, resolveScan, labelCode } from './barcode';

const label = (body12: string) => body12 + ean13CheckDigit(body12);

describe('EAN-13', () => {
  it('computes and checks the GS1 check digit', () => {
    expect(ean13CheckDigit('629100000000')).toBe(Number(label('629100000000')[12]));
    expect(isValidEan13('4006381333931')).toBe(true); // well-known valid EAN
    expect(isValidEan13('4006381333932')).toBe(false);
    expect(isValidEan13('400638133393')).toBe(false);
  });
});

describe('scale labels', () => {
  it('reads PLU + weight in grams', () => {
    expect(parseScaleBarcode(label('211234501250'))).toEqual({ plu: '12345', weightKg: 1.25 });
  });
  it('reads price-embedded labels when the store uses them', () => {
    expect(parseScaleBarcode(label('221234501875'), { ...DEFAULT_SCALE_CONFIG, mode: 'price' })).toEqual({ plu: '12345', priceMinor: 1875 });
  });
  it('rejects wrong check digits, other prefixes and zero values', () => {
    const good = label('211234501250');
    expect(parseScaleBarcode(good.slice(0, 12) + ((Number(good[12]) + 1) % 10))).toBeNull();
    expect(parseScaleBarcode(label('611234501250'))).toBeNull();
    expect(parseScaleBarcode(label('211234500000'))).toBeNull();
  });
});

describe('resolving a scan', () => {
  const items = [
    { id: 'item-0000-milk1234', basePrice: 6.5, barcode: '6281007012345', available: true },
    { id: 'item-0000-banana99', basePrice: 7.95, plu: '00042', isWeighted: true, available: true },
    { id: 'item-0000-cheese77', basePrice: 0, plu: '00043', isWeighted: true },
    { id: 'item-0000-oldbread', basePrice: 3, barcode: '6281000000001', available: false },
  ];

  it('matches plain barcodes with quantity 1', () => {
    expect(resolveScan('6281007012345', items)).toMatchObject({ ok: true, quantity: 1, source: 'barcode', item: { id: 'item-0000-milk1234' } });
  });
  it('uses the scale weight as the quantity of a weighted item (PLU leading zeros ignored)', () => {
    expect(resolveScan(label('210004200840'), items)).toMatchObject({ ok: true, quantity: 0.84, source: 'scale', item: { id: 'item-0000-banana99' } });
  });
  it('derives the weight from a price label, to the gram', () => {
    // 15.90 SAR at 7.95 / kg = 2.000 kg
    expect(resolveScan(label('220004201590'), items, { ...DEFAULT_SCALE_CONFIG, mode: 'price' })).toMatchObject({ ok: true, quantity: 2 });
    expect(resolveScan(label('220004301590'), items, { ...DEFAULT_SCALE_CONFIG, mode: 'price' })).toMatchObject({ ok: false, reason: 'BAD_PRICE' });
  });
  it('accepts the labels this app prints (last 8 characters of the id)', () => {
    expect(resolveScan('milk1234', items)).toMatchObject({ ok: true, source: 'label', item: { id: 'item-0000-milk1234' } });
  });
  it('refuses unknown and unavailable items with a clear message', () => {
    expect(resolveScan('9999999999999', items)).toMatchObject({ ok: false, reason: 'NOT_FOUND' });
    expect(resolveScan('6281000000001', items)).toMatchObject({ ok: false, reason: 'UNAVAILABLE' });
    expect(resolveScan('   ', items)).toMatchObject({ ok: false, reason: 'NOT_FOUND' });
  });
});

describe('hardware scanner detection', () => {
  it('returns a code typed within milliseconds and ending with Enter', () => {
    const feed = createScanDetector();
    let t = 1000;
    for (const ch of '6281007012345') expect(feed(ch, (t += 5))).toBeNull();
    expect(feed('Enter', (t += 5))).toBe('6281007012345');
  });
  it('ignores human typing (slow keys) and short bursts', () => {
    const feed = createScanDetector();
    let t = 0;
    for (const ch of '62810070') feed(ch, (t += 200));
    expect(feed('Enter', (t += 200))).toBeNull();
    for (const ch of '123') feed(ch, (t += 5));
    expect(feed('Enter', (t += 5))).toBeNull();
  });
});

describe('printed labels', () => {
  it('scan back to the item: with a barcode, without one, and with only a PLU', () => {
    const items = [
      { id: '0b7c4c1e-7a1f-4d7e-9a55-1234567890ab', basePrice: 5, barcode: '6281000000024' },
      { id: '9d1f2a33-52c4-4a3b-b1de-abcdefabcdef', basePrice: 7 },
      { id: '5a5a5a5a-1111-2222-3333-999988887777', basePrice: 9, plu: '12' },
    ];
    for (const item of items) {
      expect(resolveScan(labelCode(item), items)).toMatchObject({ ok: true, item: { id: item.id } });
    }
  });
});
