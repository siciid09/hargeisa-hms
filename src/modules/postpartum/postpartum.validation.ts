import { z } from 'zod';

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

const dateTime = z
  .string()
  .datetime({
    offset: true,
  });

const optionalDateTime =
  dateTime
    .optional()
    .nullable();

const optionalNumber = z
  .number()
  .finite()
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createPostpartumSchema =
  z
    .object({
      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      antenatalId:
        optionalUuid,

      laborId:
        optionalUuid,

      deliveryId:
        optionalUuid,

      postpartumNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100),

      assessedAt:
        dateTime,

      postpartumDay:
        z
          .number()
          .int()
          .min(0)
          .optional()
          .nullable(),

      assessedByStaffId:
        optionalUuid,

      maternalCondition:
        optionalText(5000),

      bloodPressureSystolic:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      bloodPressureDiastolic:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      pulse:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      temperature:
        optionalNumber,

      respiratoryRate:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      painScore:
        z
          .number()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      bleedingStatus:
        optionalText(1000),

      lochiaStatus:
        optionalText(1000),

      uterineInvolution:
        optionalText(1000),

      perinealStatus:
        optionalText(3000),

      cesareanWoundStatus:
        optionalText(3000),

      breastStatus:
        optionalText(3000),

      breastfeedingStatus:
        optionalText(1000),

      bladderStatus:
        optionalText(1000),

      bowelStatus:
        optionalText(1000),

      mobilityStatus:
        optionalText(1000),

      emotionalStatus:
        optionalText(2000),

      depressionScreening:
        optionalText(2000),

      contraceptionCounseling:
        optionalText(5000),

      dischargeMedications:
        optionalText(10000),

      dischargeInstructions:
        optionalText(10000),

      dangerSignsEducation:
        optionalText(10000),

      newbornCareEducation:
        optionalText(10000),

      followUpPlan:
        optionalText(10000),

      dischargeCriteria:
        optionalText(10000),

      dischargeAt:
        optionalDateTime,

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      complications:
        optionalText(10000),

      notes:
        optionalText(10000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
      if (data.bloodPressureSystolic != null && data.bloodPressureDiastolic != null && data.bloodPressureSystolic <= data.bloodPressureDiastolic) ctx.addIssue({ code: 'custom', path: ['bloodPressureSystolic'], message: 'Systolic blood pressure must be higher than diastolic.' });
        if (
          data.bloodPressureSystolic !==
            undefined &&
          data.bloodPressureDiastolic ===
            undefined
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'bloodPressureDiastolic',
            ],
            message:
              'Diastolic blood pressure is required when systolic is provided.',
          });
        }

        if (
          data.bloodPressureDiastolic !==
            undefined &&
          data.bloodPressureSystolic ===
            undefined
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'bloodPressureSystolic',
            ],
            message:
              'Systolic blood pressure is required when diastolic is provided.',
          });
        }

        if (
          data.dischargeAt
        ) {
          const assessed =
            new Date(
              data.assessedAt
            ).getTime();

          const discharge =
            new Date(
              data.dischargeAt
            ).getTime();

          if (
            discharge <
            assessed
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'dischargeAt',
              ],
              message:
                'dischargeAt cannot be earlier than assessedAt.',
            });
          }
        }
      }
    );

export const updatePostpartumSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      antenatalId:
        optionalUuid,

      laborId:
        optionalUuid,

      deliveryId:
        optionalUuid,

      postpartumNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      assessedAt:
        dateTime.optional(),

      postpartumDay:
        z
          .number()
          .int()
          .min(0)
          .optional()
          .nullable(),

      assessedByStaffId:
        optionalUuid,

      maternalCondition:
        optionalText(5000),

      bloodPressureSystolic:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      bloodPressureDiastolic:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      pulse:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      temperature:
        optionalNumber,

      respiratoryRate:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      painScore:
        z
          .number()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      bleedingStatus:
        optionalText(1000),

      lochiaStatus:
        optionalText(1000),

      uterineInvolution:
        optionalText(1000),

      perinealStatus:
        optionalText(3000),

      cesareanWoundStatus:
        optionalText(3000),

      breastStatus:
        optionalText(3000),

      breastfeedingStatus:
        optionalText(1000),

      bladderStatus:
        optionalText(1000),

      bowelStatus:
        optionalText(1000),

      mobilityStatus:
        optionalText(1000),

      emotionalStatus:
        optionalText(2000),

      depressionScreening:
        optionalText(2000),

      contraceptionCounseling:
        optionalText(5000),

      dischargeMedications:
        optionalText(10000),

      dischargeInstructions:
        optionalText(10000),

      dangerSignsEducation:
        optionalText(10000),

      newbornCareEducation:
        optionalText(10000),

      followUpPlan:
        optionalText(10000),

      dischargeCriteria:
        optionalText(10000),

      dischargeAt:
        optionalDateTime,

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      complications:
        optionalText(10000),

      notes:
        optionalText(10000),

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

export const searchPostpartumSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    antenatalId:
      z.uuid().optional(),

    laborId:
      z.uuid().optional(),

    deliveryId:
      z.uuid().optional(),

    postpartumNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    postpartumDay:
      z.coerce
        .number()
        .int()
        .min(0)
        .optional(),

    assessedByStaffId:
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

export type CreatePostpartumInput =
  z.infer<
    typeof createPostpartumSchema
  >;

export type UpdatePostpartumInput =
  z.infer<
    typeof updatePostpartumSchema
  >;

export type SearchPostpartumInput =
  z.infer<
    typeof searchPostpartumSchema
  >;