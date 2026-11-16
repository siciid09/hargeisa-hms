/**
 * src/modules/rbac/rbac.validation.ts
 *
 * Validation for Phase 5D RBAC.
 */

import { z } from 'zod';

/* ============================================================
 * COMMON VALIDATORS
 * ============================================================
 */

const uuidSchema = z.string().uuid();

const dateTimeStringSchema = z.string().refine(
  (value) => !Number.isNaN(Date.parse(value)),
  {
    message: 'Invalid date/time value.',
  }
);

/* ============================================================
 * ROLES
 * ============================================================
 */

export const createRoleSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  isSystemRole: z.boolean().optional().default(false),
  active: z.boolean().optional().default(true),
});

export const updateRoleSchema =
  createRoleSchema.partial();

/* ============================================================
 * PERMISSIONS
 * ============================================================
 */

export const createPermissionSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  module: z.string().min(1),
  description: z.string().nullable().optional(),
});

export const updatePermissionSchema =
  createPermissionSchema.partial();

/* ============================================================
 * ROLE → PERMISSION
 * ============================================================
 */

export const assignPermissionSchema = z.object({
  permissionId: uuidSchema,
});

export const updateRolePermissionsSchema = z.object({
  permissionIds: z.array(uuidSchema).max(1000),
}).superRefine((value, context) => {
  if (new Set(value.permissionIds).size !== value.permissionIds.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['permissionIds'],
      message: 'Permission IDs must not contain duplicates.',
    });
  }
});

/* ============================================================
 * USER → ROLE
 * ============================================================
 */

/**
 * Base fields are defined separately so the update schema
 * can safely use .partial() without applying it to a refined
 * Zod object.
 */
const userRoleFields = {
  roleId: uuidSchema,

  facilityId: uuidSchema
    .nullable()
    .optional(),

  departmentId: uuidSchema
    .nullable()
    .optional(),

  startsAt: dateTimeStringSchema
    .nullable()
    .optional(),

  endsAt: dateTimeStringSchema
    .nullable()
    .optional(),

  active: z.boolean()
    .optional()
    .default(true),
};

/**
 * Create User → Role assignment.
 */
export const createUserRoleSchema = z
  .object(userRoleFields)
  .refine(
    (data) => {
      if (
        data.startsAt !== null &&
        data.startsAt !== undefined &&
        data.endsAt !== null &&
        data.endsAt !== undefined
      ) {
        return (
          Date.parse(data.endsAt) >=
          Date.parse(data.startsAt)
        );
      }

      return true;
    },
    {
      message:
        'endsAt must be greater than or equal to startsAt.',
      path: ['endsAt'],
    }
  );

/**
 * Update User → Role assignment.
 *
 * IMPORTANT:
 * We create this from the base object, not from
 * createUserRoleSchema.partial(), because the create schema
 * contains a refinement.
 */
export const updateUserRoleSchema = z
  .object(userRoleFields)
  .partial()
  .refine(
    (data) => {
      if (
        data.startsAt !== null &&
        data.startsAt !== undefined &&
        data.endsAt !== null &&
        data.endsAt !== undefined
      ) {
        return (
          Date.parse(data.endsAt) >=
          Date.parse(data.startsAt)
        );
      }

      return true;
    },
    {
      message:
        'endsAt must be greater than or equal to startsAt.',
      path: ['endsAt'],
    }
  );

/* ============================================================
 * SEARCH
 * ============================================================
 */

export const roleSearchSchema = z.object({
  q: z.string().optional(),

  active: z
    .union([
      z.boolean(),
      z.string().transform(
        (value) => value === 'true'
      ),
    ])
    .optional(),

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

export const permissionSearchSchema = z.object({
  q: z.string().optional(),

  module: z.string().optional(),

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

/* ============================================================
 * ID VALIDATION
 * ============================================================
 */

export const roleIdSchema = uuidSchema;

export const permissionIdSchema = uuidSchema;

export const userRoleIdSchema = uuidSchema;

export const userIdSchema = uuidSchema;
