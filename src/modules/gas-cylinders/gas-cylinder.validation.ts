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

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createGasCylinderSchema =
  z
    .object({
      facilityId:
        z.uuid(),

      gasTypeId:
        z.uuid(),

      cylinderNumber:
        requiredText(100),

      serialNumber:
        optionalText(150),

      capacity:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      capacityUnit:
        optionalText(50),

      currentLocationId:
        optionalUuid,

      status:
        requiredText(50)
          .optional(),

      lastFilledAt:
        optionalDateTime,

      lastInspectedAt:
        optionalDateTime,

      nextInspectionAt:
        optionalDateTime,

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.lastInspectedAt &&
          data.nextInspectionAt &&
          new Date(
            data.nextInspectionAt
          ).getTime() <
            new Date(
              data.lastInspectedAt
            ).getTime()
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'nextInspectionAt',
            ],
            message:
              'nextInspectionAt must not be earlier than lastInspectedAt.',
          });
        }
      }
    );

export const updateGasCylinderSchema =
  z
    .object({
      facilityId:
        z.uuid().optional(),

      gasTypeId:
        z.uuid().optional(),

      cylinderNumber:
        requiredText(100)
          .optional(),

      serialNumber:
        optionalText(150),

      capacity:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      capacityUnit:
        optionalText(50),

      currentLocationId:
        optionalUuid,

      status:
        requiredText(50)
          .optional(),

      lastFilledAt:
        optionalDateTime,

      lastInspectedAt:
        optionalDateTime,

      nextInspectionAt:
        optionalDateTime,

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

export const searchGasCylindersSchema =
  z.object({
    facilityId:
      z.uuid().optional(),

    gasTypeId:
      z.uuid().optional(),

    cylinderNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    serialNumber:
      z
        .string()
        .trim()
        .max(150)
        .optional(),

    currentLocationId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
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

export type CreateGasCylinderInput =
  z.infer<
    typeof createGasCylinderSchema
  >;

export type UpdateGasCylinderInput =
  z.infer<
    typeof updateGasCylinderSchema
  >;

export type SearchGasCylindersInput =
  z.infer<
    typeof searchGasCylindersSchema
  >;