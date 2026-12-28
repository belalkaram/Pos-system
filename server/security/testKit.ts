// Shared fixtures for the security tests: one restaurant tenant, a second tenant, staff of every role.
import { expect } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { ROLE_TEMPLATES } from '../../core/roles/templates';
import { calculateTotals } from '../../services/totals';

export const OWNER_PW = 'Owner-Pass-2026';
export const STAFF_PW = 'Staff-Pass-2026';
export const SLUG = 'sec-rest';

export interface Kit {
  h: Harness;
  platform: Client;
  owner: Client;
  ownerB: Client;
  tenantId: string;
  tenantB: string;
  main: string;
  second: string;
  login(slug: string, username: string, password: string): Promise<Client>;
  staff(role: string, username: string, branchIds?: string[]): Promise<Client>;
  close(): Promise<void>;
}

/** The one catalogue item of the test store, 1.00: `sale` charges that or more. */
export const BURGER = 'sec-burger';

/** A takeaway cash sale with the totals the POS computes (VAT 15% inclusive). */
export const sale = (id: string, price: number, extra: Record<string, unknown> = {}) => {
  const t = calculateTotals({ itemsGross: price, taxRate: 0.15, pricesIncludeTax: true });
  return { id, items: [{ id: BURGER, name: 'برجر', totalItemPrice: price, quantity: 1 }], subtotal: t.subtotal, discount: 0, serviceCharge: 0, tax: t.tax, total: t.total, paymentMethod: 'cash', type: 'takeaway', status: 'pending', ...extra };
};

export const upsert = (records: Record<string, unknown>[]) => ({ upsert: records.map((data, i) => ({ id: String(data.id), seq: i + 1, data })) });

export async function startKit(): Promise<Kit> {
  const h = await startHarness();
  const platform = h.client();
  expect((await platform.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);
  const ids: Record<string, string> = {};
  for (const slug of [SLUG, 'sec-other']) {
    const r = await platform.request('POST', '/api/platform/tenants', {
      vertical: 'restaurant', slug, name: `مطعم ${slug}`, planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: OWNER_PW, mustChangePassword: false },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids[slug] = r.body.data.id;
  }
  const login = async (slug: string, username: string, password: string) => {
    const c = h.client();
    const r = await c.request('POST', '/api/auth/login', { tenant: slug, username, password });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return c;
  };
  const owner = await login(SLUG, 'owner', OWNER_PW);
  const ownerB = await login('sec-other', 'owner', OWNER_PW);
  const item = await owner.request('POST', '/api/bridge/sync', { collections: { menuItems: upsert([{ id: BURGER, nameAr: 'برجر', basePrice: 1 }]) } });
  expect(item.body.rejected).toEqual([]);
  const main = (await owner.request('GET', '/api/admin/branches')).body.data[0].id as string;
  const br = await owner.request('POST', '/api/admin/branches', { code: 'B2', name: 'الفرع الثاني' });
  expect(br.status, JSON.stringify(br.body)).toBe(201);
  const second = br.body.data.id as string;

  const ensureRole = async (slug: string) => {
    const roles = (await owner.request('GET', '/api/admin/roles')).body.data as { slug: string }[];
    if (roles.some((r) => r.slug === slug)) return;
    const t = ROLE_TEMPLATES[slug];
    const r = await owner.request('POST', '/api/admin/roles', { slug, nameAr: t.nameAr, nameEn: t.nameEn, grants: t.grants, fieldRules: t.fieldRules ?? [] });
    expect(r.status, `${slug}: ${JSON.stringify(r.body)}`).toBe(201);
  };
  const staff = async (role: string, username: string, branchIds: string[] = [main]) => {
    await ensureRole(role);
    const r = await owner.request('POST', '/api/admin/users', { username, displayName: username, password: STAFF_PW, roles: [role], branchIds, mustChangePassword: false });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return login(SLUG, username, STAFF_PW);
  };
  return { h, platform, owner, ownerB, tenantId: ids[SLUG], tenantB: ids['sec-other'], main, second, login, staff, close: () => h.close() };
}
