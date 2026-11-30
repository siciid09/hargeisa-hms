import { z } from 'zod';

import { catalogProblem } from '@/lib/lab-catalog-rules';

const optionalNullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

const optionalNullableNumber = z
  .number()
  .finite()
  .optional()
  .nullable();

export const createLabTestCatalogSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((v) => !catalogProblem(v, undefined), { message: 'The code needs at least 2 characters and at least one letter, for example CBC.' }),

  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((v) => !catalogProblem(undefined, v), { message: 'Write the full test name, for example Full blood count.' }),

  category:
    optionalNullableText(100),

  specimenType:
    optionalNullableText(100),

  unit:
    optionalNullableText(100),

  referenceRangeText:
    optionalNullableText(500),

  turnaroundMinutes:
    z
      .number()
      .int()
      .min(0)
      .optional()
      .nullable(),

  price:
    optionalNullableNumber
      .refine(
        (value) =>
          value === undefined ||
          value === null ||
          value >= 0,
        {
          message:
            'Price cannot be negative.',
        }
      ),

  active:
    z.boolean().optional(),

  metadata:
    z
      .record(
        z.string(),
        z.unknown()
      )
      .optional(),
});

export const updateLabTestCatalogSchema =
  z.object({
    code: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => !catalogProblem(v, undefined), { message: 'The code needs at least 2 characters and at least one letter, for example CBC.' })
      .optional(),

    name: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .refine((v) => !catalogProblem(undefined, v), { message: 'Write the full test name, for example Full blood count.' })
      .optional(),

    category:
      optionalNullableText(100),

    specimenType:
      optionalNullableText(100),

    unit:
      optionalNullableText(100),

    referenceRangeText:
      optionalNullableText(500),

    turnaroundMinutes:
      z
        .number()
        .int()
        .min(0)
        .optional()
        .nullable(),

    price:
      optionalNullableNumber
        .refine(
          (value) =>
            value === undefined ||
            value === null ||
            value >= 0,
          {
            message:
              'Price cannot be negative.',
          }
        ),

    active:
      z.boolean().optional(),

    metadata:
      z
        .record(
          z.string(),
          z.unknown()
        )
        .optional(),
  });

export const searchLabTestCatalogSchema =
  z.object({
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
        .max(255)
        .optional(),

    category:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    specimenType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    active:
      z
        .union([
          z.boolean(),
          z.enum([
            'true',
            'false',
          ]),
        ])
        .transform((value) =>
          typeof value === 'boolean'
            ? value
            : value === 'true'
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

export type CreateLabTestCatalogInput =
  z.infer<
    typeof createLabTestCatalogSchema
  >;

export type UpdateLabTestCatalogInput =
  z.infer<
    typeof updateLabTestCatalogSchema
  >;

export type SearchLabTestCatalogInput =
  z.infer<
    typeof searchLabTestCatalogSchema
  >;