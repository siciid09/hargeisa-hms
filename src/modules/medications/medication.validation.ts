import { z } from 'zod';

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

const metadataSchema = z
  .record(z.string(), z.unknown());

export const createMedicationSchema = z.object({
  code: requiredText(100),

  genericName: requiredText(300),

  brandName:
    optionalText(300),

  dosageForm:
    optionalText(100),

  strength:
    optionalText(100),

  route:
    optionalText(100),

  manufacturer:
    optionalText(300),

  controlledClass:
    optionalText(100),

  active:
    z.boolean().optional(),

  metadata:
    metadataSchema.optional(),
});

export const updateMedicationSchema = z
  .object({
    code:
      requiredText(100).optional(),

    genericName:
      requiredText(300).optional(),

    brandName:
      optionalText(300),

    dosageForm:
      optionalText(100),

    strength:
      optionalText(100),

    route:
      optionalText(100),

    manufacturer:
      optionalText(300),

    controlledClass:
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

export const searchMedicationsSchema =
  z.object({
    code:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    genericName:
      z
        .string()
        .trim()
        .max(300)
        .optional(),

    brandName:
      z
        .string()
        .trim()
        .max(300)
        .optional(),

    dosageForm:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    route:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    controlledClass:
      z
        .string()
        .trim()
        .max(100)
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

export type CreateMedicationInput =
  z.infer<
    typeof createMedicationSchema
  >;

export type UpdateMedicationInput =
  z.infer<
    typeof updateMedicationSchema
  >;

export type SearchMedicationsInput =
  z.infer<
    typeof searchMedicationsSchema
  >;