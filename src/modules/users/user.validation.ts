/**
 * src/modules/users/user.validation.ts
 *
 * Zod validation for the existing hms.app_users table.
 *
 * No organization_id is accepted because app_users does not
 * contain organization_id.
 */

import { z } from 'zod';

/**
 * PostgreSQL timestamptz represented as an ISO string in API data.
 */
const dateTimeStringSchema = z.string().refine(
  (value) => !Number.isNaN(Date.parse(value)),
  {
    message: 'Invalid date/time value.',
  }
);

/**
 * ============================================================
 * CREATE USER
 * ============================================================
 */
export const createAppUserSchema = z.object({
  authUserId: z.string().uuid().nullable().optional(),

  username: z.string().nullable().optional(),

  email: z.string().nullable().optional(),

  phone: z.string().nullable().optional(),

  status: z.string().default('active'),

  lastLoginAt:
    dateTimeStringSchema.nullable().optional(),

  locale: z.string().nullable().optional(),

  metadata: z
    .record(z.string(), z.unknown())
    .default({}),
});

/**
 * ============================================================
 * UPDATE USER
 * ============================================================
 */
export const updateAppUserSchema =
  createAppUserSchema.partial();

/**
 * ============================================================
 * SEARCH USERS
 * ============================================================
 */
export const appUserSearchSchema = z.object({
  q: z.string().optional(),

  status: z.string().optional(),

  roleId: z.string().uuid().optional(),

  page: z.coerce
    .number()
    .int()
    .min(1)
    .default(1),

  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20),
});
