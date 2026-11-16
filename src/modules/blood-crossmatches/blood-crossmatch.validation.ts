import { z } from 'zod';

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional()
  .nullable();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

export const createBloodCrossmatchSchema =
  z
    .object({
      bloodRequestId:
        z.uuid(),

      bloodUnitId:
        z.uuid(),

      testedByStaffId:
        optionalUuid,

      testedAt:
        optionalDateTime,

      result:
        optionalText(100),

      compatible:
        z
          .boolean()
          .optional()
          .nullable(),

      notes:
        optionalText(4000),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.compatible !==
            undefined &&
          data.compatible !==
            null &&
          !data.result
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['result'],
            message:
              'result is required when compatible is provided.',
          });
        }
      }
    );

export const updateBloodCrossmatchSchema =
  z
    .object({
      bloodRequestId:
        z.uuid().optional(),

      bloodUnitId:
        z.uuid().optional(),

      testedByStaffId:
        optionalUuid,

      testedAt:
        optionalDateTime,

      result:
        optionalText(100),

      compatible:
        z
          .boolean()
          .optional()
          .nullable(),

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

export const searchBloodCrossmatchesSchema =
  z.object({
    bloodRequestId:
      z.uuid().optional(),

    bloodUnitId:
      z.uuid().optional(),

    testedByStaffId:
      z.uuid().optional(),

    compatible:
      z.coerce.boolean().optional(),

    result:
      z
        .string()
        .trim()
        .max(100)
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

export type CreateBloodCrossmatchInput =
  z.infer<
    typeof createBloodCrossmatchSchema
  >;

export type UpdateBloodCrossmatchInput =
  z.infer<
    typeof updateBloodCrossmatchSchema
  >;

export type SearchBloodCrossmatchesInput =
  z.infer<
    typeof searchBloodCrossmatchesSchema
  >;