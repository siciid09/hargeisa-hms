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

export const createBloodIssueSchema =
  z
    .object({
      bloodRequestId:
        z.uuid(),

      bloodUnitId:
        z.uuid(),

      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      issuedByStaffId:
        optionalUuid,

      receivedByStaffId:
        optionalUuid,

      issuedAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      status:
        requiredText(50)
          .optional(),

      returnedAt:
        optionalDateTime,

      returnReason:
        optionalText(2000),

      transfusedAt:
        optionalDateTime,

      reactionNote:
        optionalText(4000),
    })
    .superRefine(
      (data, ctx) => {
        const status =
          data.status ?? 'issued';

        const returnStatuses = [
          'returned',
          'partially_returned',
        ];

        if (
          data.returnedAt &&
          !returnStatuses.includes(
            status
          )
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'status',
            ],
            message:
              'status must indicate a returned state when returnedAt is provided.',
          });
        }

        if (
          returnStatuses.includes(
            status
          ) &&
          !data.returnedAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'returnedAt',
            ],
            message:
              'returnedAt is required for a returned status.',
          });
        }

        if (
          returnStatuses.includes(
            status
          ) &&
          !data.returnReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'returnReason',
            ],
            message:
              'returnReason is required for a returned status.',
          });
        }

        if (
          data.transfusedAt &&
          data.returnedAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'transfusedAt',
            ],
            message:
              'A blood unit cannot be recorded as transfused after it has been returned.',
          });
        }
      }
    );

export const updateBloodIssueSchema =
  z
    .object({
      bloodRequestId:
        z.uuid().optional(),

      bloodUnitId:
        z.uuid().optional(),

      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      issuedByStaffId:
        optionalUuid,

      receivedByStaffId:
        optionalUuid,

      issuedAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      status:
        requiredText(50).optional(),

      returnedAt:
        optionalDateTime,

      returnReason:
        optionalText(2000),

      transfusedAt:
        optionalDateTime,

      reactionNote:
        optionalText(4000),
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

export const searchBloodIssuesSchema =
  z.object({
    bloodRequestId:
      z.uuid().optional(),

    bloodUnitId:
      z.uuid().optional(),

    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    issuedByStaffId:
      z.uuid().optional(),

    receivedByStaffId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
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

export type CreateBloodIssueInput =
  z.infer<
    typeof createBloodIssueSchema
  >;

export type UpdateBloodIssueInput =
  z.infer<
    typeof updateBloodIssueSchema
  >;

export type SearchBloodIssuesInput =
  z.infer<
    typeof searchBloodIssuesSchema
  >;