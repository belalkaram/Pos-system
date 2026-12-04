import { describe, it, expect } from 'vitest';
import { escapeHtml } from '../security/escapeHtml';

describe('escapeHtml', () => {
  it('escapes markup and quotes', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(escapeHtml(`a&b'c\`d`)).toBe('a&amp;b&#39;c&#96;d');
  });
  it('handles null/undefined/numbers', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(12.5)).toBe('12.5');
  });
  it('keeps Arabic text intact', () => {
    expect(escapeHtml('مطعم الشام')).toBe('مطعم الشام');
  });
});
