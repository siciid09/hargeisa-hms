/**
 * src/modules/staff/staff.validation.ts
 *
 * Zod validation for the Staff module.
 *
 * Validation mirrors the existing PostgreSQL schema.
 * No database fields are invented here.
 */

import { z } from 'zod';

/**
 * Date/time input used by the API.
 *
 * PostgreSQL timestamptz fields are represented as ISO strings
 * when travelling through the API.
 */
const dateTimeStringSchema = z
  .string()
  .refine(
    (value) => !Number.isNaN(Date.parse(value)),
    {
      message: 'Invalid date/time value.',
    }
  );

/**
 * Date-only input used by Staff date fields.
 */
const dateStringSchema = z
  .string()
  .refine(
    (value) => !Number.isNaN(Date.parse(value)),
    {
      message: 'Invalid date value.',
    }
  );

/**
 * ============================================================
 * PHASE 5A — STAFF
 * ============================================================
 */

export const createStaffSchema = z.object({
  employeeNumber: z.string().nullable().optional(),

  firstName: z.string(),

  middleName: z.string().nullable().optional(),

  lastName: z.string().nullable().optional(),

  displayName: z.string().nullable().optional(),

  sexAtBirth: z.string().nullable().optional(),

  dateOfBirth: dateStringSchema.nullable().optional(),

  phone: z.string().nullable().optional(),

  email: z.string().email().nullable().optional(),

  nationalId: z.string().nullable().optional(),

  passportNumber: z.string().nullable().optional(),

  hireDate: dateStringSchema.nullable().optional(),

  employmentStatus: z.string().default('active'),

  professionalTitle: z.string().nullable().optional(),

  licenseNumber: z.string().nullable().optional(),

  licenseExpiryDate: dateStringSchema.nullable().optional(),

  metadata: z
    .record(z.string(), z.unknown())
    .default({}),
});

export const updateStaffSchema =
  createStaffSchema.partial().extend({
    terminationDate:
      dateStringSchema.nullable().optional(),
  });

export const staffSearchSchema = z.object({
  q: z.string().optional(),

  employmentStatus: z.string().optional(),

  page: z.coerce.number().int().min(1).default(1),

  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20),
});

/**
 * ============================================================
 * PHASE 5B — DEPARTMENT ASSIGNMENTS
 * ============================================================
 */

export const createStaffDepartmentAssignmentSchema =
  z.object({
    department_id: z.string().uuid(),

    job_title: z.string().nullable().optional(),

    is_primary: z.boolean().default(false),

    starts_at:
      dateTimeStringSchema.nullable().optional(),

    ends_at:
      dateTimeStringSchema.nullable().optional(),

    active: z.boolean().default(true),
  });

export const updateStaffDepartmentAssignmentSchema =
  z.object({
    department_id: z.string().uuid().optional(),

    job_title: z.string().nullable().optional(),

    is_primary: z.boolean().optional(),

    starts_at:
      dateTimeStringSchema.nullable().optional(),

    ends_at:
      dateTimeStringSchema.nullable().optional(),

    active: z.boolean().optional(),
  });