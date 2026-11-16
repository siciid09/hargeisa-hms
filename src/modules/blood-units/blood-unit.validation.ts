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

export const createBloodUnitSchema =
  z
    .object({
      donationId:
        optionalUuid,

      facilityId:
        z.uuid(),

      unitNumber:
        requiredText(100),

      componentType:
        requiredText(100),

      bloodGroup:
        optionalText(20),

      rhesusFactor:
        optionalText(20),

      volumeMl:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      collectedAt:
        optionalDateTime,

      expiresAt:
        optionalDateTime,

      storageLocationId:
        optionalUuid,

      status:
        requiredText(50).optional(),

      quarantineReason:
        optionalText(2000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.collectedAt &&
          data.expiresAt
        ) {
          const collected =
            new Date(
              data.collectedAt
            ).getTime();

          const expires =
            new Date(
              data.expiresAt
            ).getTime();

          if (
            expires <= collected
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'expiresAt',
              ],
              message:
                'expiresAt must be later than collectedAt.',
            });
          }
        }

        if (
          data.quarantineReason &&
          data.status !==
            'quarantined'
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'quarantineReason',
            ],
            message:
              'quarantineReason should only be provided when status is quarantined.',
          });
        }
      }
    );

export const updateBloodUnitSchema =
  z
    .object({
      donationId:
        optionalUuid,

      facilityId:
        z.uuid().optional(),

      unitNumber:
        requiredText(100).optional(),

      componentType:
        requiredText(100).optional(),

      bloodGroup:
        optionalText(20),

      rhesusFactor:
        optionalText(20),

      volumeMl:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      collectedAt:
        optionalDateTime,

      expiresAt:
        optionalDateTime,

      storageLocationId:
        optionalUuid,

      status:
        requiredText(50).optional(),

      quarantineReason:
        optionalText(2000),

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

export const searchBloodUnitsSchema =
  z.object({
    donationId:
      z.uuid().optional(),

    facilityId:
      z.uuid().optional(),

    unitNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    componentType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    bloodGroup:
      z
        .string()
        .trim()
        .max(20)
        .optional(),

    rhesusFactor:
      z
        .string()
        .trim()
        .max(20)
        .optional(),

    storageLocationId:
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

export type CreateBloodUnitInput =
  z.infer<
    typeof createBloodUnitSchema
  >;

export type UpdateBloodUnitInput =
  z.infer<
    typeof updateBloodUnitSchema
  >;

export type SearchBloodUnitsInput =
  z.infer<
    typeof searchBloodUnitsSchema
  >;