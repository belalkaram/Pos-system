import { describe, it, expect } from 'vitest';
import { generateZatcaBase64 } from '../utils/zatca';

describe('smoke', () => {
  it('generates a non-empty ZATCA base64 payload', () => {
    const out = generateZatcaBase64('Shop', '300000000000003', '2026-01-01T10:00:00Z', '115.00', '15.00');
    expect(out.length).toBeGreaterThan(20);
  });
});
