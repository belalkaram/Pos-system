import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaxInvoiceA4Html, buildThermalReceiptHtml } from '../utils/printService';
import { ReceiptTemplate } from '../components/ReceiptTemplate';
import type { AppSettings, Order } from '../types';

const settings: AppSettings = {
  restaurantNameAr: 'مطعم الذواقة',
  restaurantNameEn: 'Gourmet Kitchen',
  branchNameAr: 'الفرع الرئيسي',
  taxId: '310123456700003',
  addressAr: 'الرياض - حي العليا',
  phone: '0500000000',
  taxRate: 0.15,
  serviceRate: 0,
  currencyEn: 'SAR',
  currencyAr: 'ر.س',
  printerName: 'POS-80',
  printFormat: 'thermal',
  autoBackup: false,
};

const sampleOrder: Order = {
  id: 'ORD-1001',
  items: [
    {
      id: 'item-1',
      nameAr: 'برجر دجاج',
      nameEn: 'Chicken Burger',
      basePrice: 25,
      cost: 10,
      categoryId: 'burgers',
      image: '',
      available: true,
      variants: [],
      addons: [],
      quantity: 2,
      selectedAddons: [],
      totalItemPrice: 25,
    },
  ],
  subtotal: 43.48,
  discount: 0,
  tax: 6.52,
  serviceCharge: 0,
  total: 50,
  paymentMethod: 'cash',
  type: 'dine-in',
  status: 'completed',
  createdAt: '2026-05-15T10:30:00.000Z',
  performedBy: { name: 'أحمد', role: 'cashier' },
};

describe('Bilingual Arabic-primary tax invoices & receipts', () => {
  describe('buildTaxInvoiceA4Html', () => {
    it('renders Arabic primary + English labels when language is en (Simplified)', () => {
      const html = buildTaxInvoiceA4Html({
        order: sampleOrder,
        settings,
        currency: 'SAR',
        language: 'en',
        qrValue: 'ZATCA_QR',
      });

      expect(html).toContain('lang="ar" dir="rtl"');
      expect(html).toContain('فاتورة ضريبية مبسطة');
      expect(html).toContain('Simplified Tax Invoice');
      expect(html).toContain(settings.restaurantNameAr);
      expect(html).toContain(settings.restaurantNameEn);
      expect(html).toContain('برجر دجاج');
      expect(html).toContain('Chicken Burger');
      expect(html).toContain('ضريبة القيمة المضافة');
      expect(html).toContain('VAT');
      expect(html).toContain('2026');
    });

    it('renders standard Tax Invoice title when buyer VAT number is present', () => {
      const html = buildTaxInvoiceA4Html({
        order: sampleOrder,
        settings,
        currency: 'SAR',
        language: 'en',
        qrValue: 'ZATCA_QR',
        customer: { name: 'شركة النور', vatNumber: '310987654300003' },
      });

      expect(html).toContain('فاتورة ضريبية / Tax Invoice');
      expect(html).not.toContain('فاتورة ضريبية مبسطة');
    });

    it('renders Arabic primary without redundant English duplicates when language is ar', () => {
      const html = buildTaxInvoiceA4Html({
        order: sampleOrder,
        settings,
        currency: 'ر.س',
        language: 'ar',
        qrValue: 'ZATCA_QR',
      });

      expect(html).toContain('فاتورة ضريبية مبسطة');
      expect(html).toContain(settings.restaurantNameAr);
      expect(html).toContain('برجر دجاج');
      expect(html).toContain('ضريبة القيمة المضافة');
      expect(html).toContain('2026');
      expect(html).not.toContain('Simplified Tax Invoice');
      expect(html).not.toContain(settings.restaurantNameEn);
      expect(html).not.toContain('Chicken Burger');
      expect(html).not.toContain('Grand Total');
    });
  });

  describe('buildThermalReceiptHtml', () => {
    it('renders Arabic primary + English labels when language is en', () => {
      const html = buildThermalReceiptHtml({
        order: sampleOrder,
        settings,
        currency: 'SAR',
        language: 'en',
        qrValue: 'ZATCA_QR',
      });

      expect(html).toContain('lang="ar" dir="rtl"');
      expect(html).toContain('فاتورة ضريبية مبسطة');
      expect(html).toContain('Simplified Tax Invoice');
      expect(html).toContain(settings.restaurantNameAr);
      expect(html).toContain(settings.restaurantNameEn);
      expect(html).toContain('برجر دجاج');
      expect(html).toContain('Chicken Burger');
      expect(html).toContain('VAT');
      expect(html).toContain('2026');
    });

    it('renders Arabic primary without redundant English duplicates when language is ar', () => {
      const html = buildThermalReceiptHtml({
        order: sampleOrder,
        settings,
        currency: 'ر.س',
        language: 'ar',
        qrValue: 'ZATCA_QR',
      });

      expect(html).toContain('فاتورة ضريبية مبسطة');
      expect(html).toContain(settings.restaurantNameAr);
      expect(html).toContain('برجر دجاج');
      expect(html).toContain('2026');
      expect(html).not.toContain('Simplified Tax Invoice');
      expect(html).not.toContain(settings.restaurantNameEn);
      expect(html).not.toContain('Chicken Burger');
      expect(html).not.toContain('Grand Total');
    });
  });

  describe('ReceiptTemplate', () => {
    const t = (key: string) => key;

    it('renders Arabic primary + English labels when language is en', () => {
      const html = renderToStaticMarkup(
        React.createElement(ReceiptTemplate, {
          order: sampleOrder,
          settings,
          currency: 'SAR',
          language: 'en',
          t,
        })
      );

      expect(html).toContain('dir="rtl"');
      expect(html).toContain('فاتورة ضريبية مبسطة');
      expect(html).toContain('Simplified Tax Invoice');
      expect(html).toContain(settings.restaurantNameAr);
      expect(html).toContain(settings.restaurantNameEn);
      expect(html).toContain('برجر دجاج');
      expect(html).toContain('Chicken Burger');
      expect(html).toContain('VAT');
      expect(html).toContain('2026');
      expect(html).toContain('داخل المطعم / Dine-in');
      expect(html).toContain('نقداً / Cash');
    });

    it('renders Arabic primary without redundant English duplicates when language is ar', () => {
      const html = renderToStaticMarkup(
        React.createElement(ReceiptTemplate, {
          order: sampleOrder,
          settings,
          currency: 'ر.س',
          language: 'ar',
          t,
        })
      );

      expect(html).toContain('dir="rtl"');
      expect(html).toContain('فاتورة ضريبية مبسطة');
      expect(html).toContain(settings.restaurantNameAr);
      expect(html).toContain('برجر دجاج');
      expect(html).toContain('2026');
      expect(html).not.toContain('Simplified Tax Invoice');
      expect(html).not.toContain(settings.restaurantNameEn);
      expect(html).not.toContain('Chicken Burger');
      expect(html).not.toContain('Grand Total');
    });
  });
});
