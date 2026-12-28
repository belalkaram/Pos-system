// Schema for the three database tiers. NEVER edit an applied migration — add a new one (checksums enforce it).
// Money columns are BIGINT minor units (halalas); quantities NUMERIC(14,3).
import type { Migration } from '../migrate';
import { grantSystemRolesSql, rolloutModuleMigrationSql } from './rollout';

export const DIRECTORY_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_init',
    sql: `
CREATE TABLE platform_admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  session_version INT NOT NULL DEFAULT 1,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX platform_admins_email_uq ON platform_admins (lower(email));

CREATE TABLE hubs (
  vertical TEXT PRIMARY KEY CHECK (vertical IN ('supermarket','restaurant','cafe')),
  db_name TEXT NOT NULL UNIQUE,
  server_key TEXT NOT NULL DEFAULT 'main',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','detached')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- login routing only: slug -> vertical. Tenant details live in the vertical hub.
CREATE TABLE tenant_directory (
  slug TEXT PRIMARY KEY,
  tenant_id UUID NOT NULL UNIQUE,
  vertical TEXT NOT NULL REFERENCES hubs(vertical),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE platform_audit (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  admin_id UUID,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip TEXT
);
CREATE INDEX platform_audit_at_idx ON platform_audit (at DESC);
`,
  },
  {
    // shared rate-limit counters: every API instance sees the same counts (fixed window per key)
    id: '0002_rate_limits',
    sql: `
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX rate_limits_reset_idx ON rate_limits (reset_at);
`,
  },
  {
    // two-step sign-in for platform admins (TOTP). Secrets are sealed (AES-GCM), recovery codes are SHA-256 hashes.
    id: '0003_platform_2fa',
    sql: `
ALTER TABLE platform_admins
  ADD COLUMN totp_secret TEXT,
  ADD COLUMN totp_pending TEXT,
  ADD COLUMN totp_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN totp_last_step BIGINT,
  ADD COLUMN recovery_codes JSONB NOT NULL DEFAULT '[]'::jsonb;
`,
  },
  {
    // M1/M2: OAuth 2.1 clients, auth requests, grants (tenant & platform), one-time codes, and rotating refresh tokens.
    id: '0004_mcp_oauth',
    sql: `
CREATE TABLE mcp_clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('dcr','cimd','manual')),
  client_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  redirect_uris JSONB NOT NULL DEFAULT '[]'::jsonb,
  secret_hash TEXT,
  auth_method TEXT NOT NULL DEFAULT 'none' CHECK (auth_method IN ('none','client_secret_post','client_secret_basic')),
  realm TEXT CHECK (realm IS NULL OR realm IN ('tenant','platform')),
  tenant_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX mcp_clients_tenant_idx ON mcp_clients (tenant_id) WHERE tenant_id IS NOT NULL;
CREATE INDEX mcp_clients_dcr_unused_idx ON mcp_clients (created_at) WHERE kind = 'dcr';

CREATE TABLE mcp_auth_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL DEFAULT '',
  redirect_uri TEXT NOT NULL,
  state TEXT,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  realm TEXT NOT NULL CHECK (realm IN ('tenant','platform')),
  code_challenge TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX mcp_auth_requests_expires_idx ON mcp_auth_requests (expires_at);

CREATE TABLE mcp_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  realm TEXT NOT NULL CHECK (realm IN ('tenant','platform')),
  tenant_id UUID,
  vertical TEXT CHECK (vertical IS NULL OR vertical IN ('supermarket','restaurant','cafe')),
  user_id UUID,
  admin_id UUID REFERENCES platform_admins(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  scope TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT,
  revoke_reason TEXT,
  CHECK (
    (realm = 'tenant' AND tenant_id IS NOT NULL AND vertical IS NOT NULL AND user_id IS NOT NULL AND admin_id IS NULL) OR
    (realm = 'platform' AND tenant_id IS NULL AND vertical IS NULL AND user_id IS NULL AND admin_id IS NOT NULL)
  )
);
CREATE INDEX mcp_grants_tenant_active_idx ON mcp_grants (tenant_id) WHERE revoked_at IS NULL;
CREATE INDEX mcp_grants_admin_active_idx ON mcp_grants (admin_id) WHERE revoked_at IS NULL;

CREATE TABLE mcp_codes (
  code_hash TEXT PRIMARY KEY,
  grant_id UUID NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  resource TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX mcp_codes_grant_idx ON mcp_codes (grant_id);

CREATE TABLE mcp_refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id UUID NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  rotated_at TIMESTAMPTZ,
  replaced_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX mcp_refresh_tokens_grant_idx ON mcp_refresh_tokens (grant_id);
`,
  },
  {
    // M9: Pre-aggregated daily store totals and per-store health stats for the Super Admin MCP server (no raw records or names).
    id: '0005_platform_metrics',
    sql: `
CREATE TABLE platform_daily_metrics (
  tenant_id UUID NOT NULL,
  vertical TEXT NOT NULL CHECK (vertical IN ('supermarket','restaurant','cafe')),
  day DATE NOT NULL,
  currency TEXT NOT NULL,
  orders INT NOT NULL DEFAULT 0,
  net_sales BIGINT NOT NULL DEFAULT 0,
  refunds BIGINT NOT NULL DEFAULT 0,
  discounts BIGINT NOT NULL DEFAULT 0,
  vat BIGINT NOT NULL DEFAULT 0,
  cash BIGINT NOT NULL DEFAULT 0,
  card BIGINT NOT NULL DEFAULT 0,
  credit BIGINT NOT NULL DEFAULT 0,
  purchases BIGINT NOT NULL DEFAULT 0,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, day)
);
CREATE INDEX platform_daily_metrics_day_idx ON platform_daily_metrics (day DESC);
CREATE INDEX platform_daily_metrics_vertical_day_idx ON platform_daily_metrics (vertical, day DESC);

CREATE TABLE platform_store_stats (
  tenant_id UUID PRIMARY KEY,
  users INT NOT NULL DEFAULT 0,
  branches INT NOT NULL DEFAULT 0,
  items INT NOT NULL DEFAULT 0,
  customers INT NOT NULL DEFAULT 0,
  last_order_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ,
  database_bytes BIGINT NOT NULL DEFAULT 0,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  last_full_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    // A grant lives only as long as the session version it was approved under (password change, 2FA reset, disable).
    // NULL = approved before this column existed: treated as ended, the owner connects again.
    id: '0006_mcp_grant_session',
    sql: `
ALTER TABLE mcp_grants ADD COLUMN session_version INT;
`,
  },
  {
    // Concurrent refreshes of one token produce sibling tokens; using one retires the others.
    id: '0007_mcp_refresh_siblings',
    sql: `
ALTER TABLE mcp_refresh_tokens ADD COLUMN parent_hash TEXT;
CREATE INDEX mcp_refresh_tokens_parent_idx ON mcp_refresh_tokens (parent_hash) WHERE parent_hash IS NOT NULL;
CREATE INDEX mcp_refresh_tokens_expires_idx ON mcp_refresh_tokens (expires_at);
CREATE INDEX mcp_codes_expires_idx ON mcp_codes (expires_at);
`,
  },
];

export const HUB_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_init',
    sql: `
CREATE TABLE hub_info (
  id INT PRIMARY KEY CHECK (id = 1),
  vertical TEXT NOT NULL CHECK (vertical IN ('supermarket','restaurant','cafe')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  modules JSONB,                 -- NULL = all modules
  limits JSONB NOT NULL,         -- {"maxUsers":5,...}; null value = unlimited
  price_monthly BIGINT NOT NULL DEFAULT 0 CHECK (price_monthly >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenants (
  id UUID PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('provisioning','trial','active','past_due','suspended','cancelled','failed')),
  plan_id TEXT NOT NULL REFERENCES plans(id),
  trial_ends_at TIMESTAMPTZ,
  owner_name TEXT,
  owner_email TEXT,
  phone TEXT,
  suspended_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE tenant_databases (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id),
  server_key TEXT NOT NULL DEFAULT 'main',
  db_name TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('provisioning','ready','failed','archived')),
  schema_version TEXT,
  last_error TEXT,
  -- owner account (username + scrypt hash, never plaintext) kept only until provisioning succeeds, so a failed run can be retried
  pending_owner JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- super-admin decisions per tenant (enable beyond plan / disable)
CREATE TABLE tenant_modules (
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  module_id TEXT NOT NULL,
  enabled BOOLEAN NOT NULL,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module_id)
);

CREATE TABLE hub_audit (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor TEXT,
  action TEXT NOT NULL,
  tenant_id UUID,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX hub_audit_tenant_idx ON hub_audit (tenant_id, at DESC);
`,
  },
  {
    id: '0002_tenant_features',
    sql: `
CREATE TABLE tenant_features (
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  feature_key TEXT NOT NULL,
  enabled     BOOLEAN NOT NULL,
  reason      TEXT,
  updated_by  UUID,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, feature_key)
);
`,
  },
  {
    id: '0003_tenant_modules_reason',
    sql: `ALTER TABLE tenant_modules ADD COLUMN reason TEXT;`,
  },
  {
    // G1 rollout: stores that already exist get the new section switched off until the platform admin enables it
    id: '0004_cafe_modules_rollout',
    sql: [rolloutModuleMigrationSql('order-display'), rolloutModuleMigrationSql('modifiers')].join('\n'),
  },
  {
    // V3: existing stores do not get delivery / reservations silently; new stores follow their plan.
    id: '0005_rollout_delivery_reservations',
    sql: `${rolloutModuleMigrationSql('delivery')}\n${rolloutModuleMigrationSql('reservations')}`,
  },
  {
    // M1: add ai-connect to existing pro plan rows and hold it back for existing stores until Super Admin enables it.
    id: '0007_mcp_rollout',
    sql: [
      `UPDATE plans
       SET modules = modules || '["ai-connect"]'::jsonb,
           updated_at = now()
       WHERE id = 'pro'
         AND modules IS NOT NULL
         AND jsonb_typeof(modules) = 'array'
         AND NOT (modules @> '["ai-connect"]'::jsonb);`,
      rolloutModuleMigrationSql('ai-connect'),
    ].join('\n'),
  },
];

export const TENANT_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_identity',
    sql: `
-- who am I: checked on every connection so a misrouted connection can never serve another tenant
CREATE TABLE tenant_info (
  id INT PRIMARY KEY CHECK (id = 1),
  tenant_id UUID NOT NULL,
  vertical TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  is_owner BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  session_version INT NOT NULL DEFAULT 1,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_uq ON users (lower(username));

CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  is_system BOOLEAN NOT NULL DEFAULT false,
  superuser BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE role_grants (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  resource TEXT NOT NULL,
  action TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('own','branch','all')),
  PRIMARY KEY (role_id, resource, action)
);

CREATE TABLE role_field_rules (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  resource TEXT NOT NULL,
  field TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('hidden','read','write')),
  PRIMARY KEY (role_id, resource, field)
);

CREATE TABLE user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE user_branches (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, branch_id)
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id UUID,
  action TEXT NOT NULL,
  resource TEXT,
  record_id TEXT,
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip TEXT
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
CREATE INDEX audit_log_record_idx ON audit_log (resource, record_id);
`,
  },
  {
    id: '0002_master_data',
    sql: `
CREATE TABLE customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  vat_number TEXT,
  cr_number TEXT,
  credit_limit BIGINT NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  type TEXT NOT NULL DEFAULT 'individual',
  notes TEXT,
  balance BIGINT NOT NULL DEFAULT 0,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX customers_name_idx ON customers (lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar TEXT NOT NULL,
  name_en TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar TEXT NOT NULL,
  name_en TEXT,
  barcode TEXT,
  category_id UUID REFERENCES categories(id),
  price BIGINT NOT NULL CHECK (price >= 0),
  cost_price BIGINT NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 15,
  is_weighted BOOLEAN NOT NULL DEFAULT false,
  min_stock NUMERIC(14,3) NOT NULL DEFAULT 0,
  stock NUMERIC(14,3) NOT NULL DEFAULT 0,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX items_barcode_uq ON items (barcode) WHERE barcode IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX items_name_idx ON items (lower(name_ar)) WHERE deleted_at IS NULL;
`,
  },
  {
    // ADR-0008: transitional store for the legacy screens (DataContext collections + localStorage modules)
    id: '0003_bridge',
    sql: `
CREATE SEQUENCE bridge_rev;

CREATE TABLE bridge_records (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  seq DOUBLE PRECISION NOT NULL DEFAULT 0,
  data JSONB NOT NULL,
  rev BIGINT NOT NULL DEFAULT nextval('bridge_rev'),
  client_id TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX bridge_records_rev_idx ON bridge_records (rev);
CREATE INDEX bridge_records_updated_idx ON bridge_records (updated_at);

CREATE TABLE bridge_tombstones (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  rev BIGINT NOT NULL DEFAULT nextval('bridge_rev'),
  client_id TEXT,
  deleted_by UUID,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX bridge_tombstones_rev_idx ON bridge_tombstones (rev);

CREATE TABLE bridge_values (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  rev BIGINT NOT NULL DEFAULT nextval('bridge_rev'),
  client_id TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE bridge_kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  rev BIGINT NOT NULL DEFAULT nextval('bridge_rev'),
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    // The legacy screens' customers live in the typed table: one source of truth for the bridge and /api/data.
    // bridge_id keeps the legacy id (orders reference it); bridge_data keeps legacy-only fields (address ...).
    // Every insert/update gets a new bridge_rev so other devices receive it; bridge_client marks the writer.
    id: '0004_customers_typed',
    sql: `
ALTER TABLE customers
  ADD COLUMN address TEXT,
  ADD COLUMN bridge_id TEXT,
  ADD COLUMN bridge_seq DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN bridge_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN bridge_rev BIGINT,
  ADD COLUMN bridge_client TEXT;
CREATE UNIQUE INDEX customers_bridge_id_uq ON customers (bridge_id) WHERE bridge_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX customers_bridge_rev_idx ON customers (bridge_rev);

CREATE FUNCTION bridge_touch() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  NEW.bridge_rev := nextval('bridge_rev');
  NEW.bridge_client := nullif(current_setting('app.bridge_client', true), '');
  RETURN NEW;
END
$fn$;
CREATE TRIGGER customers_bridge_touch BEFORE INSERT OR UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION bridge_touch();

INSERT INTO customers (name, phone, email, address, notes, balance, bridge_id, bridge_seq, bridge_data, created_by, created_at, updated_at)
SELECT
  coalesce(nullif(btrim(data->>'name'), ''), '—'),
  nullif(btrim(data->>'phone'), ''),
  nullif(btrim(data->>'email'), ''),
  nullif(btrim(data->>'address'), ''),
  nullif(data->>'notes', ''),
  CASE WHEN (data->>'balance') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN round((data->>'balance')::numeric * 100)::bigint ELSE 0 END,
  id, seq, data - 'id' - 'name' - 'phone' - 'email' - 'address' - 'notes' - 'balance', updated_by, updated_at, updated_at
FROM bridge_records WHERE collection = 'customers';
DELETE FROM bridge_records WHERE collection = 'customers';
DELETE FROM bridge_tombstones WHERE collection = 'customers';
`,
  },
  {
    // categories, suppliers and items move out of bridge_records the same way customers did (0004)
    id: '0005_catalog_suppliers_typed',
    sql: `
ALTER TABLE categories
  ADD COLUMN bridge_id TEXT,
  ADD COLUMN bridge_seq DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN bridge_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN bridge_rev BIGINT,
  ADD COLUMN bridge_client TEXT;
CREATE UNIQUE INDEX categories_bridge_id_uq ON categories (bridge_id) WHERE bridge_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX categories_bridge_rev_idx ON categories (bridge_rev);
CREATE TRIGGER categories_bridge_touch BEFORE INSERT OR UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION bridge_touch();

INSERT INTO categories (name_ar, name_en, bridge_id, bridge_seq, bridge_data, created_by, created_at, updated_at)
SELECT coalesce(nullif(btrim(data->>'nameAr'), ''), nullif(btrim(data->>'name'), ''), '—'),
       nullif(btrim(data->>'nameEn'), ''),
       id, seq, data - 'id' - 'nameAr' - 'nameEn', updated_by, updated_at, updated_at
FROM bridge_records WHERE collection = 'categories';

CREATE TABLE suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  company_name TEXT,
  vat_number TEXT,
  cr_number TEXT,
  notes TEXT,
  balance BIGINT NOT NULL DEFAULT 0,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  bridge_id TEXT,
  bridge_seq DOUBLE PRECISION NOT NULL DEFAULT 0,
  bridge_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  bridge_rev BIGINT,
  bridge_client TEXT
);
CREATE INDEX suppliers_name_idx ON suppliers (lower(name)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX suppliers_bridge_id_uq ON suppliers (bridge_id) WHERE bridge_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX suppliers_bridge_rev_idx ON suppliers (bridge_rev);
CREATE TRIGGER suppliers_bridge_touch BEFORE INSERT OR UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION bridge_touch();

INSERT INTO suppliers (name, phone, address, company_name, notes, balance, bridge_id, bridge_seq, bridge_data, created_by, created_at, updated_at)
SELECT
  coalesce(nullif(btrim(data->>'name'), ''), '—'),
  nullif(btrim(data->>'phone'), ''),
  nullif(btrim(data->>'address'), ''),
  nullif(btrim(data->>'companyName'), ''),
  nullif(data->>'notes', ''),
  CASE WHEN (data->>'balance') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN round((data->>'balance')::numeric * 100)::bigint ELSE 0 END,
  id, seq, data - 'id' - 'name' - 'phone' - 'address' - 'companyName' - 'notes' - 'balance', updated_by, updated_at, updated_at
FROM bridge_records WHERE collection = 'suppliers';

ALTER TABLE items ALTER COLUMN price SET DEFAULT 0;
ALTER TABLE items
  ADD COLUMN plu TEXT,
  ADD COLUMN bridge_id TEXT,
  ADD COLUMN bridge_seq DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN bridge_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN bridge_rev BIGINT,
  ADD COLUMN bridge_client TEXT;
CREATE INDEX items_plu_idx ON items (plu) WHERE plu IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX items_bridge_id_uq ON items (bridge_id) WHERE bridge_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX items_bridge_rev_idx ON items (bridge_rev);
CREATE TRIGGER items_bridge_touch BEFORE INSERT OR UPDATE ON items FOR EACH ROW EXECUTE FUNCTION bridge_touch();

-- a barcode used twice (allowed by the old screens) stays on the first item; the others keep it legacy-only
WITH src AS (
  SELECT r.id, r.seq, r.data, r.updated_by, r.updated_at,
         nullif(btrim(r.data->>'barcode'), '') AS bc,
         row_number() OVER (PARTITION BY nullif(btrim(r.data->>'barcode'), '') ORDER BY r.seq, r.id) AS bc_rank,
         (SELECT c.id FROM categories c WHERE c.bridge_id = r.data->>'categoryId' AND c.deleted_at IS NULL LIMIT 1) AS cat
  FROM bridge_records r WHERE r.collection = 'menuItems'
), src2 AS (
  SELECT s.*, (s.bc IS NOT NULL AND s.bc_rank = 1
               AND NOT EXISTS (SELECT 1 FROM items i WHERE i.barcode = s.bc AND i.deleted_at IS NULL)) AS bc_ok
  FROM src s
)
INSERT INTO items (name_ar, name_en, price, cost_price, barcode, plu, is_weighted, category_id,
                   bridge_id, bridge_seq, bridge_data, created_by, created_at, updated_at)
SELECT
  coalesce(nullif(btrim(data->>'nameAr'), ''), '—'),
  nullif(btrim(data->>'nameEn'), ''),
  CASE WHEN (data->>'basePrice') ~ '^[0-9]+(\\.[0-9]+)?$' THEN round((data->>'basePrice')::numeric * 100)::bigint ELSE 0 END,
  CASE WHEN (data->>'cost') ~ '^[0-9]+(\\.[0-9]+)?$' THEN round((data->>'cost')::numeric * 100)::bigint ELSE 0 END,
  CASE WHEN bc_ok THEN bc END,
  nullif(btrim(data->>'plu'), ''),
  coalesce(data->'isWeighted' = 'true'::jsonb, false),
  cat,
  id, seq,
  data - 'id' - 'nameAr' - 'nameEn' - 'basePrice' - 'cost' - 'plu' - 'isWeighted'
       - (CASE WHEN bc_ok THEN 'barcode' ELSE '' END)
       - (CASE WHEN cat IS NOT NULL THEN 'categoryId' ELSE '' END),
  updated_by, updated_at, updated_at
FROM src2;

DELETE FROM bridge_records WHERE collection IN ('categories', 'suppliers', 'menuItems');
DELETE FROM bridge_tombstones WHERE collection IN ('categories', 'suppliers', 'menuItems');
`,
  },
  {
    // R7: promotions (all verticals) and expiry batches (supermarkets). Dates are local calendar days (YYYY-MM-DD).
    id: '0006_promotions_batches',
    sql: `
CREATE TABLE promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('percent', 'amount', 'buy_get')),
  value NUMERIC(12,2) CHECK (value IS NULL OR value >= 0),
  buy_qty INT CHECK (buy_qty IS NULL OR buy_qty >= 1),
  get_qty INT CHECK (get_qty IS NULL OR get_qty >= 1),
  item_id UUID REFERENCES items(id),
  category_id UUID REFERENCES categories(id),
  starts_on TEXT CHECK (starts_on IS NULL OR starts_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  ends_on TEXT CHECK (ends_on IS NULL OR ends_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  is_active BOOLEAN NOT NULL DEFAULT true,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id),
  batch_no TEXT,
  expires_on TEXT NOT NULL CHECK (expires_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  received_on TEXT CHECK (received_on IS NULL OR received_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  quantity NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  notes TEXT,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX batches_expiry_idx ON batches (expires_on) WHERE deleted_at IS NULL;
`,
  },
  {
    // F1: split shared financial_statements grant into three independent page resources without losing any role permissions.
    id: '0007_split_financial_statements',
    sql: `
INSERT INTO role_grants (role_id, resource, action, scope)
SELECT rg.role_id, r.resource, rg.action, rg.scope
FROM role_grants rg
CROSS JOIN (VALUES ('trial_balance'), ('balance_sheet'), ('income_statement')) AS r(resource)
WHERE rg.resource = 'financial_statements'
ON CONFLICT (role_id, resource, action) DO NOTHING;

DELETE FROM role_grants WHERE resource = 'financial_statements';
`,
  },
  {
    // J1: assign a short persistent numeric code (01, 02, ...) per browser device for collision-free document numbering.
    id: '0008_pos_devices',
    sql: `
CREATE TABLE pos_devices (
  seq SERIAL PRIMARY KEY,
  device_id TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  label TEXT,
  registered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    // J2: store journal entries in a dedicated table rather than a single 2MB bridge_kv row, keeping bridge_kv read-only.
    id: '0009_journal_entries_table',
    sql: `
CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  entry_number TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  source_type TEXT,
  source_id TEXT,
  party_type TEXT,
  party_id TEXT,
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  reversal_of TEXT,
  is_closing BOOLEAN NOT NULL DEFAULT false,
  needs_review BOOLEAN NOT NULL DEFAULT false,
  review_reason TEXT,
  created_at TEXT NOT NULL,
  rev BIGINT NOT NULL DEFAULT nextval('bridge_rev'),
  client_id TEXT,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX journal_entries_date_idx ON journal_entries (entry_date);
CREATE INDEX journal_entries_source_idx ON journal_entries (source_type, source_id);
CREATE INDEX journal_entries_rev_idx ON journal_entries (rev);

DO $$
DECLARE
  raw_val TEXT;
  arr JSONB;
  src_count INT := 0;
  dst_count INT := 0;
  src_debit BIGINT := 0;
  dst_debit BIGINT := 0;
  src_credit BIGINT := 0;
  dst_credit BIGINT := 0;
BEGIN
  SELECT value INTO raw_val FROM bridge_kv WHERE key = 'journal_entries';
  IF raw_val IS NOT NULL AND btrim(raw_val) <> '' THEN
    arr := raw_val::jsonb;
    IF jsonb_typeof(arr) = 'array' AND jsonb_array_length(arr) > 0 THEN
      SELECT count(*),
        COALESCE(SUM(ROUND(COALESCE((l->>'debit')::numeric, 0) * 100)::bigint), 0),
        COALESCE(SUM(ROUND(COALESCE((l->>'credit')::numeric, 0) * 100)::bigint), 0)
      INTO src_count, src_debit, src_credit
      FROM (
        SELECT elem, jsonb_array_elements(COALESCE(elem->'lines', '[]'::jsonb)) AS l
        FROM jsonb_array_elements(arr) AS elem
        WHERE COALESCE(elem->>'id', '') <> ''
      ) s;

      SELECT count(*) INTO src_count
      FROM jsonb_array_elements(arr) AS elem
      WHERE COALESCE(elem->>'id', '') <> '';

      INSERT INTO journal_entries (
        id, entry_number, entry_date, description, status,
        source_type, source_id, party_type, party_id, lines,
        reversal_of, is_closing, needs_review, review_reason, created_at
      )
      SELECT
        elem->>'id',
        COALESCE(NULLIF(elem->>'entryNumber', ''), elem->>'id'),
        COALESCE(NULLIF(elem->>'date', ''), LEFT(COALESCE(elem->>'createdAt', now()::text), 10)),
        COALESCE(elem->>'description', ''),
        COALESCE(NULLIF(elem->>'status', ''), 'posted'),
        elem->>'sourceType',
        elem->>'sourceId',
        elem->>'partyType',
        elem->>'partyId',
        COALESCE(elem->'lines', '[]'::jsonb),
        elem->>'reversalOf',
        COALESCE((elem->>'isClosing')::boolean, false),
        COALESCE((elem->>'needsReview')::boolean, false),
        elem->>'reviewReason',
        COALESCE(NULLIF(elem->>'createdAt', ''), now()::text)
      FROM jsonb_array_elements(arr) AS elem
      WHERE COALESCE(elem->>'id', '') <> ''
      ON CONFLICT (id) DO NOTHING;

      SELECT count(*) INTO dst_count FROM journal_entries;
      SELECT
        COALESCE(SUM(ROUND(COALESCE((l->>'debit')::numeric, 0) * 100)::bigint), 0),
        COALESCE(SUM(ROUND(COALESCE((l->>'credit')::numeric, 0) * 100)::bigint), 0)
      INTO dst_debit, dst_credit
      FROM journal_entries je,
      LATERAL jsonb_array_elements(je.lines) AS l;

      IF dst_count <> src_count OR dst_debit <> src_debit OR dst_credit <> src_credit THEN
        RAISE EXCEPTION 'journal_entries migration mismatch: src=(%,%,%) dst=(%,%,%)',
          src_count, src_debit, src_credit, dst_count, dst_debit, dst_credit;
      END IF;
    END IF;
  END IF;
END $$;
`,
  },
  {
    // R6: refused invoices kept for a manager, VAT / service rate history, and indexes for the integrity checks.
    id: '0010_bridge_integrity',
    sql: `
CREATE TABLE sales_review (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL UNIQUE,
  invoice_number TEXT NOT NULL,
  total BIGINT NOT NULL DEFAULT 0,
  code TEXT NOT NULL,
  reason TEXT NOT NULL,
  order_data JSONB NOT NULL,
  related JSONB NOT NULL DEFAULT '{}'::jsonb,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  client_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'accepted')),
  note TEXT,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sales_review_open_idx ON sales_review (created_at DESC) WHERE status = 'open';

CREATE TABLE sales_rate_history (
  seq SERIAL PRIMARY KEY,
  tax_rate DOUBLE PRECISION NOT NULL,
  service_rate DOUBLE PRECISION NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX bridge_records_invoice_idx ON bridge_records ((data->>'invoiceNumber')) WHERE collection = 'orders';
CREATE INDEX bridge_records_shift_idx ON bridge_records ((data->>'shiftId')) WHERE collection = 'orders';
`,
  },
  {
    // V1: what each invoice took from the expiry batches (batch_id NULL = the part no batch covered), so that a
    // re-sent invoice never takes twice and a cancel / return refills the same batches (server/pos/batchConsumption.ts).
    id: '0013_batch_consumptions',
    sql: `
CREATE TABLE batch_consumptions (
  id BIGSERIAL PRIMARY KEY,
  order_id TEXT NOT NULL,
  item_id UUID NOT NULL REFERENCES items(id),
  batch_id UUID REFERENCES batches(id),
  quantity NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX batch_consumptions_order_idx ON batch_consumptions (order_id);
CREATE INDEX batches_item_idx ON batches (item_id, expires_on) WHERE deleted_at IS NULL;
`,
  },
  {
    // G1: the display-only role for food stores that already exist (new ones are seeded from the role templates)
    id: '0015_order_display_role',
    sql: [
      `INSERT INTO roles (slug, name_ar, name_en, is_system, superuser)
       SELECT 'order_display', 'شاشة عرض', 'Order Display Screen', true, false
       WHERE EXISTS (SELECT 1 FROM tenant_info WHERE vertical IN ('restaurant', 'cafe'))
       ON CONFLICT (slug) DO NOTHING;`,
      grantSystemRolesSql('order_display', ['view'], ['order_display', 'branch_manager']),
    ].join('\n'),
  },
  {
    // G2: modifier groups. Item and stock references are the text ids the POS knows (inventory is still in
    // bridge_records, and a menu item may be linked before its row arrives by sync).
    id: '0016_modifiers',
    sql: `
CREATE TABLE modifier_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  min_select INT NOT NULL DEFAULT 0 CHECK (min_select >= 0),
  max_select INT NOT NULL DEFAULT 1 CHECK (max_select >= 1),
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  CHECK (min_select <= max_select)
);
CREATE TABLE modifier_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  price BIGINT NOT NULL DEFAULT 0 CHECK (price >= 0),
  inventory_item_id TEXT,
  inventory_qty NUMERIC(14,3) CHECK (inventory_qty IS NULL OR inventory_qty >= 0),
  inventory_unit TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX modifier_options_group_idx ON modifier_options (group_id);
CREATE TABLE item_modifier_groups (
  item_id TEXT NOT NULL,
  group_id UUID NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, group_id)
);
${grantSystemRolesSql('modifiers', ['view', 'create', 'update', 'delete'], ['branch_manager'])}
`,
  },
  {
    id: '0018_reservations',
    sql: `
CREATE TABLE reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  guests INT NOT NULL DEFAULT 2 CHECK (guests > 0),
  table_ref TEXT,              -- id of a record in the bridge 'tables' collection
  starts_at TIMESTAMPTZ NOT NULL,
  duration_minutes INT NOT NULL DEFAULT 90 CHECK (duration_minutes > 0),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','seated','cancelled','no_show')),
  note TEXT NOT NULL DEFAULT '',
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX reservations_time_idx ON reservations (starts_at);
CREATE INDEX reservations_table_idx ON reservations (table_ref, starts_at) WHERE status IN ('booked','seated');
${grantSystemRolesSql('reservations', ['view', 'create', 'update'], ['branch_manager', 'cashier', 'waiter'])}
${grantSystemRolesSql('reservations', ['delete', 'export', 'print'], ['branch_manager'])}
`,
  },
  {
    id: '0019_delivery',
    sql: `
CREATE TABLE drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE TABLE delivery_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  fee BIGINT NOT NULL DEFAULT 0 CHECK (fee >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  custom JSONB NOT NULL DEFAULT '{}'::jsonb,
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE TABLE deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_ref TEXT NOT NULL UNIQUE,      -- id of the invoice in the bridge 'orders' collection
  order_number TEXT NOT NULL DEFAULT '',
  customer_ref TEXT,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  zone_id UUID REFERENCES delivery_zones(id),
  fee BIGINT NOT NULL DEFAULT 0 CHECK (fee >= 0),
  driver_id UUID REFERENCES drivers(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','assigned','out','delivered','returned')),
  cash_due BIGINT NOT NULL DEFAULT 0 CHECK (cash_due >= 0),
  assigned_at TIMESTAMPTZ,
  out_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  returned_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  settled_by UUID REFERENCES users(id),
  branch_id UUID REFERENCES branches(id),
  created_by UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX deliveries_created_idx ON deliveries (created_at DESC);
CREATE INDEX deliveries_open_idx ON deliveries (status) WHERE settled_at IS NULL;
${grantSystemRolesSql('deliveries', ['view', 'create', 'update'], ['branch_manager', 'cashier'])}
${grantSystemRolesSql('deliveries', ['void', 'approve', 'export', 'print'], ['branch_manager'])}
${grantSystemRolesSql('drivers', ['view', 'create', 'update', 'delete'], ['branch_manager'])}
${grantSystemRolesSql('delivery_zones', ['view', 'create', 'update', 'delete'], ['branch_manager'])}
${grantSystemRolesSql('delivery_settlement', ['view', 'create'], ['branch_manager', 'cashier'])}
${grantSystemRolesSql('delivery_settlement', ['view'], ['accountant'])}
`,
  },
  {
    // Prices that were replaced in the last days: an invoice from a till that was offline is still priced correctly.
    // Triggers cover every way a price changes (screens, API, import). Checked by server/security/salePricing.ts.
    id: '0020_price_versions',
    sql: `
CREATE TABLE price_versions (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  data JSONB NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX price_versions_ref_idx ON price_versions (kind, ref, valid_until);
CREATE INDEX price_versions_until_idx ON price_versions (valid_until);

CREATE FUNCTION keep_price_version() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE old_row JSONB := to_jsonb(OLD);
BEGIN
  DELETE FROM price_versions WHERE valid_until < now() - interval '10 days';
  IF TG_ARGV[0] = 'item' THEN
    old_row := jsonb_build_object('price', OLD.price, 'category_id', OLD.category_id,
      'variants', OLD.bridge_data->'variants', 'addons', OLD.bridge_data->'addons');
  END IF;
  INSERT INTO price_versions (kind, ref, data) VALUES (TG_ARGV[0], coalesce(to_jsonb(OLD)->>'id', to_jsonb(OLD)->>'key'), old_row);
  RETURN NULL;
END
$fn$;
CREATE TRIGGER items_price_version AFTER UPDATE ON items FOR EACH ROW
  WHEN (OLD.price IS DISTINCT FROM NEW.price OR OLD.category_id IS DISTINCT FROM NEW.category_id
    OR OLD.bridge_data->'variants' IS DISTINCT FROM NEW.bridge_data->'variants'
    OR OLD.bridge_data->'addons' IS DISTINCT FROM NEW.bridge_data->'addons')
  EXECUTE FUNCTION keep_price_version('item');
CREATE TRIGGER options_price_version AFTER UPDATE ON modifier_options FOR EACH ROW
  WHEN (OLD.price IS DISTINCT FROM NEW.price) EXECUTE FUNCTION keep_price_version('option');
CREATE TRIGGER zones_price_version AFTER UPDATE ON delivery_zones FOR EACH ROW
  WHEN (OLD.fee IS DISTINCT FROM NEW.fee) EXECUTE FUNCTION keep_price_version('zone');
CREATE TRIGGER promotions_price_version AFTER UPDATE OR DELETE ON promotions FOR EACH ROW
  EXECUTE FUNCTION keep_price_version('promotion');
CREATE TRIGGER kv_price_version_update AFTER UPDATE ON bridge_kv FOR EACH ROW
  WHEN (OLD.key IN ('price_lists', 'customer_prices', 'customer_discounts') AND OLD.value IS DISTINCT FROM NEW.value)
  EXECUTE FUNCTION keep_price_version('kv');
CREATE TRIGGER kv_price_version_delete AFTER DELETE ON bridge_kv FOR EACH ROW
  WHEN (OLD.key IN ('price_lists', 'customer_prices', 'customer_discounts'))
  EXECUTE FUNCTION keep_price_version('kv');
`,
  },
  {
    // M1/M3: tenant MCP tool call audit log + performance partial indexes for MCP queries and reports.
    id: '0023_mcp',
    sql: `
CREATE TABLE mcp_calls (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  grant_id UUID NOT NULL,
  client_name TEXT NOT NULL,
  user_id UUID,
  tool TEXT NOT NULL,
  args JSONB NOT NULL DEFAULT '{}'::jsonb,
  row_count INT NOT NULL DEFAULT 0,
  duration_ms INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  error_code TEXT
);
CREATE INDEX mcp_calls_at_idx ON mcp_calls (at DESC);
CREATE INDEX mcp_calls_grant_idx ON mcp_calls (grant_id, at DESC);

CREATE INDEX bridge_records_orders_created_idx ON bridge_records ((data->>'createdAt')) WHERE collection = 'orders';
CREATE INDEX bridge_records_orders_customer_idx ON bridge_records ((data->>'customerId')) WHERE collection = 'orders';
CREATE INDEX bridge_records_purchases_date_idx ON bridge_records ((data->>'date')) WHERE collection = 'purchases';
CREATE INDEX bridge_records_treasury_date_idx ON bridge_records ((data->>'date')) WHERE collection = 'treasury';
CREATE INDEX bridge_records_shifts_opened_idx ON bridge_records ((data->>'openedAt')) WHERE collection = 'shiftHistory';
CREATE INDEX bridge_records_movements_date_idx ON bridge_records ((data->>'date')) WHERE collection = 'stockMovements';
`,
  },
  {
    // The shift index of 0023 was on a field shifts do not have (openedAt); shifts and attendance are read by date.
    id: '0024_mcp_date_indexes',
    sql: `
DROP INDEX bridge_records_shifts_opened_idx;
CREATE INDEX bridge_records_shifts_start_idx ON bridge_records ((data->>'startTime')) WHERE collection = 'shiftHistory';
CREATE INDEX bridge_records_attendance_date_idx ON bridge_records ((data->>'date')) WHERE collection = 'attendance';
`,
  },
];
