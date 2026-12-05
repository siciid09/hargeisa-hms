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

const optionalDateTime = z
  .string()
  .datetime({
    offset: true,
  })
  .optional()
  .nullable();

const optionalNonNegativeNumber = z
  .number()
  .nonnegative()
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createAnesthesiaRecoverySchema =
  z
    .object({
      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      authorStaffId:
        optionalUuid,

      title:
        optionalText(300),

      body:
        requiredText(30000),

      status:
        requiredText(50)
          .optional(),

      signedAt:
        optionalDateTime,

      signedBy:
        optionalUuid,

      amendedFromNoteId:
        optionalUuid,

      confidential:
        z.boolean().optional(),

      anesthesiaRecordId:
        optionalUuid,

      procedureId:
        optionalUuid,

      recoveryStatus:
        optionalText(100),

      recoveryPhase:
        optionalText(100),

      recoveryStart:
        optionalDateTime,

      recoveryEnd:
        optionalDateTime,

      recoveryLocation:
        optionalText(500),

      airwayStatus:
        optionalText(1000),

      breathingStatus:
        optionalText(1000),

      circulationStatus:
        optionalText(1000),

      consciousnessStatus:
        optionalText(1000),

      oxygenTherapy:
        optionalText(1000),

      oxygenSaturation:
        optionalNonNegativeNumber,

      oxygenSaturationUnit:
        optionalText(50),

      respiratoryRate:
        optionalNonNegativeNumber,

      respiratoryRateUnit:
        optionalText(50),

      heartRate:
        optionalNonNegativeNumber,

      heartRateUnit:
        optionalText(50),

      systolicBloodPressure:
        optionalNonNegativeNumber,

      diastolicBloodPressure:
        optionalNonNegativeNumber,

      bloodPressureUnit:
        optionalText(50),

      temperature:
        z
          .number()
          .optional()
          .nullable(),

      temperatureUnit:
        optionalText(50),

      painScore:
        z
          .number()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      sedationScore:
        z
          .number()
          .min(0)
          .optional()
          .nullable(),

      nauseaScore:
        z
          .number()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      neurologicalStatus:
        optionalText(3000),

      woundStatus:
        optionalText(2000),

      bleedingStatus:
        optionalText(2000),

      urineOutputMl:
        optionalNonNegativeNumber,

      fluidBalanceSummary:
        optionalText(4000),

      complications:
        optionalText(8000),

      interventions:
        optionalText(8000),

      responseToInterventions:
        optionalText(5000),

      recoveryCriteria:
        optionalText(5000),

      dischargeReadiness:
        optionalText(1000),

      disposition:
        optionalText(1000),

      handoverSummary:
        optionalText(5000),

      followUpPlan:
        optionalText(5000),

      specialInstructions:
        optionalText(5000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
      if (data.systolicBloodPressure != null && data.diastolicBloodPressure != null && data.systolicBloodPressure <= data.diastolicBloodPressure) ctx.addIssue({ code: 'custom', path: ['systolicBloodPressure'], message: 'Systolic blood pressure must be higher than diastolic.' });
        if (
          data.recoveryStart &&
          data.recoveryEnd
        ) {
          const start =
            new Date(
              data.recoveryStart
            ).getTime();

          const end =
            new Date(
              data.recoveryEnd
            ).getTime();

          if (end < start) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'recoveryEnd',
              ],
              message:
                'recoveryEnd must not be earlier than recoveryStart.',
            });
          }
        }

        if (
          data.status ===
            'signed' &&
          !data.signedAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedAt'],
            message:
              'signedAt is required when status is signed.',
          });
        }

        if (
          data.signedAt &&
          !data.signedBy
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedBy'],
            message:
              'signedBy is required when signedAt is provided.',
          });
        }

        if (
          data.recoveryStatus ===
            'completed' &&
          !data.disposition
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['disposition'],
            message:
              'disposition is required when recoveryStatus is completed.',
          });
        }
      }
    );

export const updateAnesthesiaRecoverySchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      authorStaffId:
        optionalUuid,

      title:
        optionalText(300),

      body:
        requiredText(30000)
          .optional(),

      status:
        requiredText(50)
          .optional(),

      signedAt:
        optionalDateTime,

      signedBy:
        optionalUuid,

      amendedFromNoteId:
        optionalUuid,

      confidential:
        z.boolean().optional(),

      anesthesiaRecordId:
        optionalUuid,

      procedureId:
        optionalUuid,

      recoveryStatus:
        optionalText(100),

      recoveryPhase:
        optionalText(100),

      recoveryStart:
        optionalDateTime,

      recoveryEnd:
        optionalDateTime,

      recoveryLocation:
        optionalText(500),

      airwayStatus:
        optionalText(1000),

      breathingStatus:
        optionalText(1000),

      circulationStatus:
        optionalText(1000),

      consciousnessStatus:
        optionalText(1000),

      oxygenTherapy:
        optionalText(1000),

      oxygenSaturation:
        optionalNonNegativeNumber,

      oxygenSaturationUnit:
        optionalText(50),

      respiratoryRate:
        optionalNonNegativeNumber,

      respiratoryRateUnit:
        optionalText(50),

      heartRate:
        optionalNonNegativeNumber,

      heartRateUnit:
        optionalText(50),

      systolicBloodPressure:
        optionalNonNegativeNumber,

      diastolicBloodPressure:
        optionalNonNegativeNumber,

      bloodPressureUnit:
        optionalText(50),

      temperature:
        z
          .number()
          .optional()
          .nullable(),

      temperatureUnit:
        optionalText(50),

      painScore:
        z
          .number()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      sedationScore:
        z
          .number()
          .min(0)
          .optional()
          .nullable(),

      nauseaScore:
        z
          .number()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      neurologicalStatus:
        optionalText(3000),

      woundStatus:
        optionalText(2000),

      bleedingStatus:
        optionalText(2000),

      urineOutputMl:
        optionalNonNegativeNumber,

      fluidBalanceSummary:
        optionalText(4000),

      complications:
        optionalText(8000),

      interventions:
        optionalText(8000),

      responseToInterventions:
        optionalText(5000),

      recoveryCriteria:
        optionalText(5000),

      dischargeReadiness:
        optionalText(1000),

      disposition:
        optionalText(1000),

      handoverSummary:
        optionalText(5000),

      followUpPlan:
        optionalText(5000),

      specialInstructions:
        optionalText(5000),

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
    )
    .superRefine(
      (data, ctx) => {
      if (data.systolicBloodPressure != null && data.diastolicBloodPressure != null && data.systolicBloodPressure <= data.diastolicBloodPressure) ctx.addIssue({ code: 'custom', path: ['systolicBloodPressure'], message: 'Systolic blood pressure must be higher than diastolic.' });
        if (
          data.recoveryStart &&
          data.recoveryEnd
        ) {
          const start =
            new Date(
              data.recoveryStart
            ).getTime();

          const end =
            new Date(
              data.recoveryEnd
            ).getTime();

          if (end < start) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'recoveryEnd',
              ],
              message:
                'recoveryEnd must not be earlier than recoveryStart.',
            });
          }
        }

        if (
          data.status ===
            'signed' &&
          !data.signedAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedAt'],
            message:
              'signedAt is required when status is signed.',
          });
        }

        if (
          data.signedAt &&
          !data.signedBy
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedBy'],
            message:
              'signedBy is required when signedAt is provided.',
          });
        }
      }
    );

export const searchAnesthesiaRecoveriesSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    anesthesiaRecordId:
      z.uuid().optional(),

    procedureId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    authorStaffId:
      z.uuid().optional(),

    recoveryStatus:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    recoveryPhase:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    recoveryLocation:
      z
        .string()
        .trim()
        .max(500)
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

export type CreateAnesthesiaRecoveryInput =
  z.infer<
    typeof createAnesthesiaRecoverySchema
  >;

export type UpdateAnesthesiaRecoveryInput =
  z.infer<
    typeof updateAnesthesiaRecoverySchema
  >;

export type SearchAnesthesiaRecoveriesInput =
  z.infer<
    typeof searchAnesthesiaRecoveriesSchema
  >;