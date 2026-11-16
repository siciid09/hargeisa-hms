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

const optionalText = (
  max: number
) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

export const createLabResultSchema =
  z
    .object({
      labOrderId:
        z.uuid(),

      labOrderItemId:
        z.uuid().optional(),

      specimenId:
        optionalUuid,

      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      resultStatus: z.enum(['draft', 'preliminary']).optional(),

      resultText:
        optionalText(10000),

      conclusion:
        optionalText(10000),

      performedByStaffId:
        optionalUuid,

      verifiedByStaffId:
        optionalUuid,

      resultedAt:
        optionalDateTime,

      verifiedAt:
        optionalDateTime,

      criticalResult:
        z.boolean().optional(),

      criticalNotifiedAt:
        optionalDateTime,

      criticalNotifiedToStaffId:
        optionalUuid,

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
        data.criticalNotifiedAt &&
        !data.criticalResult
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'criticalNotifiedAt',
          ],
          message:
            'criticalNotifiedAt can only be provided when criticalResult is true.',
        });
      }

      if (
        data.criticalNotifiedToStaffId &&
        !data.criticalResult
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'criticalNotifiedToStaffId',
          ],
          message:
            'criticalNotifiedToStaffId can only be provided when criticalResult is true.',
        });
      }

      if (
        data.criticalNotifiedAt &&
        !data.criticalNotifiedToStaffId
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'criticalNotifiedToStaffId',
          ],
          message:
            'criticalNotifiedToStaffId is required when criticalNotifiedAt is provided.',
        });
      }

      if (
        data.criticalNotifiedToStaffId &&
        !data.criticalNotifiedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'criticalNotifiedAt',
          ],
          message:
            'criticalNotifiedAt is required when criticalNotifiedToStaffId is provided.',
        });
      }

      if (
        data.verifiedAt &&
        !data.verifiedByStaffId
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'verifiedByStaffId',
          ],
          message:
            'verifiedByStaffId is required when verifiedAt is provided.',
        });
      }

      if (
        data.verifiedByStaffId &&
        !data.verifiedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'verifiedAt',
          ],
          message:
            'verifiedAt is required when verifiedByStaffId is provided.',
        });
      }
    });

export const updateLabResultSchema =
  z
    .object({
      labOrderId:
        z.uuid().optional(),

      specimenId:
        optionalUuid,

      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      resultStatus: z.enum(['draft', 'preliminary', 'final', 'corrected', 'cancelled']).optional(),

      resultText:
        optionalText(10000),

      conclusion:
        optionalText(10000),

      performedByStaffId:
        optionalUuid,

      verifiedByStaffId:
        optionalUuid,

      resultedAt:
        optionalDateTime,

      verifiedAt:
        optionalDateTime,

      criticalResult:
        z.boolean().optional(),

      criticalNotifiedAt:
        optionalDateTime,

      criticalNotifiedToStaffId:
        optionalUuid,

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
        data.criticalNotifiedAt &&
        data.criticalResult === false
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'criticalNotifiedAt',
          ],
          message:
            'criticalNotifiedAt cannot be provided when criticalResult is false.',
        });
      }

      if (
        data.criticalNotifiedToStaffId &&
        data.criticalResult === false
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'criticalNotifiedToStaffId',
          ],
          message:
            'criticalNotifiedToStaffId cannot be provided when criticalResult is false.',
        });
      }

      if (
        data.verifiedAt &&
        !data.verifiedByStaffId
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'verifiedByStaffId',
          ],
          message:
            'verifiedByStaffId is required when verifiedAt is provided.',
        });
      }

      if (
        data.verifiedByStaffId &&
        !data.verifiedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'verifiedAt',
          ],
          message:
            'verifiedAt is required when verifiedByStaffId is provided.',
        });
      }
    });

export const searchLabResultsSchema =
  z.object({
    labOrderId:
      z.uuid().optional(),

    specimenId:
      z.uuid().optional(),

    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    resultStatus: z.enum(['draft', 'preliminary', 'final', 'corrected', 'cancelled']).optional(),

    performedByStaffId:
      z.uuid().optional(),

    verifiedByStaffId:
      z.uuid().optional(),

    criticalResult:
      z
        .union([
          z.boolean(),
          z.enum([
            'true',
            'false',
          ]),
        ])
        .transform((value) =>
          typeof value === 'boolean'
            ? value
            : value === 'true'
        )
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

export type CreateLabResultInput =
  z.infer<
    typeof createLabResultSchema
  >;

export type UpdateLabResultInput =
  z.infer<
    typeof updateLabResultSchema
  >;

export type SearchLabResultsInput =
  z.infer<
    typeof searchLabResultsSchema
  >;
