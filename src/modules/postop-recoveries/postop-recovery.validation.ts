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

export const createPostopRecoverySchema =
  z.object({
    patientId:
      z.uuid(),

    encounterId:
      optionalUuid,

    authorStaffId:
      optionalUuid,

    title:
      optionalText(300),

    body:
      requiredText(20000),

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

    recoveryStatus:
      optionalText(100),

    recoveryPhase:
      optionalText(100),

    airwayStatus:
      optionalText(500),

    breathingStatus:
      optionalText(500),

    circulationStatus:
      optionalText(500),

    consciousnessStatus:
      optionalText(500),

    painScore:
      z
        .number()
        .min(0)
        .max(10)
        .optional()
        .nullable(),

    nauseaVomiting:
      optionalText(500),

    woundStatus:
      optionalText(1000),

    bleedingStatus:
      optionalText(1000),

    oxygenTherapy:
      optionalText(1000),

    vitalSignsSummary:
      optionalText(2000),

    recoveryLocation:
      optionalText(500),

    complications:
      optionalText(5000),

    postOpDiagnosis:
      optionalText(5000),

    immediatePlan:
      optionalText(5000),

    followUpPlan:
      optionalText(5000),

    metadata:
      metadataSchema.optional(),
  }).superRefine(
    (data, ctx) => {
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

      if (
        data.recoveryStatus === 'completed' &&
        !data.body
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['body'],
          message:
            'body is required for a completed recovery assessment.',
        });
      }
    }
  );

export const updatePostopRecoverySchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      optionalUuid,

    authorStaffId:
      optionalUuid,

    title:
      optionalText(300),

    body:
      requiredText(20000)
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

    recoveryStatus:
      optionalText(100),

    recoveryPhase:
      optionalText(100),

    airwayStatus:
      optionalText(500),

    breathingStatus:
      optionalText(500),

    circulationStatus:
      optionalText(500),

    consciousnessStatus:
      optionalText(500),

    painScore:
      z
        .number()
        .min(0)
        .max(10)
        .optional()
        .nullable(),

    nauseaVomiting:
      optionalText(500),

    woundStatus:
      optionalText(1000),

    bleedingStatus:
      optionalText(1000),

    oxygenTherapy:
      optionalText(1000),

    vitalSignsSummary:
      optionalText(2000),

    recoveryLocation:
      optionalText(500),

    complications:
      optionalText(5000),

    postOpDiagnosis:
      optionalText(5000),

    immediatePlan:
      optionalText(5000),

    followUpPlan:
      optionalText(5000),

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
  )
  .superRefine(
    (data, ctx) => {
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

export const searchPostopRecoveriesSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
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

export type CreatePostopRecoveryInput =
  z.infer<
    typeof createPostopRecoverySchema
  >;

export type UpdatePostopRecoveryInput =
  z.infer<
    typeof updatePostopRecoverySchema
  >;

export type SearchPostopRecoveriesInput =
  z.infer<
    typeof searchPostopRecoveriesSchema
  >;