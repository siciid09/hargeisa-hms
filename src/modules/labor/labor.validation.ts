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
  dateTime.optional().nullable();

const optionalNumber = z
  .number()
  .finite()
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createLaborSchema = z
  .object({
    patientId:
      z.uuid(),

    encounterId:
      optionalUuid,

    antenatalId:
      optionalUuid,

    laborNumber:
      z
        .string()
        .trim()
        .min(1)
        .max(100),

    admittedAt:
      dateTime,

    onsetType:
      optionalText(100),

    admissionSource:
      optionalText(200),

    gestationalAgeWeeks:
      z
        .number()
        .min(0)
        .max(45)
        .optional()
        .nullable(),

    cervicalDilationCm:
      z
        .number()
        .min(0)
        .max(10)
        .optional()
        .nullable(),

    cervicalEffacementPercent:
      z
        .number()
        .min(0)
        .max(100)
        .optional()
        .nullable(),

    station:
      optionalText(100),

    fetalPresentation:
      optionalText(200),

    fetalPosition:
      optionalText(200),

    membraneStatus:
      optionalText(200),

    ruptureOfMembranesAt:
      optionalDateTime,

    ruptureOfMembranesType:
      optionalText(200),

    contractionsFrequency:
      optionalText(200),

    contractionsDuration:
      optionalText(200),

    contractionsStrength:
      optionalText(200),

    fetalHeartRate:
      z
        .number()
        .positive()
        .optional()
        .nullable(),

    maternalBpSystolic:
      z
        .number()
        .positive()
        .optional()
        .nullable(),

    maternalBpDiastolic:
      z
        .number()
        .positive()
        .optional()
        .nullable(),

    maternalTemperature:
      optionalNumber,

    maternalPulse:
      z
        .number()
        .positive()
        .optional()
        .nullable(),

    maternalRespiratoryRate:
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

    oxytocinUsed:
      z
        .boolean()
        .optional(),

    oxytocinDetails:
      optionalText(3000),

    epiduralUsed:
      z
        .boolean()
        .optional(),

    analgesiaGiven:
      optionalText(3000),

    fetalMonitoring:
      optionalText(5000),

    laborProgressSummary:
      optionalText(10000),

    complications:
      optionalText(10000),

    laborPlan:
      optionalText(10000),

    expectedDeliveryMode:
      optionalText(200),

    actualDeliveryMode:
      optionalText(200),

    deliveredAt:
      optionalDateTime,

    status:
      z
        .string()
        .trim()
        .min(1)
        .max(50)
        .optional(),

    attendingStaffId:
      optionalUuid,

    notes:
      optionalText(10000),

    metadata:
      metadataSchema.optional(),
  })
  .superRefine(
    (data, ctx) => {
      if (data.maternalBpSystolic != null && data.maternalBpDiastolic != null && data.maternalBpSystolic <= data.maternalBpDiastolic) ctx.addIssue({ code: 'custom', path: ['maternalBpSystolic'], message: 'Systolic blood pressure must be higher than diastolic.' });
      if (
        data.maternalBpSystolic !==
          undefined &&
        data.maternalBpDiastolic ===
          undefined
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'maternalBpDiastolic',
          ],
          message:
            'Maternal diastolic blood pressure is required when systolic is provided.',
        });
      }

      if (
        data.maternalBpDiastolic !==
          undefined &&
        data.maternalBpSystolic ===
          undefined
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'maternalBpSystolic',
          ],
          message:
            'Maternal systolic blood pressure is required when diastolic is provided.',
        });
      }

      if (
        data.ruptureOfMembranesAt
      ) {
        const rupture =
          new Date(
            data.ruptureOfMembranesAt
          ).getTime();

        const admitted =
          new Date(
            data.admittedAt
          ).getTime();

        if (
          rupture <
          admitted
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'ruptureOfMembranesAt',
            ],
            message:
              'Rupture of membranes cannot be earlier than admission.',
          });
        }
      }

      if (
        data.deliveredAt
      ) {
        const delivered =
          new Date(
            data.deliveredAt
          ).getTime();

        const admitted =
          new Date(
            data.admittedAt
          ).getTime();

        if (
          delivered <
          admitted
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'deliveredAt',
            ],
            message:
              'deliveredAt cannot be earlier than admittedAt.',
          });
        }
      }

      if (
        data.oxytocinUsed ===
          true &&
        !data.oxytocinDetails
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'oxytocinDetails',
          ],
          message:
            'oxytocinDetails is required when oxytocinUsed is true.',
        });
      }

      if (
        data.epiduralUsed ===
          true &&
        !data.analgesiaGiven
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'analgesiaGiven',
          ],
          message:
            'analgesiaGiven is required when epiduralUsed is true.',
        });
      }
    }
  );

export const updateLaborSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      antenatalId:
        optionalUuid,

      laborNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      admittedAt:
        dateTime.optional(),

      onsetType:
        optionalText(100),

      admissionSource:
        optionalText(200),

      gestationalAgeWeeks:
        z
          .number()
          .min(0)
          .max(45)
          .optional()
          .nullable(),

      cervicalDilationCm:
        z
          .number()
          .min(0)
          .max(10)
          .optional()
          .nullable(),

      cervicalEffacementPercent:
        z
          .number()
          .min(0)
          .max(100)
          .optional()
          .nullable(),

      station:
        optionalText(100),

      fetalPresentation:
        optionalText(200),

      fetalPosition:
        optionalText(200),

      membraneStatus:
        optionalText(200),

      ruptureOfMembranesAt:
        optionalDateTime,

      ruptureOfMembranesType:
        optionalText(200),

      contractionsFrequency:
        optionalText(200),

      contractionsDuration:
        optionalText(200),

      contractionsStrength:
        optionalText(200),

      fetalHeartRate:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      maternalBpSystolic:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      maternalBpDiastolic:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      maternalTemperature:
        optionalNumber,

      maternalPulse:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      maternalRespiratoryRate:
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

      oxytocinUsed:
        z.boolean().optional(),

      oxytocinDetails:
        optionalText(3000),

      epiduralUsed:
        z.boolean().optional(),

      analgesiaGiven:
        optionalText(3000),

      fetalMonitoring:
        optionalText(5000),

      laborProgressSummary:
        optionalText(10000),

      complications:
        optionalText(10000),

      laborPlan:
        optionalText(10000),

      expectedDeliveryMode:
        optionalText(200),

      actualDeliveryMode:
        optionalText(200),

      deliveredAt:
        optionalDateTime,

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      attendingStaffId:
        optionalUuid,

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

export const searchLaborSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    antenatalId:
      z.uuid().optional(),

    laborNumber:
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

    admissionSource:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    onsetType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    attendingStaffId:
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

export type CreateLaborInput =
  z.infer<
    typeof createLaborSchema
  >;

export type UpdateLaborInput =
  z.infer<
    typeof updateLaborSchema
  >;

export type SearchLaborInput =
  z.infer<
    typeof searchLaborSchema
  >;