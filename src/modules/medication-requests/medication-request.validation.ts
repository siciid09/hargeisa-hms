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

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const medicationRequestStatusSchema =
  z.enum([
    'active',
    'completed',
    'cancelled',
    'stopped',
    'on-hold',
  ]);

export const medicationRequestIntentSchema =
  z.enum([
    'order',
    'plan',
    'proposal',
  ]);

export const medicationRequestPrioritySchema =
  z.enum([
    'routine',
    'urgent',
    'stat',
  ]);

export const createMedicationRequestSchema =
  z
    .object({
      patientId: z.uuid(),

      encounterId:
        optionalUuid,

      medicationId: z.uuid(),

      prescriptionNumber:
        optionalText(100),

      status:
        medicationRequestStatusSchema
          .optional(),

      intent:
        medicationRequestIntentSchema
          .optional(),

      priority:
        medicationRequestPrioritySchema
          .optional()
          .nullable(),

      requestedByStaffId:
        optionalUuid,

      authoredAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      doseText:
        optionalText(300),

      doseQuantity:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      doseUnit:
        optionalText(100),

      route:
        optionalText(100),

      frequencyText:
        optionalText(200),

      frequencyPerDay:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      durationDays:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      quantityPrescribed:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      refillsAllowed:
        z
          .number()
          .int()
          .min(0)
          .optional()
          .nullable(),

      startAt:
        optionalDateTime,

      endAt:
        optionalDateTime,

      asNeeded:
        z.boolean().optional(),

      asNeededReason:
        optionalText(1000),

      instructions:
        optionalText(4000),

      reason:
        optionalText(2000),

      discontinuedAt:
        optionalDateTime,

      discontinuedByStaffId:
        optionalUuid,

      discontinuationReason:
        optionalText(2000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.asNeeded === true &&
          !data.asNeededReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'asNeededReason',
            ],
            message:
              'asNeededReason is required when asNeeded is true.',
          });
        }

        if (
          data.asNeeded === false &&
          data.asNeededReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'asNeededReason',
            ],
            message:
              'asNeededReason can only be provided when asNeeded is true.',
          });
        }

        if (
          data.startAt &&
          data.endAt &&
          new Date(
            data.startAt
          ).getTime() >
            new Date(
              data.endAt
            ).getTime()
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['endAt'],
            message:
              'endAt must be greater than or equal to startAt.',
          });
        }

        if (
          data.status === 'stopped' ||
          data.status === 'cancelled'
        ) {
          if (
            !data.discontinuedAt
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'discontinuedAt',
              ],
              message:
                'discontinuedAt is required when the medication request is stopped or cancelled.',
            });
          }

          if (
            !data.discontinuedByStaffId
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'discontinuedByStaffId',
              ],
              message:
                'discontinuedByStaffId is required when the medication request is stopped or cancelled.',
            });
          }

          if (
            !data.discontinuationReason
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'discontinuationReason',
              ],
              message:
                'discontinuationReason is required when the medication request is stopped or cancelled.',
            });
          }
        }

        if (
          data.discontinuedAt &&
          !(
            data.status === 'stopped' ||
            data.status === 'cancelled'
          )
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'discontinuedAt',
            ],
            message:
              'discontinuedAt can only be provided for stopped or cancelled requests.',
          });
        }
      }
    );

export const updateMedicationRequestSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      medicationId:
        z.uuid().optional(),

      prescriptionNumber:
        optionalText(100),

      status:
        medicationRequestStatusSchema
          .optional(),

      intent:
        medicationRequestIntentSchema
          .optional(),

      priority:
        medicationRequestPrioritySchema
          .optional()
          .nullable(),

      requestedByStaffId:
        optionalUuid,

      authoredAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      doseText:
        optionalText(300),

      doseQuantity:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      doseUnit:
        optionalText(100),

      route:
        optionalText(100),

      frequencyText:
        optionalText(200),

      frequencyPerDay:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      durationDays:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      quantityPrescribed:
        z
          .number()
          .positive()
          .optional()
          .nullable(),

      refillsAllowed:
        z
          .number()
          .int()
          .min(0)
          .optional()
          .nullable(),

      startAt:
        optionalDateTime,

      endAt:
        optionalDateTime,

      asNeeded:
        z.boolean().optional(),

      asNeededReason:
        optionalText(1000),

      instructions:
        optionalText(4000),

      reason:
        optionalText(2000),

      discontinuedAt:
        optionalDateTime,

      discontinuedByStaffId:
        optionalUuid,

      discontinuationReason:
        optionalText(2000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.asNeeded === true &&
          !data.asNeededReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'asNeededReason',
            ],
            message:
              'asNeededReason is required when asNeeded is true.',
          });
        }

        if (
          data.asNeeded === false &&
          data.asNeededReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'asNeededReason',
            ],
            message:
              'asNeededReason can only be provided when asNeeded is true.',
          });
        }

        if (
          data.startAt &&
          data.endAt &&
          new Date(
            data.startAt
          ).getTime() >
            new Date(
              data.endAt
            ).getTime()
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['endAt'],
            message:
              'endAt must be greater than or equal to startAt.',
          });
        }
      }
    )
    .refine(
      (value) =>
        Object.keys(value).length >
        0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchMedicationRequestsSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    medicationId:
      z.uuid().optional(),

    prescriptionNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    status:
      medicationRequestStatusSchema
        .optional(),

    intent:
      medicationRequestIntentSchema
        .optional(),

    priority:
      medicationRequestPrioritySchema
        .optional(),

    requestedByStaffId:
      z.uuid().optional(),

    asNeeded:
      z.coerce.boolean().optional(),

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

export type CreateMedicationRequestInput =
  z.infer<
    typeof createMedicationRequestSchema
  >;

export type UpdateMedicationRequestInput =
  z.infer<
    typeof updateMedicationRequestSchema
  >;

export type SearchMedicationRequestsInput =
  z.infer<
    typeof searchMedicationRequestsSchema
  >;