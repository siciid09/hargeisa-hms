import { z } from 'zod';

const optionalNullableNumber = z
  .number()
  .finite()
  .optional()
  .nullable();

const optionalNullableText = (
  max: number
) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

export const createLabResultItemSchema =
  z
    .object({
      labResultId:
        z.uuid(),

      analyteCode:
        optionalNullableText(100),

      analyteName:
        z
          .string()
          .trim()
          .min(1)
          .max(255),

      valueNumeric:
        optionalNullableNumber,

      valueText:
        optionalNullableText(2000),

      unit:
        optionalNullableText(100),

      referenceLow:
        optionalNullableNumber,

      referenceHigh:
        optionalNullableNumber,

      referenceText:
        optionalNullableText(1000),

      interpretation:
        optionalNullableText(1000),

      abnormalFlag:
        optionalNullableText(100),

      sortOrder:
        z
          .number()
          .int()
          .min(0)
          .optional(),
    })
    .superRefine((data, ctx) => {
      if (
        data.valueNumeric == null &&
        data.valueText == null
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['valueNumeric'],
          message:
            'At least one of valueNumeric or valueText must be provided.',
        });
      }

      if (
        data.referenceLow !== null &&
        data.referenceHigh !== null &&
        data.referenceLow !== undefined &&
        data.referenceHigh !== undefined &&
        data.referenceLow > data.referenceHigh
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['referenceLow'],
          message:
            'referenceLow cannot be greater than referenceHigh.',
        });
      }
    });

export const searchLabResultItemsSchema =
  z.object({
    labResultId:
      z.uuid().optional(),

    analyteCode:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    analyteName:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    abnormalFlag:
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
        .default(100),

    offset:
      z.coerce
        .number()
        .int()
        .min(0)
        .default(0),
  });

export type CreateLabResultItemInput =
  z.infer<
    typeof createLabResultItemSchema
  >;

export type SearchLabResultItemsInput =
  z.infer<
    typeof searchLabResultItemsSchema
  >;
