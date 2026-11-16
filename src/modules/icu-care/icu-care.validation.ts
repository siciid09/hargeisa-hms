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

const optionalDateTime = z
  .string()
  .datetime({
    offset: true,
  })
  .optional()
  .nullable();

const optionalStringArray = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(2000)
  )
  .max(100)
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createIcuCareSchema =
  z
    .object({
      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      title:
        requiredText(500),

      description:
        optionalText(10000),

      status:
        requiredText(100)
          .optional(),

      intent:
        optionalText(100),

      startsAt:
        optionalDateTime,

      endsAt:
        optionalDateTime,

      authorStaffId:
        optionalUuid,

      icuAdmissionId:
        optionalUuid,

      bedAssignmentId:
        optionalUuid,

      bedId:
        optionalUuid,

      careType:
        optionalText(200),

      careLevel:
        optionalText(200),

      acuityLevel:
        optionalText(100),

      primaryDiagnosis:
        optionalText(5000),

      secondaryDiagnoses:
        optionalStringArray,

      clinicalGoals:
        optionalStringArray,

      interventions:
        optionalStringArray,

      monitoringPlan:
        optionalText(10000),

      respiratorySupportPlan:
        optionalText(5000),

      hemodynamicSupportPlan:
        optionalText(5000),

      nutritionPlan:
        optionalText(5000),

      mobilityPlan:
        optionalText(5000),

      infectionPreventionPlan:
        optionalText(5000),

      skinCarePlan:
        optionalText(5000),

      medicationManagementPlan:
        optionalText(5000),

      familyCommunicationPlan:
        optionalText(5000),

      escalationPlan:
        optionalText(5000),

      dischargeCriteria:
        optionalText(5000),

      transferCriteria:
        optionalText(5000),

      codeStatus:
        optionalText(100),

      isolationRequired:
        z
          .boolean()
          .optional()
          .nullable(),

      isolationType:
        optionalText(500),

      attendingStaffId:
        optionalUuid,

      nursingLeadStaffId:
        optionalUuid,

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.startsAt &&
          data.endsAt
        ) {
          const start =
            new Date(
              data.startsAt
            ).getTime();

          const end =
            new Date(
              data.endsAt
            ).getTime();

          if (
            end < start
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'endsAt',
              ],
              message:
                'endsAt must not be earlier than startsAt.',
            });
          }
        }

        if (
          data.isolationRequired ===
            true &&
          !data.isolationType
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'isolationType',
            ],
            message:
              'isolationType is required when isolationRequired is true.',
          });
        }
      }
    );

export const updateIcuCareSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      title:
        requiredText(500)
          .optional(),

      description:
        optionalText(10000),

      status:
        requiredText(100)
          .optional(),

      intent:
        optionalText(100),

      startsAt:
        optionalDateTime,

      endsAt:
        optionalDateTime,

      authorStaffId:
        optionalUuid,

      icuAdmissionId:
        optionalUuid,

      bedAssignmentId:
        optionalUuid,

      bedId:
        optionalUuid,

      careType:
        optionalText(200),

      careLevel:
        optionalText(200),

      acuityLevel:
        optionalText(100),

      primaryDiagnosis:
        optionalText(5000),

      secondaryDiagnoses:
        optionalStringArray,

      clinicalGoals:
        optionalStringArray,

      interventions:
        optionalStringArray,

      monitoringPlan:
        optionalText(10000),

      respiratorySupportPlan:
        optionalText(5000),

      hemodynamicSupportPlan:
        optionalText(5000),

      nutritionPlan:
        optionalText(5000),

      mobilityPlan:
        optionalText(5000),

      infectionPreventionPlan:
        optionalText(5000),

      skinCarePlan:
        optionalText(5000),

      medicationManagementPlan:
        optionalText(5000),

      familyCommunicationPlan:
        optionalText(5000),

      escalationPlan:
        optionalText(5000),

      dischargeCriteria:
        optionalText(5000),

      transferCriteria:
        optionalText(5000),

      codeStatus:
        optionalText(100),

      isolationRequired:
        z
          .boolean()
          .optional()
          .nullable(),

      isolationType:
        optionalText(500),

      attendingStaffId:
        optionalUuid,

      nursingLeadStaffId:
        optionalUuid,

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

export const searchIcuCareSchema =
  z.object({
    facilityId:
      z.uuid().optional(),
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    icuAdmissionId:
      z.uuid().optional(),

    bedAssignmentId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    careType:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    careLevel:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    acuityLevel:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    attendingStaffId:
      z.uuid().optional(),

    nursingLeadStaffId:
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

export type CreateIcuCareInput =
  z.infer<
    typeof createIcuCareSchema
  >;

export type UpdateIcuCareInput =
  z.infer<
    typeof updateIcuCareSchema
  >;

export type SearchIcuCareInput =
  z.infer<
    typeof searchIcuCareSchema
  >;
