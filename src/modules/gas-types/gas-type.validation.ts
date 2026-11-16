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

export const createGasTypeSchema =
  z.object({
    code:
      requiredText(100),

    name:
      requiredText(200),

    unit:
      optionalText(50),

    active:
      z.boolean().optional(),
  });

export const updateGasTypeSchema =
  z
    .object({
      code:
        requiredText(100).optional(),

      name:
        requiredText(200).optional(),

      unit:
        optionalText(50),

      active:
        z.boolean().optional(),
    })
    .refine(
      (value) =>
        Object.keys(value).length > 0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchGasTypesSchema =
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
        .max(200)
        .optional(),

    unit:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    active:
      z.coerce.boolean().optional(),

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

export type CreateGasTypeInput =
  z.infer<
    typeof createGasTypeSchema
  >;

export type UpdateGasTypeInput =
  z.infer<
    typeof updateGasTypeSchema
  >;

export type SearchGasTypesInput =
  z.infer<
    typeof searchGasTypesSchema
  >;