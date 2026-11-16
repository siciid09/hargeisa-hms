import { z } from 'zod';

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max);

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional()
  .nullable();

export const createGasCylinderMovementSchema =
  z
    .object({
      cylinderId:
        z.uuid(),

      fromLocationId:
        optionalUuid,

      toLocationId:
        optionalUuid,

      movementType:
        requiredText(100),

      patientId:
        optionalUuid,

      encounterId:
        optionalUuid,

      movedByStaffId:
        optionalUuid,

      movedAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      returnedAt:
        optionalDateTime,

      notes:
        optionalText(4000),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.fromLocationId &&
          data.toLocationId &&
          data.fromLocationId ===
            data.toLocationId
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'toLocationId',
            ],
            message:
              'fromLocationId and toLocationId cannot be the same.',
          });
        }
      }
    );

export const updateGasCylinderMovementSchema =
  z
    .object({
      cylinderId:
        z.uuid().optional(),

      fromLocationId:
        optionalUuid,

      toLocationId:
        optionalUuid,

      movementType:
        requiredText(100).optional(),

      patientId:
        optionalUuid,

      encounterId:
        optionalUuid,

      movedByStaffId:
        optionalUuid,

      movedAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      returnedAt:
        optionalDateTime,

      notes:
        optionalText(4000),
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

export const searchGasCylinderMovementsSchema =
  z.object({
    cylinderId:
      z.uuid().optional(),

    fromLocationId:
      z.uuid().optional(),

    toLocationId:
      z.uuid().optional(),

    movementType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    movedByStaffId:
      z.uuid().optional(),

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

export type CreateGasCylinderMovementInput =
  z.infer<
    typeof createGasCylinderMovementSchema
  >;

export type UpdateGasCylinderMovementInput =
  z.infer<
    typeof updateGasCylinderMovementSchema
  >;

export type SearchGasCylinderMovementsInput =
  z.infer<
    typeof searchGasCylinderMovementsSchema
  >;