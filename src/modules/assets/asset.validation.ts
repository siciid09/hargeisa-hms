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

const optionalDate = z
  .string()
  .date()
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createAssetSchema =
  z
    .object({
      facilityId:
        optionalUuid,

      assetNumber:
        requiredText(100),

      assetType:
        requiredText(100),

      name:
        requiredText(300),

      manufacturer:
        optionalText(200),

      model:
        optionalText(200),

      serialNumber:
        optionalText(200),

      departmentId:
        optionalUuid,

      locationId:
        optionalUuid,

      purchaseDate:
        optionalDate,

      purchaseCost:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      warrantyExpiryDate:
        optionalDate,

      expectedLifeYears:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      status:
        requiredText(50)
          .optional(),

      criticality:
        optionalText(50),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine((data, ctx) => {
      if (
        data.purchaseDate &&
        data.warrantyExpiryDate &&
        data.warrantyExpiryDate <
          data.purchaseDate
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'warrantyExpiryDate',
          ],
          message:
            'warrantyExpiryDate must not be earlier than purchaseDate.',
        });
      }
    });

export const updateAssetSchema =
  z
    .object({
      facilityId:
        optionalUuid,

      assetNumber:
        requiredText(100)
          .optional(),

      assetType:
        requiredText(100)
          .optional(),

      name:
        requiredText(300)
          .optional(),

      manufacturer:
        optionalText(200),

      model:
        optionalText(200),

      serialNumber:
        optionalText(200),

      departmentId:
        optionalUuid,

      locationId:
        optionalUuid,

      purchaseDate:
        optionalDate,

      purchaseCost:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      warrantyExpiryDate:
        optionalDate,

      expectedLifeYears:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      status:
        requiredText(50)
          .optional(),

      criticality:
        optionalText(50),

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

export const searchAssetsSchema =
  z.object({
    facilityId:
      z.uuid().optional(),

    assetNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    assetType:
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

    manufacturer:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    serialNumber:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    departmentId:
      z.uuid().optional(),

    locationId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    criticality:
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

export type CreateAssetInput =
  z.infer<
    typeof createAssetSchema
  >;

export type UpdateAssetInput =
  z.infer<
    typeof updateAssetSchema
  >;

export type SearchAssetsInput =
  z.infer<
    typeof searchAssetsSchema
  >;