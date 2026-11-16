import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const optionalText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const optionalLongText = z
  .string()
  .trim()
  .max(5000)
  .nullable()
  .optional();

export const createTriageAssessmentSchema =
  z
    .object({
      patientId:
        uuidSchema,

      encounterId:
        uuidSchema,

      triageLevel:
        optionalText255,

      chiefComplaint:
        optionalLongText,

      arrivalMode:
        optionalText255,

      assessedByStaffId:
        uuidSchema
          .nullable()
          .optional(),

      assessedAt:
        dateTimeSchema
          .optional(),

      painScore:
        z
          .number()
          .finite()
          .nullable()
          .optional(),

      consciousnessLevel:
        optionalText255,

      notes:
        optionalLongText,

      metadata:
        z
          .record(
            z.string(),
            z.unknown()
          )
          .default({}),
    });

export const updateTriageAssessmentSchema =
  z
    .object({
      patientId:
        uuidSchema
          .optional(),

      encounterId:
        uuidSchema
          .optional(),

      triageLevel:
        optionalText255,

      chiefComplaint:
        optionalLongText,

      arrivalMode:
        optionalText255,

      assessedByStaffId:
        uuidSchema
          .nullable()
          .optional(),

      assessedAt:
        dateTimeSchema
          .optional(),

      painScore:
        z
          .number()
          .finite()
          .nullable()
          .optional(),

      consciousnessLevel:
        optionalText255,

      notes:
        optionalLongText,

      metadata:
        z
          .record(
            z.string(),
            z.unknown()
          )
          .optional(),
    });

export const triageAssessmentSearchSchema =
  z
    .object({
      patientId:
        uuidSchema
          .optional(),

      encounterId:
        uuidSchema
          .optional(),

      triageLevel:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      arrivalMode:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      assessedByStaffId:
        uuidSchema
          .optional(),

      consciousnessLevel:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      assessedFrom:
        dateTimeSchema
          .optional(),

      assessedTo:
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
          !data.assessedFrom ||
          !data.assessedTo
        ) {
          return true;
        }

        return (
          data.assessedFrom <=
          data.assessedTo
        );
      },
      {
        message:
          'assessedFrom must be earlier than or equal to assessedTo.',
        path: ['assessedFrom'],
      }
    );