// Database / column identifiers can never be bound as parameters, so every identifier that reaches SQL
// goes through these checks. Values from users never become identifiers directly.
import type { Vertical } from '../../core/modules/registry';

const IDENT = /^[a-z][a-z0-9_]{0,62}$/;

export function assertSafeIdentifier(name: string): string {
  if (typeof name !== 'string' || !IDENT.test(name)) throw new Error(`Unsafe SQL identifier: ${JSON.stringify(name)}`);
  return name;
}

/** "name" — only after assertSafeIdentifier, so no escaping games are possible. */
export const quoteIdent = (name: string) => `"${assertSafeIdentifier(name)}"`;

export const VERTICAL_CODE: Record<Vertical, string> = { supermarket: 'sm', restaurant: 'rs', cafe: 'cf' };

export function normalizePrefix(prefix: string | undefined): string {
  const p = (prefix ?? 'pos_').toLowerCase();
  if (p && !/^[a-z][a-z0-9_]{0,15}$/.test(p)) throw new Error('DB_PREFIX must match ^[a-z][a-z0-9_]{0,15}$');
  return p;
}

export const directoryDbName = (prefix: string) => assertSafeIdentifier(`${prefix}platform_directory`);
export const hubDbName = (prefix: string, v: Vertical) => assertSafeIdentifier(`${prefix}hub_${v}`);

/** Tenant DB name derives from the immutable tenant UUID, never from user input like the store name. */
export function tenantDbName(prefix: string, v: Vertical, tenantId: string): string {
  const hex = tenantId.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('tenantId must be a UUID');
  return assertSafeIdentifier(`${prefix}t_${VERTICAL_CODE[v]}_${hex.slice(0, 12)}`);
}

/** Store slug used at login: lowercase latin, digits, dashes. */
export const SLUG = /^[a-z][a-z0-9-]{2,30}[a-z0-9]$/;
