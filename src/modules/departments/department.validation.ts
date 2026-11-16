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
export const createDepartmentSchema =
  z.object({
    facilityId: uuidSchema,

    parentDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    code:
      z
        .string()
        .trim()
        .min(
          1,
          'Department code is required.'
        )
        .max(100),

    name:
      z
        .string()
        .trim()
        .min(
          1,
          'Department name is required.'
        )
        .max(255),

    departmentType:
      z
        .string()
        .trim()
        .max(100)
        .nullable()
        .optional(),

    description:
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
 *
 * Explicitly defined instead of .partial()
 * so future refinements will not cause the
 * partial/refinement problem encountered earlier.
 */
export const updateDepartmentSchema =
  z.object({
    parentDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    code:
      z
        .string()
        .trim()
        .min(
          1,
          'Department code cannot be empty.'
        )
        .max(100)
        .optional(),

    name:
      z
        .string()
        .trim()
        .min(
          1,
          'Department name cannot be empty.'
        )
        .max(255)
        .optional(),

    departmentType:
      z
        .string()
        .trim()
        .max(100)
        .nullable()
        .optional(),

    description:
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
export const departmentSearchSchema =
  z.object({
    facilityId:
      uuidSchema
        .optional(),

    parentDepartmentId:
      z
        .union([
          uuidSchema,
          z.null(),
        ])
        .optional(),

    departmentType:
      z
        .string()
        .trim()
        .max(100)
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