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

export const createIcuBedSchema =
  z.object({
    wardId:
      z.uuid(),

    roomId:
      optionalUuid,

    locationId:
      optionalUuid,

    bedNumber:
      requiredText(100),

    bedType:
      optionalText(100),

    operationalStatus:
      requiredText(100)
        .optional(),

    active:
      z.boolean().optional(),

    metadata:
      metadataSchema.optional(),
  });

export const updateIcuBedSchema =
  z
    .object({
      wardId:
        z.uuid().optional(),

      roomId:
        optionalUuid,

      locationId:
        optionalUuid,

      bedNumber:
        requiredText(100)
          .optional(),

      bedType:
        optionalText(100),

      operationalStatus:
        requiredText(100)
          .optional(),

      active:
        z.boolean().optional(),

      metadata:
        metadataSchema.optional(),
    })
    .refine(
      (value) =>
        Object.keys(value).length >
        0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchIcuBedsSchema =
  z.object({
    facilityId:
      z.uuid().optional(),
    wardId:
      z.uuid().optional(),

    roomId:
      z.uuid().optional(),

    locationId:
      z.uuid().optional(),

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
        .max(100)
        .optional(),

    operationalStatus:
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

export type CreateIcuBedInput =
  z.infer<
    typeof createIcuBedSchema
  >;

export type UpdateIcuBedInput =
  z.infer<
    typeof updateIcuBedSchema
  >;

export type SearchIcuBedsInput =
  z.infer<
    typeof searchIcuBedsSchema
  >;
