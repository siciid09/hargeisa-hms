import { z } from 'zod';

const uuidSchema = z.uuid();

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

export const createWardSchema = z.object({
  facilityId:
    uuidSchema,

  departmentId:
    uuidSchema
      .nullable()
      .optional(),

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  code:
    z
      .string()
      .trim()
      .min(1)
      .max(100),

  name:
    z
      .string()
      .trim()
      .min(1)
      .max(255),

  wardType:
    nullableText255,

  sexRestriction:
    nullableText255,

  active:
    z
      .boolean()
      .optional()
      .default(true),
});

export const updateWardSchema = z.object({
  facilityId:
    uuidSchema.optional(),

  departmentId:
    uuidSchema
      .nullable()
      .optional(),

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  code:
    z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional(),

  name:
    z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional(),

  wardType:
    nullableText255,

  sexRestriction:
    nullableText255,

  active:
    z
      .boolean()
      .optional(),
});

export const wardSearchSchema = z.object({
  facilityId:
    uuidSchema.optional(),

  departmentId:
    uuidSchema.optional(),

  locationId:
    uuidSchema.optional(),

  code:
    z
      .string()
      .trim()
      .max(100)
      .optional(),

  name:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  wardType:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  sexRestriction:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  active:
    z.coerce
      .boolean()
      .optional(),

  q:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  page:
    z.coerce
      .number()
      .int()
      .min(1)
      .default(1),

  limit:
    z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),
});