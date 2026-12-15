import React, { useEffect, useRef } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { usePermissions } from '../../security/usePermissions';
import { CustomerPricingSection } from './Pricing';
import { CustomerDiscountsSection } from './Discounts';

export interface PricingAndDiscountsProps {
  focusSection?: 'pricing' | 'discounts';
}

const PricingAndDiscounts: React.FC<PricingAndDiscountsProps> = ({ focusSection = 'pricing' }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const perms = usePermissions();

  const canViewPricing = perms.canAccessPath('/customers/pricing');
  const canViewDiscounts = perms.canAccessPath('/customers/discounts');

  const pricingRef = useRef<HTMLElement>(null);
  const discountsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (focusSection === 'discounts' && canViewDiscounts) {
      discountsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [focusSection, canViewDiscounts]);

  return (
    <div className="space-y-8 pb-6 font-cairo">
      {canViewPricing && canViewDiscounts && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-3 rounded-2xl border border-cardAccent">
          <p className="text-xs font-black text-secondary">
            {ar ? 'أقسام هذه الصفحة:' : 'Page Sections:'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => pricingRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all ${
                focusSection === 'pricing'
                  ? 'bg-primary text-background'
                  : 'bg-background text-secondary hover:text-textPrimary border border-cardAccent'
              }`}
            >
              {ar ? 'أسعار خاصة للعملاء' : 'Custom Pricing'}
            </button>
            <button
              type="button"
              onClick={() => discountsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all ${
                focusSection === 'discounts'
                  ? 'bg-primary text-background'
                  : 'bg-background text-secondary hover:text-textPrimary border border-cardAccent'
              }`}
            >
              {ar ? 'خصومات العملاء' : 'Customer Discounts'}
            </button>
          </div>
        </div>
      )}

      {canViewPricing && (
        <section ref={pricingRef} id="customer-pricing-section">
          <CustomerPricingSection />
        </section>
      )}

      {canViewPricing && canViewDiscounts && <hr className="border-cardAccent" />}

      {canViewDiscounts && (
        <section ref={discountsRef} id="customer-discounts-section">
          <CustomerDiscountsSection />
        </section>
      )}
    </div>
  );
};

export default PricingAndDiscounts;
