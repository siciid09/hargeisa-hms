import { z } from 'zod';

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional();

const optionalDate = z
  .string()
  .date()
  .optional()
  .nullable();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max);

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createMedicationDispenseSchema =
  z
    .object({
      medicationRequestId:
        optionalUuid,

      patientId:
        z.uuid(),

      medicationId:
        z.uuid(),

      inventoryItemId:
        optionalUuid,

      inventoryLocationId:
        optionalUuid,

      inventoryBatchId:
        optionalUuid,

      fefoOverrideReason:
        optionalText(2000),

      encounterId:
        optionalUuid,

      dispensedByStaffId:
        optionalUuid,

      dispensedAt:
        optionalDateTime,

      quantity:
        z.number().positive(),

      unit:
        optionalText(100),

      daysSupply:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      lotNumber:
        optionalText(200),

      expiryDate:
        optionalDate,

      instructions:
        optionalText(4000),

      status:
        requiredText(50).optional(),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.expiryDate &&
          data.dispensedAt
        ) {
          const expiry = new Date(
            `${data.expiryDate}T23:59:59.999Z`
          );

          const dispensed =
            new Date(data.dispensedAt);

          if (
            expiry.getTime() <
            dispensed.getTime()
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'expiryDate',
              ],
              message:
                'expiryDate cannot be earlier than dispensedAt.',
            });
          }
        }

        if (
          data.medicationRequestId ===
          null
        ) {
          return;
        }
      }
    );

export const updateMedicationDispenseSchema =
  z
    .object({
      medicationRequestId:
        optionalUuid,

      patientId:
        z.uuid().optional(),

      medicationId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      dispensedByStaffId:
        optionalUuid,

      dispensedAt:
        optionalDateTime,

      quantity:
        z.number().positive().optional(),

      unit:
        optionalText(100),

      daysSupply:
        z
          .number()
          .int()
          .positive()
          .optional()
          .nullable(),

      lotNumber:
        optionalText(200),

      expiryDate:
        optionalDate,

      instructions:
        optionalText(4000),

      status:
        requiredText(50).optional(),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.expiryDate &&
          data.dispensedAt
        ) {
          const expiry = new Date(
            `${data.expiryDate}T23:59:59.999Z`
          );

          const dispensed =
            new Date(data.dispensedAt);

          if (
            expiry.getTime() <
            dispensed.getTime()
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'expiryDate',
              ],
              message:
                'expiryDate cannot be earlier than dispensedAt.',
            });
          }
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

export const searchMedicationDispensesSchema =
  z.object({
    medicationRequestId:
      z.uuid().optional(),

    patientId:
      z.uuid().optional(),

    medicationId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    dispensedByStaffId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    lotNumber:
      z
        .string()
        .trim()
        .max(200)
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

export type CreateMedicationDispenseInput =
  z.infer<
    typeof createMedicationDispenseSchema
  >;

export type UpdateMedicationDispenseInput =
  z.infer<
    typeof updateMedicationDispenseSchema
  >;

export type SearchMedicationDispensesInput =
  z.infer<
    typeof searchMedicationDispensesSchema
  >;
