import { describe, expect, it } from 'vitest';
import { TRANSLATIONS } from '../constants';
// @ts-ignore ESM script helper
import { scanSource, checkTranslationsParity } from '../scripts/verify-i18n.mjs';

describe('i18n AR/EN verification', () => {
  it('TRANSLATIONS.en and TRANSLATIONS.ar have full key parity and valid scripts', () => {
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    const arKeys = Object.keys(TRANSLATIONS.ar).sort();
    expect(enKeys).toEqual(arKeys);
    for (const k of enKeys) {
      const enVal = String((TRANSLATIONS.en as Record<string, string>)[k]);
      const arVal = String((TRANSLATIONS.ar as Record<string, string>)[k]);
      expect(enVal.trim().length, `empty EN key ${k}`).toBeGreaterThan(0);
      expect(arVal.trim().length, `empty AR key ${k}`).toBeGreaterThan(0);
      expect(enVal, `Arabic chars in EN key ${k}`).not.toMatch(/[\u0600-\u06FF]/);
    }
    expect(checkTranslationsParity()).toEqual([]);
  });

  it('detects hardcoded Arabic, hardcoded English, literal dir="rtl", hardcoded locales, and missing useLanguage()', () => {
    const badSample = `
import React from 'react';
export const BadScreen = () => (
  <div dir="rtl">
    <h1>لوحة التحكم</h1>
    <p>Total Revenue</p>
    <span>{new Date().toLocaleDateString('ar-EG')}</span>
  </div>
);`;
    const issues = scanSource('pages/BadScreen.tsx', badSample);
    const rules = new Set(issues.map((i: { rule: string }) => i.rule));
    expect(rules.has('HARDCODED_DIR_RTL')).toBe(true);
    expect(rules.has('HARDCODED_AR')).toBe(true);
    expect(rules.has('HARDCODED_EN')).toBe(true);
    expect(rules.has('HARDCODED_LOCALE')).toBe(true);
    expect(rules.has('MISSING_USE_LANGUAGE')).toBe(true);
  });

  it('passes properly localized AR/EN components using useLanguage(), t(), and dynamic dir/locale', () => {
    const goodSample = `
import React from 'react';
import { useLanguage } from '../context/LanguageContext';
export const GoodScreen = () => {
  const { language, dir, t } = useLanguage();
  return (
    <div dir={dir}>
      <h1>{t('dashboard')}</h1>
      <p>{language === 'ar' ? 'الإجمالي' : 'Total'}</p>
      <span>{new Date().toLocaleDateString(language === 'ar' ? 'ar-SA' : 'en-US')}</span>
    </div>
  );
};`;
    const issues = scanSource('pages/GoodScreen.tsx', goodSample);
    expect(issues).toEqual([]);
  });

  it('catches hardcoded Arabic after self-closing JSX icons and alongside t() props', () => {
    const regressionSample = `
import React from 'react';
import { useLanguage } from '../context/LanguageContext';
export const RegressionScreen = () => {
  const { t } = useLanguage();
  return (
    <div>
      <h3 className="x"><TrendingUp /> مبيعات آخر ٧ أيام</h3>
      <StatCard title={t('totalSales')} subtitle="إجمالي الدخل" />
      {items.length === 0 ? <div>لا توجد بيانات</div> : null}
    </div>
  );
};`;
    const issues = scanSource('pages/RegressionScreen.tsx', regressionSample);
    const arIssues = issues.filter((i: { rule: string }) => i.rule === 'HARDCODED_AR');
    expect(arIssues).toHaveLength(3);
  });
});
