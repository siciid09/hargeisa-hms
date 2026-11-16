import { z } from 'zod';

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createOperatingTheatreSchema =
  z.object({
    facilityId:
      z.uuid(),

    departmentId:
      optionalUuid,

    parentLocationId:
      optionalUuid,

    code:
      optionalText(100),

    name:
      requiredText(300),

    floor:
      optionalText(100),

    active:
      z.boolean().optional(),

    metadata:
      metadataSchema.optional(),
  });

export const updateOperatingTheatreSchema =
  z
    .object({
      facilityId:
        z.uuid().optional(),

      departmentId:
        optionalUuid,

      parentLocationId:
        optionalUuid,

      code:
        optionalText(100),

      name:
        requiredText(300)
          .optional(),

      floor:
        optionalText(100),

      active:
        z.boolean().optional(),

      metadata:
        metadataSchema.optional(),
    })
    .refine(
      (value) =>
        Object.keys(value).length > 0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchOperatingTheatresSchema =
  z.object({
    facilityId:
      z.uuid().optional(),

    departmentId:
      z.uuid().optional(),

    parentLocationId:
      z.uuid().optional(),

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
        .max(300)
        .optional(),

    floor:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    active:
      z
        .enum([
          'true',
          'false',
        ])
        .transform(
          (value) =>
            value === 'true'
        )
        .optional(),

    limit:
      z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(50),

    offset:
      z.coerce
        .number()
        .int()
        .min(0)
        .default(0),
  });

export type CreateOperatingTheatreInput =
  z.infer<
    typeof createOperatingTheatreSchema
  >;

export type UpdateOperatingTheatreInput =
  z.infer<
    typeof updateOperatingTheatreSchema
  >;

export type SearchOperatingTheatresInput =
  z.infer<
    typeof searchOperatingTheatresSchema
  >;