export type Role = 'ADMIN' | 'MANAGER' | 'STAFF' | 'AUDITOR';

export const ROLES: readonly Role[] = ['ADMIN', 'MANAGER', 'STAFF', 'AUDITOR'] as const;

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Admin',
  MANAGER: 'Inventory Manager',
  STAFF: 'Warehouse Staff',
  AUDITOR: 'Auditor / Viewer',
};

export type Permission =
  | 'products:read'
  | 'products:read_cost'
  | 'products:create'
  | 'products:edit'
  | 'products:delete'
  | 'categories:manage'
  | 'codes:assign_generate'
  | 'stock:adjust'
  | 'stock:transfer'
  | 'writeoffs:approve'
  | 'orders:read'
  | 'orders:create'
  | 'orders:approve'
  | 'orders:fulfill'
  | 'warehouses:read'
  | 'warehouses:manage'
  | 'partners:read'
  | 'partners:manage'
  | 'reports:financial'
  | 'reports:movement'
  | 'reports:audit'
  | 'settings:users_roles'
  | 'settings:billing'
  | 'settings:integrations'
  | 'settings:preferences';

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  ADMIN: new Set<Permission>([
    'products:read',
    'products:read_cost',
    'products:create',
    'products:edit',
    'products:delete',
    'categories:manage',
    'codes:assign_generate',
    'stock:adjust',
    'stock:transfer',
    'writeoffs:approve',
    'orders:read',
    'orders:create',
    'orders:approve',
    'orders:fulfill',
    'warehouses:read',
    'warehouses:manage',
    'partners:read',
    'partners:manage',
    'reports:financial',
    'reports:movement',
    'reports:audit',
    'settings:users_roles',
    'settings:billing',
    'settings:integrations',
    'settings:preferences',
  ]),
  MANAGER: new Set<Permission>([
    'products:read',
    'products:read_cost',
    'products:create',
    'products:edit',
    // Explicitly NO products:delete
    'categories:manage',
    'codes:assign_generate',
    'stock:adjust',
    'stock:transfer',
    'writeoffs:approve',
    'orders:read',
    'orders:create',
    'orders:approve',
    'orders:fulfill',
    'warehouses:read',
    'warehouses:manage',
    'partners:read',
    'partners:manage',
    'reports:financial',
    'reports:movement',
    'reports:audit',
    // Explicitly NO settings:users_roles or settings:billing
    'settings:integrations',
    'settings:preferences',
  ]),
  STAFF: new Set<Permission>([
    'products:read',
    // Explicitly NO products:read_cost
    // Explicitly NO products:create / edit / delete
    // Explicitly NO codes:assign_generate
    'stock:adjust',
    'stock:transfer',
    // Explicitly NO writeoffs:approve
    'orders:read',
    // Explicitly NO orders:create / orders:approve
    'orders:fulfill',
    'warehouses:read',
    'reports:movement',
    // Explicitly NO reports:financial or reports:audit
  ]),
  AUDITOR: new Set<Permission>([
    'products:read',
    'products:read_cost',
    'orders:read',
    'warehouses:read',
    'partners:read',
    'reports:financial',
    'reports:movement',
    'reports:audit',
    // Explicitly read-only: NO write permissions anywhere
  ]),
};

export function hasPermission(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function hasAnyPermission(role: Role | undefined | null, permissions: Permission[]): boolean {
  return permissions.some((p) => hasPermission(role, p));
}

export function getRolePermissions(role: Role): Permission[] {
  return Array.from(ROLE_PERMISSIONS[role] ?? []);
}

export function isReadOnlyRole(role: Role | undefined | null): boolean {
  return role === 'AUDITOR';
}
