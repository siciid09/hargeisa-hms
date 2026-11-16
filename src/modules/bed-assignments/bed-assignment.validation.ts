import { z } from 'zod';

const uuidSchema = z.uuid();
export const bedAssignmentAdmissionIdSchema = uuidSchema;

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createBedAssignmentSchema = z.object({
  bedId: uuidSchema,
  reasonForChange: nullableText255,
});

export const updateBedAssignmentSchema =
  z
    .object({
      admissionId:
        uuidSchema
          .optional(),

      patientId:
        uuidSchema
          .optional(),

      bedId:
        uuidSchema
          .optional(),

      assignedByStaffId:
        uuidSchema
          .nullable()
          .optional(),

      startsAt:
        dateTimeSchema
          .optional(),

      endsAt:
        dateTimeSchema
          .nullable()
          .optional(),

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      reasonForChange:
        nullableText255,

      metadata:
        metadataSchema
          .optional(),
    })
    .refine(
      (data) => {
        if (
          !data.startsAt ||
          !data.endsAt
        ) {
          return true;
        }

        return (
          data.startsAt <=
          data.endsAt
        );
      },
      {
        message:
          'startsAt must be earlier than or equal to endsAt.',
        path: [
          'endsAt',
        ],
      }
    );

export const bedAssignmentSearchSchema =
  z
    .object({
      admissionId:
        uuidSchema
          .optional(),

      patientId:
        uuidSchema
          .optional(),

      bedId:
        uuidSchema
          .optional(),

      status:
        z
          .string()
          .trim()
          .max(50)
          .optional(),

      assignedByStaffId:
        uuidSchema
          .optional(),

      startsFrom:
        dateTimeSchema
          .optional(),

      startsTo:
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
          !data.startsFrom ||
          !data.startsTo
        ) {
          return true;
        }

        return (
          data.startsFrom <=
          data.startsTo
        );
      },
      {
        message:
          'startsFrom must be earlier than or equal to startsTo.',
        path: [
          'startsFrom',
        ],
      }
    );
