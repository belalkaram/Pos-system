// Role-based route access. Pure logic shared by App.tsx and tests.
export type Role = 'admin' | 'manager' | 'accountant' | 'cashier' | 'chef';

export const ROUTE_GROUPS = {
  dashboard: ['admin', 'accountant', 'manager'],
  basicData: ['admin', 'accountant', 'manager'],
  customers: ['admin', 'accountant', 'cashier'],
  suppliers: ['admin', 'accountant', 'manager'],
  invoices: ['admin', 'accountant', 'cashier', 'manager'],
  inventory: ['admin', 'accountant', 'manager', 'chef'],
  manufacturing: ['admin', 'manager', 'chef'],
  salesTeam: ['admin', 'manager'],
  treasury: ['admin', 'accountant', 'cashier'],
  accounting: ['admin', 'accountant'],
  hr: ['admin'],
  mobileSales: ['admin', 'manager'],
  pos: ['admin', 'cashier', 'manager'],
  kitchen: ['admin', 'cashier', 'chef'],
  reports: ['admin', 'accountant', 'manager'],
  settings: ['admin'],
  superAdmin: ['admin'],
  // web-only screens of newer modules (own permissions): none of the five built-in desktop roles has them
  webOnlyModule: [],
} as const satisfies Record<string, readonly Role[]>;

export type RouteGroup = keyof typeof ROUTE_GROUPS;

/** Path prefix -> group. Longest prefix wins. Used by canAccessPath (tests, menus). */
export const PATH_GROUPS: Array<[string, RouteGroup]> = [
  ['/basic-data', 'basicData'], ['/customers', 'customers'], ['/suppliers', 'suppliers'],
  ['/invoices', 'invoices'], ['/inventory', 'inventory'], ['/manufacturing', 'manufacturing'],
  ['/sales-team', 'salesTeam'], ['/treasury', 'treasury'], ['/accounting', 'accounting'],
  ['/hr', 'hr'], ['/mobile-sales', 'mobileSales'], ['/pos/kitchen', 'kitchen'], ['/pos/display', 'webOnlyModule'], ['/basic-data/modifiers', 'webOnlyModule'], ['/pos', 'pos'],
  ['/settings/ai-connect', 'webOnlyModule'], ['/settings', 'settings'], ['/super-admin', 'superAdmin'],
  // legacy aliases
  ['/menu', 'basicData'], ['/categories', 'basicData'], ['/warehouses', 'inventory'],
  ['/sales', 'invoices'], ['/purchases', 'invoices'], ['/employees', 'hr'], ['/reports', 'reports'],
  ['/kitchen', 'kitchen'], ['/tables', 'pos'], ['/shifts', 'pos'], ['/delivery', 'pos'],
];

export const ROLE_HOME: Record<Role, string> = {
  admin: '/', accountant: '/', cashier: '/pos', manager: '/inventory/balances', chef: '/pos/kitchen',
};

export function isRoleAllowed(role: Role | null | undefined, allowed?: readonly Role[]): boolean {
  if (!allowed) return true;
  return !!role && allowed.includes(role);
}

export function canAccessPath(role: Role | null | undefined, pathname: string): boolean {
  if (!role) return false;
  if (pathname === '/') return isRoleAllowed(role, ROUTE_GROUPS.dashboard);
  const hit = PATH_GROUPS.filter(([p]) => pathname === p || pathname.startsWith(p + '/'))
    .sort((a, b) => b[0].length - a[0].length)[0];
  if (!hit) return true; // authenticated-only pages (e.g. /presentation)
  return isRoleAllowed(role, ROUTE_GROUPS[hit[1]]);
}
