import { z } from 'zod';

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional();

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

export const medicationAdministrationStatusSchema =
  z.enum([
    'completed',
    'not_given',
    'held',
    'refused',
    'partial',
    'cancelled',
  ]);

export const createMedicationAdministrationSchema =
  z
    .object({
      medicationRequestId:
        optionalUuid,

      patientId:
        z.uuid(),

      encounterId:
        z.uuid(),

      medicationId:
        z.uuid(),

      administeredByStaffId:
        optionalUuid,

      administeredAt:
        optionalDateTime,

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

      site:
        optionalText(200),

      status:
        medicationAdministrationStatusSchema
          .optional(),

      notGivenReason:
        optionalText(2000),

      note:
        optionalText(4000),
    })
    .superRefine(
      (data, ctx) => {
        const status =
          data.status ?? 'completed';

        const notGivenStatuses = [
          'not_given',
          'held',
          'refused',
          'cancelled',
        ];

        if (
          notGivenStatuses.includes(
            status
          ) &&
          !data.notGivenReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'notGivenReason',
            ],
            message:
              'notGivenReason is required when medication was not fully administered.',
          });
        }

        if (
          status === 'completed' ||
          status === 'partial'
        ) {
          if (
            data.doseQuantity === null ||
            data.doseQuantity === undefined
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'doseQuantity',
              ],
              message:
                'doseQuantity is required when medication is administered.',
            });
          }
        }

        if (
          !notGivenStatuses.includes(
            status
          ) &&
          data.notGivenReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'notGivenReason',
            ],
            message:
              'notGivenReason can only be provided when medication was not fully administered.',
          });
        }
      }
    );

export const updateMedicationAdministrationSchema =
  z
    .object({
      medicationRequestId:
        optionalUuid,

      patientId:
        z.uuid().optional(),

      encounterId:
        z.uuid().optional(),

      medicationId:
        z.uuid().optional(),

      administeredByStaffId:
        optionalUuid,

      administeredAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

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

      site:
        optionalText(200),

      status:
        medicationAdministrationStatusSchema
          .optional(),

      notGivenReason:
        optionalText(2000),

      note:
        optionalText(4000),
    })
    .superRefine(
      (data, ctx) => {
        const status =
          data.status;

        if (
          status &&
          [
            'not_given',
            'held',
            'refused',
            'cancelled',
          ].includes(status) &&
          !data.notGivenReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'notGivenReason',
            ],
            message:
              'notGivenReason is required for this status.',
          });
        }

        if (
          status &&
          [
            'completed',
            'partial',
          ].includes(status) &&
          data.doseQuantity ===
            undefined
        ) {
          // Existing dose may already be present.
          // Service performs the final check.
        }

        if (
          status === 'completed' ||
          status === 'partial'
        ) {
          if (
            data.notGivenReason
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'notGivenReason',
              ],
              message:
                'notGivenReason cannot be provided for an administered status.',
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

export const searchMedicationAdministrationsSchema =
  z.object({
    medicationRequestId:
      z.uuid().optional(),

    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    medicationId:
      z.uuid().optional(),

    administeredByStaffId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    route:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    site:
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

export type CreateMedicationAdministrationInput =
  z.infer<
    typeof createMedicationAdministrationSchema
  >;

export type UpdateMedicationAdministrationInput =
  z.infer<
    typeof updateMedicationAdministrationSchema
  >;

export type SearchMedicationAdministrationsInput =
  z.infer<
    typeof searchMedicationAdministrationsSchema
  >;