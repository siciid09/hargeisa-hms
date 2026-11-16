import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const clinicalNoteStatuses = [
  'draft',
  'preliminary',
  'final',
  'amended',
  'entered_in_error',
] as const;

export const clinicalNoteStatusSchema =
  z.enum(clinicalNoteStatuses);

export const createClinicalNoteSchema = z
  .object({
    patientId:
      uuidSchema,

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    authorStaffId:
      uuidSchema
        .nullable()
        .optional(),

    noteType:
      z
        .string()
        .trim()
        .min(1)
        .max(100),

    title:
      z
        .string()
        .trim()
        .max(255)
        .nullable()
        .optional(),

    body:
      z
        .string()
        .trim()
        .min(1)
        .max(50000),

    status:
      clinicalNoteStatusSchema
        .default('final'),

    signedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    signedBy:
      uuidSchema
        .nullable()
        .optional(),

    amendedFromNoteId:
      uuidSchema
        .nullable()
        .optional(),

    confidential:
      z
        .boolean()
        .default(false),

    metadata:
      metadataSchema
        .default({}),
  })
  .superRefine(
    (data, ctx) => {
      if (
        data.status === 'draft'
      ) {
        if (
          data.signedAt !== undefined &&
          data.signedAt !== null
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedAt'],
            message:
              'A draft clinical note cannot have signedAt.',
          });
        }

        if (
          data.signedBy !== undefined &&
          data.signedBy !== null
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedBy'],
            message:
              'A draft clinical note cannot have signedBy.',
          });
        }
      }

      if (
        data.signedAt !== undefined &&
        data.signedAt !== null &&
        (data.signedBy === undefined ||
          data.signedBy === null)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['signedBy'],
          message:
            'signedBy is required when signedAt is provided.',
        });
      }

      if (
        data.status === 'final' ||
        data.status === 'amended'
      ) {
        if (
          data.signedAt === undefined ||
          data.signedAt === null
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedAt'],
            message:
              'Final or amended notes must have signedAt.',
          });
        }

        if (
          data.signedBy === undefined ||
          data.signedBy === null
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedBy'],
            message:
              'Final or amended notes must have signedBy.',
          });
        }
      }

      if (
        data.status === 'amended' &&
        (data.amendedFromNoteId === undefined ||
          data.amendedFromNoteId === null)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['amendedFromNoteId'],
          message:
            'An amended note must reference the original note.',
        });
      }
    }
  );

export const updateClinicalNoteSchema = z
  .object({
    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    authorStaffId:
      uuidSchema
        .nullable()
        .optional(),

    noteType:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    title:
      z
        .string()
        .trim()
        .max(255)
        .nullable()
        .optional(),

    body:
      z
        .string()
        .trim()
        .min(1)
        .max(50000)
        .optional(),

    status:
      clinicalNoteStatusSchema
        .optional(),

    signedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    signedBy:
      uuidSchema
        .nullable()
        .optional(),

    amendedFromNoteId:
      uuidSchema
        .nullable()
        .optional(),

    confidential:
      z
        .boolean()
        .optional(),

    metadata:
      metadataSchema
        .optional(),
  })
  .superRefine(
    (data, ctx) => {
      if (
        data.signedAt !== undefined &&
        data.signedAt !== null &&
        (data.signedBy === undefined ||
          data.signedBy === null)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['signedBy'],
          message:
            'signedBy is required when signedAt is provided.',
        });
      }

      if (
        data.status === 'amended' &&
        (data.amendedFromNoteId === undefined ||
          data.amendedFromNoteId === null)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['amendedFromNoteId'],
          message:
            'An amended note must reference the original note.',
        });
      }

      if (
        data.status === 'final' ||
        data.status === 'amended'
      ) {
        if (
          data.signedAt === undefined ||
          data.signedAt === null
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedAt'],
            message:
              'Final or amended notes must have signedAt.',
          });
        }

        if (
          data.signedBy === undefined ||
          data.signedBy === null
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['signedBy'],
            message:
              'Final or amended notes must have signedBy.',
          });
        }
      }
    }
  );

export const clinicalNoteSearchSchema =
  z.object({
    patientId:
      uuidSchema
        .optional(),

    encounterId:
      uuidSchema
        .optional(),

    authorStaffId:
      uuidSchema
        .optional(),

    noteType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    status:
      clinicalNoteStatusSchema
        .optional(),

    confidential:
      z
        .union([
          z.boolean(),
          z
            .enum([
              'true',
              'false',
            ])
            .transform(
              (value) =>
                value === 'true'
            ),
        ])
        .optional(),

    q:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    page:
      z.coerce
        .number()
        .int()
        .min(1)
        .default(1),

    limit:
      z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(20),
  });