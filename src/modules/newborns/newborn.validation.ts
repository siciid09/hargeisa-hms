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

const positiveNumber =
  z
    .number()
    .finite()
    .positive()
    .optional()
    .nullable();

const nonNegativeNumber =
  z
    .number()
    .finite()
    .nonnegative()
    .optional()
    .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

/**
 * ============================================================
 * CREATE NEWBORN
 * ============================================================
 *
 * antenatalId is accepted here only for validating the
 * maternity chain:
 *
 * Antenatal -> Labor -> Delivery -> Newborn
 *
 * It is NOT stored directly in newborn_records because that
 * table does not contain an antenatal_id column.
 */
export const createNewbornSchema =
  z
    .object({
      motherPatientId:
        z.uuid(),

      newbornPatientId:
        optionalUuid,

      encounterId:
        optionalUuid,

      antenatalId:
        optionalUuid,

      deliveryId:
        optionalUuid,

      laborId:
        optionalUuid,

      newbornNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100),

      birthOrder:
        z
          .number()
          .int()
          .min(1)
          .optional()
          .nullable(),

      sexAtBirth:
        optionalText(50),

      birthAt:
        dateTime,

      gestationalAgeWeeks:
        z
          .number()
          .finite()
          .min(0)
          .max(45)
          .optional()
          .nullable(),

      gestationalAgeDays:
        z
          .number()
          .int()
          .min(0)
          .max(6)
          .optional()
          .nullable(),

      birthWeightG:
        positiveNumber,

      birthLengthCm:
        positiveNumber,

      headCircumferenceCm:
        positiveNumber,

      apgar1Minute:
        z
          .number()
          .int()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      apgar5Minute:
        z
          .number()
          .int()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      apgar10Minute:
        z
          .number()
          .int()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      presentation:
        optionalText(200),

      deliveryMode:
        optionalText(200),

      resuscitationRequired:
        z
          .boolean()
          .optional(),

      resuscitationSummary:
        optionalText(10000),

      respiratoryStatus:
        optionalText(3000),

      cardiovascularStatus:
        optionalText(3000),

      neurologicalStatus:
        optionalText(3000),

      temperature:
        positiveNumber,

      heartRate:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      respiratoryRate:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      oxygenSaturation:
        z
          .number()
          .finite()
          .min(0)
          .max(100)
          .optional()
          .nullable(),

      feedingMethod:
        optionalText(500),

      feedingStatus:
        optionalText(2000),

      glucoseMmolL:
        nonNegativeNumber,

      vitaminKGiven:
        z
          .boolean()
          .optional()
          .nullable(),

      eyeProphylaxisGiven:
        z
          .boolean()
          .optional()
          .nullable(),

      immunizationsGiven:
        optionalText(5000),

      congenitalAnomalies:
        optionalText(10000),

      birthInjuries:
        optionalText(10000),

      infectionRisk:
        optionalText(3000),

      maternalComplications:
        optionalText(10000),

      newbornCondition:
        optionalText(5000),

      nicuRequired:
        z
          .boolean()
          .optional(),

      nicuReason:
        optionalText(5000),

      newbornLocationId:
        optionalUuid,

      attendingStaffId:
        optionalUuid,

      pediatricStaffId:
        optionalUuid,

      dischargeAt:
        optionalDateTime,

      dischargeDestination:
        optionalText(500),

      dischargeInstructions:
        optionalText(10000),

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      notes:
        optionalText(10000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        /**
         * Resuscitation
         */
        if (
          data.resuscitationRequired ===
            true &&
          !data.resuscitationSummary
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'resuscitationSummary',
            ],
            message:
              'resuscitationSummary is required when resuscitationRequired is true.',
          });
        }

        /**
         * NICU
         */
        if (
          data.nicuRequired ===
            true &&
          !data.nicuReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'nicuReason',
            ],
            message:
              'nicuReason is required when nicuRequired is true.',
          });
        }

        /**
         * Discharge cannot be before birth.
         */
        if (
          data.dischargeAt
        ) {
          const birth =
            new Date(
              data.birthAt
            ).getTime();

          const discharge =
            new Date(
              data.dischargeAt
            ).getTime();

          if (
            discharge <
            birth
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'dischargeAt',
              ],
              message:
                'dischargeAt cannot be earlier than birthAt.',
            });
          }
        }
      }
    );

/**
 * ============================================================
 * UPDATE NEWBORN
 * ============================================================
 *
 * IMPORTANT:
 * No antenatalId here because newborn_records has no
 * antenatal_id column and the update path should only update
 * fields that actually belong to the newborn record.
 */
export const updateNewbornSchema =
  z
    .object({
      motherPatientId:
        z.uuid().optional(),

      newbornPatientId:
        optionalUuid,

      encounterId:
        optionalUuid,

      deliveryId:
        optionalUuid,

      laborId:
        optionalUuid,

      newbornNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      birthOrder:
        z
          .number()
          .int()
          .min(1)
          .optional()
          .nullable(),

      sexAtBirth:
        optionalText(50),

      birthAt:
        dateTime.optional(),

      gestationalAgeWeeks:
        z
          .number()
          .finite()
          .min(0)
          .max(45)
          .optional()
          .nullable(),

      gestationalAgeDays:
        z
          .number()
          .int()
          .min(0)
          .max(6)
          .optional()
          .nullable(),

      birthWeightG:
        positiveNumber,

      birthLengthCm:
        positiveNumber,

      headCircumferenceCm:
        positiveNumber,

      apgar1Minute:
        z
          .number()
          .int()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      apgar5Minute:
        z
          .number()
          .int()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      apgar10Minute:
        z
          .number()
          .int()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      presentation:
        optionalText(200),

      deliveryMode:
        optionalText(200),

      resuscitationRequired:
        z
          .boolean()
          .optional(),

      resuscitationSummary:
        optionalText(10000),

      respiratoryStatus:
        optionalText(3000),

      cardiovascularStatus:
        optionalText(3000),

      neurologicalStatus:
        optionalText(3000),

      temperature:
        positiveNumber,

      heartRate:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      respiratoryRate:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      oxygenSaturation:
        z
          .number()
          .finite()
          .min(0)
          .max(100)
          .optional()
          .nullable(),

      feedingMethod:
        optionalText(500),

      feedingStatus:
        optionalText(2000),

      glucoseMmolL:
        nonNegativeNumber,

      vitaminKGiven:
        z
          .boolean()
          .optional()
          .nullable(),

      eyeProphylaxisGiven:
        z
          .boolean()
          .optional()
          .nullable(),

      immunizationsGiven:
        optionalText(5000),

      congenitalAnomalies:
        optionalText(10000),

      birthInjuries:
        optionalText(10000),

      infectionRisk:
        optionalText(3000),

      maternalComplications:
        optionalText(10000),

      newbornCondition:
        optionalText(5000),

      nicuRequired:
        z
          .boolean()
          .optional(),

      nicuReason:
        optionalText(5000),

      newbornLocationId:
        optionalUuid,

      attendingStaffId:
        optionalUuid,

      pediatricStaffId:
        optionalUuid,

      dischargeAt:
        optionalDateTime,

      dischargeDestination:
        optionalText(500),

      dischargeInstructions:
        optionalText(10000),

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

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

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export const searchNewbornSchema =
  z.object({
    motherPatientId:
      z.uuid().optional(),

    newbornPatientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    deliveryId:
      z.uuid().optional(),

    laborId:
      z.uuid().optional(),

    newbornNumber:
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

    sexAtBirth:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    nicuRequired:
      z
        .enum([
          'true',
          'false',
        ])
        .transform(
          (value) =>
            value === 'true'
        )
        .optional(),

    attendingStaffId:
      z.uuid().optional(),

    pediatricStaffId:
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

/**
 * ============================================================
 * INFERRED TYPES
 * ============================================================
 */

export type CreateNewbornInput =
  z.infer<
    typeof createNewbornSchema
  >;

export type UpdateNewbornInput =
  z.infer<
    typeof updateNewbornSchema
  >;

export type SearchNewbornInput =
  z.infer<
    typeof searchNewbornSchema
  >;