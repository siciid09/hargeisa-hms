import { z } from 'zod';
import { donorAgeProblem, donorPhoneProblem } from '@/lib/blood-donor';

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

const optionalDate = z
  .string()
  .date()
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

export const createBloodDonorSchema =
  z.object({
    donorNumber:
      requiredText(100),

    fullName:
      requiredText(300),

    sexAtBirth:
      optionalText(50),

    dateOfBirth:
      optionalDate,

    bloodGroup:
      optionalText(20),

    rhesusFactor:
      optionalText(20),

    phone:
      optionalText(100),

    address:
      optionalText(1000),

    eligibilityStatus:
      optionalText(100),

    lastDonationAt:
      optionalDateTime,

    metadata:
      metadataSchema.optional(),
  }).superRefine((value, ctx) => {
    const age = donorAgeProblem(value.dateOfBirth); if (age) ctx.addIssue({ code: 'custom', path: ['dateOfBirth'], message: age });
    if (!['male', 'female'].includes(String(value.sexAtBirth ?? ''))) ctx.addIssue({ code: 'custom', path: ['sexAtBirth'], message: 'Choose the sex at birth: it decides the haemoglobin limits and eligibility.' }); // note 93
    const phone = donorPhoneProblem(value.phone); if (phone) ctx.addIssue({ code: 'custom', path: ['phone'], message: phone });
  });

export const updateBloodDonorSchema =
  z
    .object({
      donorNumber:
        requiredText(100).optional(),

      fullName:
        requiredText(300).optional(),

      sexAtBirth:
        optionalText(50),

      dateOfBirth:
        optionalDate,

      bloodGroup:
        optionalText(20),

      rhesusFactor:
        optionalText(20),

      phone:
        optionalText(100),

      address:
        optionalText(1000),

      eligibilityStatus:
        optionalText(100),

      lastDonationAt:
        optionalDateTime,

      metadata:
        metadataSchema.optional(),
    })
    .superRefine((value, ctx) => {
      const age = value.dateOfBirth ? donorAgeProblem(value.dateOfBirth) : null; if (age) ctx.addIssue({ code: 'custom', path: ['dateOfBirth'], message: age });
      const phone = donorPhoneProblem(value.phone); if (phone) ctx.addIssue({ code: 'custom', path: ['phone'], message: phone });
    })
    .refine(
      (value) =>
        Object.keys(value).length > 0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchBloodDonorsSchema =
  z.object({
    donorNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    fullName:
      z
        .string()
        .trim()
        .max(300)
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

    eligibilityStatus:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    phone:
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

export type CreateBloodDonorInput =
  z.infer<
    typeof createBloodDonorSchema
  >;

export type UpdateBloodDonorInput =
  z.infer<
    typeof updateBloodDonorSchema
  >;

export type SearchBloodDonorsInput =
  z.infer<
    typeof searchBloodDonorsSchema
  >;