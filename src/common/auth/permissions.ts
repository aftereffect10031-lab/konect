import type { GlobalRole, ShopRole } from '../../db/schema';

/** Qui peut quoi dans l'administration. Une seule table, relue en revue, testée. */
export const ADMIN_PERMISSIONS = {
  'accounts.read': ['admin', 'support', 'finance', 'moderation'],
  'accounts.suspend': ['admin', 'support'],
  'verifications.review': ['admin', 'support'],
  'catalog.moderate': ['admin', 'moderation'],
  'roles.manage': ['admin'],
  'reference.manage': ['admin'],
  'commissions.read': ['admin', 'finance'],
  'commissions.manage': ['admin'],
  'audit.read': ['admin'],
  'settings.manage': ['admin'],
  'payments.read': ['admin', 'finance'],
  'orders.oversee': ['admin', 'support', 'finance'],
  'payouts.manage': ['admin', 'finance'],
  'claims.manage': ['admin', 'support'],
  'trust.read': ['admin', 'support', 'moderation', 'finance'],
  'reviews.moderate': ['admin', 'moderation'],
} as const satisfies Record<string, readonly GlobalRole[]>;
export type AdminPermission = keyof typeof ADMIN_PERMISSIONS;

/** Qui peut quoi dans une boutique, selon son rôle d'employé. */
export const SHOP_PERMISSIONS = {
  'shop.read': ['owner', 'manager', 'preparation', 'sales', 'accounting'],
  'shop.update': ['owner', 'manager'],
  'members.read': ['owner', 'manager'],
  'members.manage': ['owner'],
  'documents.manage': ['owner'],
  'products.read': ['owner', 'manager', 'preparation', 'sales'],
  'products.write': ['owner', 'manager', 'sales'],
  'orders.read': ['owner', 'manager', 'preparation', 'sales', 'accounting'],
  'orders.manage': ['owner', 'manager', 'preparation', 'sales'],
  'payouts.read': ['owner', 'manager', 'accounting'],
  'payouts.request': ['owner', 'accounting'],
  'claims.reply': ['owner', 'manager'],
  'invoices.read': ['owner', 'manager', 'accounting'],
  'invoices.manage': ['owner', 'accounting'],
} as const satisfies Record<string, readonly ShopRole[]>;
export type ShopPermission = keyof typeof SHOP_PERMISSIONS;

export function adminRolesFor(p: AdminPermission): GlobalRole[] {
  return [...ADMIN_PERMISSIONS[p]];
}

export function shopCan(role: ShopRole, p: ShopPermission): boolean {
  return (SHOP_PERMISSIONS[p] as readonly ShopRole[]).includes(role);
}

/** Rôles d'administration attribuables par l'API. client et driver sont gérés par le système. */
export const STAFF_ROLES = ['admin', 'finance', 'support', 'moderation'] as const satisfies readonly GlobalRole[];
