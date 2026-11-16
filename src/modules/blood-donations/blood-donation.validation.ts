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

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional();

export const createBloodDonationSchema =
  z.object({
    donorId:
      z.uuid(),

    facilityId:
      z.uuid(),

    donationNumber:
      requiredText(100),

    donationType:
      optionalText(100),

    collectedAt:
      optionalDateTime,

    collectedByStaffId:
      z
        .uuid()
        .optional()
        .nullable(),

    volumeMl:
      z
        .number()
        .positive()
        .optional()
        .nullable(),

    screeningStatus:
      optionalText(100),

    notes:
      optionalText(4000),
  });

export const updateBloodDonationSchema =
  z
    .object({
      donorId:
        z.uuid().optional(),

      facilityId:
        z.uuid().optional(),

      donationNumber:
        requiredText(100).optional(),

      donationType:
        optionalText(100),

      collectedAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      collectedByStaffId:
        z
          .uuid()
          .optional()
          .nullable(),

      volumeMl:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      screeningStatus:
        optionalText(100),

      notes:
        optionalText(4000),
    })
    .refine(
      (value) =>
        Object.keys(value).length > 0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchBloodDonationsSchema =
  z.object({
    donorId:
      z.uuid().optional(),

    facilityId:
      z.uuid().optional(),

    donationNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    donationType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    collectedByStaffId:
      z.uuid().optional(),

    screeningStatus:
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

export type CreateBloodDonationInput =
  z.infer<
    typeof createBloodDonationSchema
  >;

export type UpdateBloodDonationInput =
  z.infer<
    typeof updateBloodDonationSchema
  >;

export type SearchBloodDonationsInput =
  z.infer<
    typeof searchBloodDonationsSchema
  >;