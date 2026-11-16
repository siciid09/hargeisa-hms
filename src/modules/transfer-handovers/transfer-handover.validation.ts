import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const nullableLongText = z
  .string()
  .trim()
  .max(10000)
  .nullable()
  .optional();

export const createTransferHandoverSchema =
  z.object({
    transferId:
      uuidSchema.optional(),

    handedOverByStaffId:
      uuidSchema
        .nullable()
        .optional(),

    receivedByStaffId:
      uuidSchema
        .nullable()
        .optional(),

    handoverAt:
      dateTimeSchema
        .nullable()
        .optional(),

    situation:
      nullableLongText,

    background:
      nullableLongText,

    assessment:
      nullableLongText,

    recommendation:
      nullableLongText,

    pendingTasks:
      nullableLongText,

    medicationsSummary:
      nullableLongText,

    equipmentSummary:
      nullableLongText,

    note:
      nullableLongText,
  });

export const updateTransferHandoverSchema =
  z.object({
    situation:
      nullableLongText,

    background:
      nullableLongText,

    assessment:
      nullableLongText,

    recommendation:
      nullableLongText,

    pendingTasks:
      nullableLongText,

    medicationsSummary:
      nullableLongText,

    equipmentSummary:
      nullableLongText,

    note:
      nullableLongText,
  });

export const transferHandoverSearchSchema =
  z.object({
    transferId:
      uuidSchema
        .optional(),

    handedOverByStaffId:
      uuidSchema
        .optional(),

    receivedByStaffId:
      uuidSchema
        .optional(),

    handoverFrom:
      dateTimeSchema
        .optional(),

    handoverTo:
      dateTimeSchema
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
  })
  .refine(
    (data) => {
      if (
        !data.handoverFrom ||
        !data.handoverTo
      ) {
        return true;
      }

      return (
        data.handoverFrom <=
        data.handoverTo
      );
    },
    {
      message:
        'handoverFrom must be earlier than or equal to handoverTo.',
      path: [
        'handoverFrom',
      ],
    }
  );
