import { z } from 'zod';

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional()
  .nullable();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

const requiredText = (
  min: number,
  max: number
) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max);

export const specimenStatusSchema =
  z.enum([
    'pending',
    'collected',
    'received',
    'processing',
    'rejected',
    'processed',
  ]);

export const createSpecimenSchema =
  z
    .object({
      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      labOrderId:
        optionalUuid,

      accessionNumber:
        optionalText(100),

      specimenType:
        requiredText(1, 100),

      bodySite:
        optionalText(200),

      collectedByStaffId:
        optionalUuid,

      collectedAt:
        optionalDateTime,

      receivedByStaffId:
        optionalUuid,

      receivedAt:
        optionalDateTime,

      status:
        specimenStatusSchema.optional(),

      rejectionReason:
        optionalText(2000),

      containerType:
        optionalText(100),

      volume:
        optionalText(100),

      metadata:
        z
          .record(
            z.string(),
            z.unknown()
          )
          .optional(),
    })
    .superRefine((data, ctx) => {
      if (
        data.status === 'rejected' &&
        !data.rejectionReason
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['rejectionReason'],
          message:
            'rejectionReason is required when specimen status is rejected.',
        });
      }

      if (
        data.status !== undefined &&
        data.status !== 'rejected' &&
        data.rejectionReason
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['rejectionReason'],
          message:
            'rejectionReason can only be provided for rejected specimens.',
        });
      }

      if (
        data.collectedAt &&
        !data.collectedByStaffId
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['collectedByStaffId'],
          message:
            'collectedByStaffId is required when collectedAt is provided.',
        });
      }

      if (
        data.collectedByStaffId &&
        !data.collectedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['collectedAt'],
          message:
            'collectedAt is required when collectedByStaffId is provided.',
        });
      }

      if (
        data.receivedAt &&
        !data.receivedByStaffId
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['receivedByStaffId'],
          message:
            'receivedByStaffId is required when receivedAt is provided.',
        });
      }

      if (
        data.receivedByStaffId &&
        !data.receivedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['receivedAt'],
          message:
            'receivedAt is required when receivedByStaffId is provided.',
        });
      }
    });

export const updateSpecimenSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      labOrderId:
        optionalUuid,

      accessionNumber:
        optionalText(100),

      specimenType:
        requiredText(1, 100).optional(),

      bodySite:
        optionalText(200),

      collectedByStaffId:
        optionalUuid,

      collectedAt:
        optionalDateTime,

      receivedByStaffId:
        optionalUuid,

      receivedAt:
        optionalDateTime,

      status:
        specimenStatusSchema.optional(),

      rejectionReason:
        optionalText(2000),

      containerType:
        optionalText(100),

      volume:
        optionalText(100),

      metadata:
        z
          .record(
            z.string(),
            z.unknown()
          )
          .optional(),
    })
    .superRefine((data, ctx) => {
      if (
        data.status === 'rejected' &&
        !data.rejectionReason
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['rejectionReason'],
          message:
            'rejectionReason is required when specimen status is rejected.',
        });
      }

      if (
        data.status !== undefined &&
        data.status !== 'rejected' &&
        data.rejectionReason
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['rejectionReason'],
          message:
            'rejectionReason can only be provided for rejected specimens.',
        });
      }
    });

export const searchSpecimensSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    labOrderId:
      z.uuid().optional(),

    accessionNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    specimenType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    status:
      specimenStatusSchema.optional(),

    collectedByStaffId:
      z.uuid().optional(),

    receivedByStaffId:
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

export type CreateSpecimenInput =
  z.infer<
    typeof createSpecimenSchema
  >;

export type UpdateSpecimenInput =
  z.infer<
    typeof updateSpecimenSchema
  >;

export type SearchSpecimensInput =
  z.infer<
    typeof searchSpecimensSchema
  >;
