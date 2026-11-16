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

const dateTime = z
  .string()
  .datetime({
    offset: true,
  });

const optionalDateTime = dateTime
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

const stringArraySchema = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(500)
  )
  .max(100)
  .optional()
  .nullable();

export const createIcuAdmissionSchema =
  z
    .object({
      encounterId:
        z.uuid(),

      patientId:
        z.uuid(),

      admissionNumber:
        requiredText(100),

      admittedByStaffId:
        optionalUuid,

      admissionType:
        optionalText(100),

      admissionSource:
        optionalText(200),

      admissionReason:
        optionalText(5000),

      admittedAt:
        dateTime,

      expectedDischargeAt:
        optionalDateTime,

      dischargeDisposition:
        optionalText(1000),

      status:
        requiredText(50)
          .optional(),

      icuReason:
        optionalText(5000),

      acuityLevel:
        optionalText(100),

      admissionSourceDetail:
        optionalText(1000),

      referringDepartmentId:
        optionalUuid,

      admittingIcuStaffId:
        optionalUuid,

      attendingIcuStaffId:
        optionalUuid,

      icuAdmissionType:
        optionalText(100),

      isolationRequired:
        z
          .boolean()
          .optional()
          .nullable(),

      isolationType:
        optionalText(500),

      ventilatorySupport:
        optionalText(1000),

      hemodynamicSupport:
        optionalText(1000),

      monitoringLevel:
        optionalText(500),

      codeStatus:
        optionalText(500),

      primaryDiagnosis:
        optionalText(5000),

      secondaryDiagnoses:
        stringArraySchema,

      careIntensity:
        optionalText(500),

      bedAssignmentId:
        optionalUuid,

      icuLocationId:
        optionalUuid,

      transferFromLocationId:
        optionalUuid,

      transferToLocationId:
        optionalUuid,

      expectedIcuDurationHours:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      specialRequirements:
        optionalText(5000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.expectedDischargeAt
        ) {
          const admitted =
            new Date(
              data.admittedAt
            ).getTime();

          const expected =
            new Date(
              data.expectedDischargeAt
            ).getTime();

          if (
            expected < admitted
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'expectedDischargeAt',
              ],
              message:
                'expectedDischargeAt must not be earlier than admittedAt.',
            });
          }
        }

        if (
          data.status ===
            'discharged' &&
          !data.dischargeDisposition
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'dischargeDisposition',
            ],
            message:
              'dischargeDisposition is required when status is discharged.',
          });
        }
      }
    );

export const updateIcuAdmissionSchema =
  z
    .object({
      expectedVersion:
        z.number().int().positive().optional(),
      encounterId:
        z.uuid().optional(),

      patientId:
        z.uuid().optional(),

      admissionNumber:
        requiredText(100)
          .optional(),

      admittedByStaffId:
        optionalUuid,

      admissionType:
        optionalText(100),

      admissionSource:
        optionalText(200),

      admissionReason:
        optionalText(5000),

      admittedAt:
        dateTime.optional(),

      expectedDischargeAt:
        optionalDateTime,

      dischargedAt:
        optionalDateTime,

      dischargeDisposition:
        optionalText(1000),

      status:
        requiredText(50)
          .optional(),

      icuReason:
        optionalText(5000),

      acuityLevel:
        optionalText(100),

      admissionSourceDetail:
        optionalText(1000),

      referringDepartmentId:
        optionalUuid,

      admittingIcuStaffId:
        optionalUuid,

      attendingIcuStaffId:
        optionalUuid,

      icuAdmissionType:
        optionalText(100),

      isolationRequired:
        z
          .boolean()
          .optional()
          .nullable(),

      isolationType:
        optionalText(500),

      ventilatorySupport:
        optionalText(1000),

      hemodynamicSupport:
        optionalText(1000),

      monitoringLevel:
        optionalText(500),

      codeStatus:
        optionalText(500),

      primaryDiagnosis:
        optionalText(5000),

      secondaryDiagnoses:
        stringArraySchema,

      careIntensity:
        optionalText(500),

      bedAssignmentId:
        optionalUuid,

      icuLocationId:
        optionalUuid,

      transferFromLocationId:
        optionalUuid,

      transferToLocationId:
        optionalUuid,

      expectedIcuDurationHours:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      specialRequirements:
        optionalText(5000),

      metadata:
        metadataSchema.optional(),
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

export const searchIcuAdmissionsSchema =
  z.object({
    facilityId:
      z.uuid().optional(),
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    admissionNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    admissionType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    acuityLevel:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    attendingIcuStaffId:
      z.uuid().optional(),

    icuLocationId:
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

export type CreateIcuAdmissionInput =
  z.infer<
    typeof createIcuAdmissionSchema
  >;

export type UpdateIcuAdmissionInput =
  z.infer<
    typeof updateIcuAdmissionSchema
  >;

export type SearchIcuAdmissionsInput =
  z.infer<
    typeof searchIcuAdmissionsSchema
  >;
