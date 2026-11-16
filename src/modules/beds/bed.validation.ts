import { z } from 'zod';

const uuidSchema = z.uuid();

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createBedSchema = z.object({
  wardId:
    uuidSchema,

  roomId:
    uuidSchema
      .nullable()
      .optional(),

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  bedNumber:
    z
      .string()
      .trim()
      .min(1)
      .max(100),

  bedType:
    nullableText255,

  operationalStatus:
    z
      .string()
      .trim()
      .min(1)
      .max(50)
      .default('available'),

  active:
    z
      .boolean()
      .default(true),

  metadata:
    metadataSchema.default({}),
});

export const updateBedSchema = z.object({
  wardId:
    uuidSchema.optional(),

  roomId:
    uuidSchema
      .nullable()
      .optional(),

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  bedNumber:
    z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional(),

  bedType:
    nullableText255,

  operationalStatus:
    z
      .string()
      .trim()
      .min(1)
      .max(50)
      .optional(),

  active:
    z
      .boolean()
      .optional(),

  metadata:
    metadataSchema.optional(),
});

export const bedSearchSchema = z.object({
  facilityId: uuidSchema.optional(),
  wardId:
    uuidSchema.optional(),

  roomId:
    uuidSchema.optional(),

  locationId:
    uuidSchema.optional(),

  bedNumber:
    z
      .string()
      .trim()
      .max(100)
      .optional(),

  bedType:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  operationalStatus:
    z
      .string()
      .trim()
      .max(50)
      .optional(),

  active:
    z.coerce
      .boolean()
      .optional(),

  availableOnly:
    z.coerce.boolean().optional(),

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
