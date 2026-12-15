// H-6: Bank Reconciliation per-bank KV keys (`bank_reconciliation_<bankId>`) permission & feature lock enforcement.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { kvPolicyKey } from './service';

const OWNER_PW = 'Owner-Pass-2026';
const STAFF_PW = 'Staff-Pass-2026';
const STAFF_FRESH_PW = 'Accountant-2026';

describe('bank reconciliation per-bank KV keys (H-6)', () => {
  let h: Harness;
  let root: Client;
  let tenantId: string;
  let owner: Client;
  let accountant: Client;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    const login = await root.request('POST', '/api/platform/auth/login', {
      email: ADMIN.email,
      password: ADMIN.password,
    });
    expect(login.status).toBe(200);

    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket',
      slug: 'recon-kv',
      name: 'متجر المطابقة',
      planId: 'enterprise',
      status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: OWNER_PW, mustChangePassword: false },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    tenantId = created.body.data.id;

    owner = h.client();
    expect((await owner.request('POST', '/api/auth/login', {
      tenant: 'recon-kv',
      username: 'owner',
      password: OWNER_PW,
    })).status).toBe(200);

    const branches = await owner.request('GET', '/api/admin/branches');
    expect(branches.status).toBe(200);
    const mainBranch = branches.body.data[0].id;

    // Non-superuser role with only reconciliation view/create/update grants
    const role = await owner.request('POST', '/api/admin/roles', {
      slug: 'recon_accountant',
      nameAr: 'محاسب مطابقة',
      nameEn: 'Reconciliation Accountant',
      grants: [
        { resource: 'reconciliation', action: 'view' },
        { resource: 'reconciliation', action: 'create' },
        { resource: 'reconciliation', action: 'update' },
      ],
    });
    expect(role.status, JSON.stringify(role.body)).toBe(201);

    const user = await owner.request('POST', '/api/admin/users', {
      username: 'acc1',
      displayName: 'محاسب المطابقة',
      password: STAFF_PW,
      roles: ['recon_accountant'],
      branchIds: [mainBranch],
    });
    expect(user.status, JSON.stringify(user.body)).toBe(201);

    const tempClient = h.client();
    expect((await tempClient.request('POST', '/api/auth/login', {
      tenant: 'recon-kv',
      username: 'acc1',
      password: STAFF_PW,
    })).status).toBe(200);
    expect((await tempClient.request('POST', '/api/me/password', {
      oldPassword: STAFF_PW,
      newPassword: STAFF_FRESH_PW,
    })).status).toBe(200);

    accountant = h.client();
    expect((await accountant.request('POST', '/api/auth/login', {
      tenant: 'recon-kv',
      username: 'acc1',
      password: STAFF_FRESH_PW,
    })).status).toBe(200);
  }, 120_000);

  afterAll(async () => {
    await h?.close();
  }, 120_000);

  it('maps bank_reconciliation_* keys via kvPolicyKey', () => {
    expect(kvPolicyKey('bank_reconciliation_bank-1')).toBe('bank_reconciliation');
    expect(kvPolicyKey('bank_reconciliation_selected_bank')).toBe('bank_reconciliation');
    expect(kvPolicyKey('bank_reconciliation')).toBe('bank_reconciliation');
    expect(kvPolicyKey('banks_list')).toBe('banks_list');
  });

  it('allows non-superuser accountant with reconciliation grants to write/read per-bank KV keys', async () => {
    const bank1Payload = JSON.stringify([{ id: 'rec-1', bankId: 'bank-1', matched: true }]);
    const selectedPayload = 'bank-1';

    const putBank1 = await accountant.request('PUT', '/api/bridge/kv/bank_reconciliation_bank-1', {
      value: bank1Payload,
    });
    expect(putBank1.status, JSON.stringify(putBank1.body)).toBe(200);

    const putSelected = await accountant.request('PUT', '/api/bridge/kv/bank_reconciliation_selected_bank', {
      value: selectedPayload,
    });
    expect(putSelected.status, JSON.stringify(putSelected.body)).toBe(200);

    const kvRes = await accountant.request('GET', '/api/bridge/kv');
    expect(kvRes.status).toBe(200);
    expect(kvRes.body.data['bank_reconciliation_bank-1']).toBe(bank1Payload);
    expect(kvRes.body.data['bank_reconciliation_selected_bank']).toBe(selectedPayload);

    const changesRes = await accountant.request('GET', '/api/bridge/changes?since=0');
    expect(changesRes.status).toBe(200);
    expect(changesRes.body.kv['bank_reconciliation_bank-1']).toBe(bank1Payload);
    expect(changesRes.body.kv['bank_reconciliation_selected_bank']).toBe(selectedPayload);
  });

  it('rejects per-bank reconciliation KV writes with 403 FEATURE_DISABLED when page:treasury.reconciliation is locked', async () => {
    const lockRes = await root.request('PUT', `/api/platform/tenants/${tenantId}/features`, {
      changes: [{ key: 'page:treasury.reconciliation', enabled: false }],
      acceptCascades: true,
    });
    expect(lockRes.status, JSON.stringify(lockRes.body)).toBe(200);

    const ownerPut = await owner.request('PUT', '/api/bridge/kv/bank_reconciliation_bank-1', {
      value: JSON.stringify([{ id: 'rec-2', bankId: 'bank-1', matched: false }]),
    });
    expect(ownerPut.status).toBe(403);
    expect(ownerPut.body.error.code).toBe('FEATURE_DISABLED');
  });
});
