// Public demo stores shown on #/login/demo in the production build. These accounts are public ON PURPOSE:
// they hold sample data only (created with `ensure-tenant` + scripts/seed-demo-data.ts). Never put real
// credentials, a platform admin or any non-demo store here.
export const PUBLIC_DEMO_PASSWORD = 'Demo@Store2026!';

export const PUBLIC_DEMO_STORES = [
  { vertical: 'restaurant', slug: 'demo-restaurant', name: 'مطعم تجريبي', moduleLabelAr: 'المطعم', moduleLabelEn: 'Restaurant', username: 'owner' },
  { vertical: 'cafe', slug: 'demo-cafe', name: 'كافيه تجريبي', moduleLabelAr: 'الكافيه', moduleLabelEn: 'Cafe', username: 'owner' },
  { vertical: 'supermarket', slug: 'demo-market', name: 'سوبر ماركت تجريبي', moduleLabelAr: 'السوبر ماركت', moduleLabelEn: 'Supermarket', username: 'owner' },
] as const;
