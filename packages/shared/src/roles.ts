import { PERMISSIONS } from './types';

/**
 * Canonical role → permission map. ONE source of truth, shared by:
 *   - the development seed (packages/db/src/seed.ts)
 *   - the first-run setup of an installed app (packages/core/src/setup.ts)
 * Changing the permission set of a shipped role must happen here only.
 */
export const ROLE_PERMISSIONS: Record<string, string[]> = {
  Admin: PERMISSIONS.map((p) => p.key),
  Manager: [
    'dashboard.view',
    'branches.view',
    'branches.manage',
    'pricing.view',
    'pricing.manage',
    'users.view',
    'invoices.view',
    'invoices.create',
    'audit.view',
  ],
  Accountant: ['dashboard.view', 'branches.view', 'pricing.view', 'invoices.view', 'audit.view'],
  Cashier: ['dashboard.view', 'branches.view', 'pricing.view', 'invoices.view', 'invoices.create'],
};

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  Admin: 'مدير النظام — كل الصلاحيات',
  Manager: 'مدير فرع — إدارة التشغيل والأسعار والمستخدمين',
  Accountant: 'محاسب — عرض فقط للفواتير والأسعار',
  Cashier: 'كاشير — إصدار الفواتير وتحصيلها',
};
