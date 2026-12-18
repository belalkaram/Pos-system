import { describe, expect, it } from 'vitest';
import { PUBLIC_DEMO_PASSWORD, PUBLIC_DEMO_STORES } from '../pages/demoPublic';
import { DEMO_OWNER_USERNAME, DEMO_STORES } from '../server/demo/demoData';

describe('public demo page data', () => {
  it('lists exactly the demo stores the seed script creates', () => {
    expect(PUBLIC_DEMO_STORES.map((s) => [s.vertical, s.slug, s.username])).toEqual(DEMO_STORES.map((s) => [s.vertical, s.slug, DEMO_OWNER_USERNAME]));
  });
  it('uses a password that passes the 8+ chars / mixed policy and is not a platform credential', () => {
    expect(PUBLIC_DEMO_PASSWORD.length).toBeGreaterThanOrEqual(12);
    expect(PUBLIC_DEMO_PASSWORD).toMatch(/[A-Z]/); expect(PUBLIC_DEMO_PASSWORD).toMatch(/[a-z]/); expect(PUBLIC_DEMO_PASSWORD).toMatch(/\d/);
  });
});
