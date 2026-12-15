// Reusable SQL builders for G1-G5 rollout migrations (hub module rollouts & tenant system role grants).

const MODULE_ID_RE = /^[a-z0-9-]+$/;
const IDENT_RE = /^[a-z0-9_-]+$/;

function assertValid(value: string, re: RegExp, label: string): void {
  if (!re.test(value)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
}

/**
 * Generates hub-DB SQL that inserts a newly launched module as disabled (`enabled = false`,
 * `reason = 'rollout'`) for all existing non-deleted tenants so they don't receive it
 * automatically before opting in, while newly provisioned tenants inherit it from their plan.
 */
export function rolloutModuleMigrationSql(moduleId: string): string {
  assertValid(moduleId, MODULE_ID_RE, 'moduleId');
  return [
    'INSERT INTO tenant_modules (tenant_id, module_id, enabled, reason)',
    `SELECT id, '${moduleId}', false, 'rollout'`,
    'FROM tenants',
    'WHERE deleted_at IS NULL',
    'ON CONFLICT (tenant_id, module_id) DO NOTHING;',
  ].join('\n');
}

/**
 * Generates tenant-DB SQL that grants `(resource, action)` to existing system roles
 * (`is_system = true`) matching `roleSlugs`.
 */
export function grantSystemRolesSql(
  resource: string,
  actions: readonly string[],
  roleSlugs: readonly string[],
): string {
  assertValid(resource, IDENT_RE, 'resource');
  for (const action of actions) assertValid(action, IDENT_RE, 'action');
  for (const slug of roleSlugs) assertValid(slug, IDENT_RE, 'roleSlug');

  if (actions.length === 0 || roleSlugs.length === 0) return '';

  const actionValues = actions.map((a) => `('${a}')`).join(', ');
  const slugList = roleSlugs.map((s) => `'${s}'`).join(', ');

  return [
    'INSERT INTO role_grants (role_id, resource, action)',
    `SELECT r.id, '${resource}', a.action`,
    'FROM roles r',
    `CROSS JOIN (VALUES ${actionValues}) AS a(action)`,
    'WHERE r.is_system = true',
    `  AND r.slug IN (${slugList})`,
    'ON CONFLICT DO NOTHING;',
  ].join('\n');
}
