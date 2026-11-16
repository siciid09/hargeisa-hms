import { z } from 'zod';

const uuidSchema = z.uuid();

const optionalText = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const metadataSchema = z
  .record(
    z.string(),
    z.unknown()
  )
  .default({});

/**
 * CREATE
 */
export const createLocationSchema =
  z.object({
    facilityId:
      uuidSchema,

    departmentId:
      uuidSchema
        .nullable()
        .optional(),

    parentLocationId:
      uuidSchema
        .nullable()
        .optional(),

    code:
      z
        .string()
        .trim()
        .max(100)
        .nullable()
        .optional(),

    name:
      z
        .string()
        .trim()
        .min(
          1,
          'Location name is required.'
        )
        .max(255),

    locationType:
      z
        .string()
        .trim()
        .min(
          1,
          'Location type is required.'
        )
        .max(100),

    floor:
      optionalText,

    active:
      z
        .boolean()
        .default(true),

    metadata:
      metadataSchema,
  });

/**
 * UPDATE
 */
export const updateLocationSchema =
  z.object({
    departmentId:
      uuidSchema
        .nullable()
        .optional(),

    parentLocationId:
      uuidSchema
        .nullable()
        .optional(),

    code:
      z
        .string()
        .trim()
        .max(100)
        .nullable()
        .optional(),

    name:
      z
        .string()
        .trim()
        .min(
          1,
          'Location name cannot be empty.'
        )
        .max(255)
        .optional(),

    locationType:
      z
        .string()
        .trim()
        .min(
          1,
          'Location type cannot be empty.'
        )
        .max(100)
        .optional(),

    floor:
      optionalText,

    active:
      z
        .boolean()
        .optional(),

    metadata:
      z
        .record(
          z.string(),
          z.unknown()
        )
        .optional(),
  });

/**
 * SEARCH
 */
export const locationSearchSchema =
  z.object({
    facilityId:
      uuidSchema
        .optional(),

    departmentId:
      uuidSchema
        .optional(),

    parentLocationId:
      uuidSchema
        .nullable()
        .optional(),

    locationType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    floor:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    active:
      z
        .union([
          z.boolean(),
          z
            .enum([
              'true',
              'false',
            ])
            .transform(
              (value) =>
                value === 'true'
            ),
        ])
        .optional(),

    q:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    page:
      z
        .coerce
        .number()
        .int()
        .min(1)
        .default(1),

    limit:
      z
        .coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(20),
  });