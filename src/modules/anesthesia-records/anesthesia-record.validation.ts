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

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

const anestheticAgentsSchema =
  z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(200)
    )
    .max(100)
    .optional()
    .nullable();

export const createAnesthesiaRecordSchema =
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

      procedureId:
        optionalUuid,

      assessmentId:
        optionalUuid,

      recordStatus:
        optionalText(100),

      anesthesiaType:
        optionalText(100),

      anesthesiaStart:
        optionalDateTime,

      anesthesiaEnd:
        optionalDateTime,

      inductionTime:
        optionalDateTime,

      airwayManagement:
        optionalText(2000),

      airwayDevice:
        optionalText(500),

      airwayNotes:
        optionalText(3000),

      ventilationMethod:
        optionalText(1000),

      oxygenMethod:
        optionalText(1000),

      monitoringSummary:
        optionalText(5000),

      hemodynamicSummary:
        optionalText(5000),

      fluidSummary:
        optionalText(5000),

      bloodProductSummary:
        optionalText(5000),

      estimatedBloodLossMl:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      urineOutputMl:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      medicationsSummary:
        optionalText(5000),

      anestheticAgents:
        anestheticAgentsSchema,

      analgesiaSummary:
        optionalText(3000),

      muscleRelaxantUsed:
        optionalText(500),

      reversalAgent:
        optionalText(500),

      regionalBlock:
        optionalText(3000),

      complications:
        optionalText(8000),

      intraoperativeEvents:
        optionalText(8000),

      patientConditionAtEnd:
        optionalText(3000),

      disposition:
        optionalText(1000),

      recoveryPlan:
        optionalText(5000),

      postoperativeDestination:
        optionalText(1000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.anesthesiaStart &&
          data.anesthesiaEnd
        ) {
          const start =
            new Date(
              data.anesthesiaStart
            ).getTime();

          const end =
            new Date(
              data.anesthesiaEnd
            ).getTime();

          if (end < start) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'anesthesiaEnd',
              ],
              message:
                'anesthesiaEnd must not be earlier than anesthesiaStart.',
            });
          }
        }

        if (
          data.status === 'signed' &&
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

export const updateAnesthesiaRecordSchema =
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

      procedureId:
        optionalUuid,

      assessmentId:
        optionalUuid,

      recordStatus:
        optionalText(100),

      anesthesiaType:
        optionalText(100),

      anesthesiaStart:
        optionalDateTime,

      anesthesiaEnd:
        optionalDateTime,

      inductionTime:
        optionalDateTime,

      airwayManagement:
        optionalText(2000),

      airwayDevice:
        optionalText(500),

      airwayNotes:
        optionalText(3000),

      ventilationMethod:
        optionalText(1000),

      oxygenMethod:
        optionalText(1000),

      monitoringSummary:
        optionalText(5000),

      hemodynamicSummary:
        optionalText(5000),

      fluidSummary:
        optionalText(5000),

      bloodProductSummary:
        optionalText(5000),

      estimatedBloodLossMl:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      urineOutputMl:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      medicationsSummary:
        optionalText(5000),

      anestheticAgents:
        anestheticAgentsSchema,

      analgesiaSummary:
        optionalText(3000),

      muscleRelaxantUsed:
        optionalText(500),

      reversalAgent:
        optionalText(500),

      regionalBlock:
        optionalText(3000),

      complications:
        optionalText(8000),

      intraoperativeEvents:
        optionalText(8000),

      patientConditionAtEnd:
        optionalText(3000),

      disposition:
        optionalText(1000),

      recoveryPlan:
        optionalText(5000),

      postoperativeDestination:
        optionalText(1000),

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
        if (
          data.anesthesiaStart &&
          data.anesthesiaEnd
        ) {
          const start =
            new Date(
              data.anesthesiaStart
            ).getTime();

          const end =
            new Date(
              data.anesthesiaEnd
            ).getTime();

          if (end < start) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'anesthesiaEnd',
              ],
              message:
                'anesthesiaEnd must not be earlier than anesthesiaStart.',
            });
          }
        }

        if (
          data.status === 'signed' &&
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

export const searchAnesthesiaRecordsSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    procedureId:
      z.uuid().optional(),

    assessmentId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    authorStaffId:
      z.uuid().optional(),

    recordStatus:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    anesthesiaType:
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

export type CreateAnesthesiaRecordInput =
  z.infer<
    typeof createAnesthesiaRecordSchema
  >;

export type UpdateAnesthesiaRecordInput =
  z.infer<
    typeof updateAnesthesiaRecordSchema
  >;

export type SearchAnesthesiaRecordsInput =
  z.infer<
    typeof searchAnesthesiaRecordsSchema
  >;