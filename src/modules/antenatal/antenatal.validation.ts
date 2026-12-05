import { z } from 'zod';

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable();

const optionalUuid = z.uuid().optional().nullable();

const optionalDate = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}$/,
    'Must be a valid YYYY-MM-DD date.'
  )
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

const numberOptional = z
  .number()
  .finite()
  .optional()
  .nullable();

export const createAntenatalSchema = z
  .object({
    patientId: z.uuid(),
    encounterId: optionalUuid,

    antenatalNumber: z
      .string()
      .trim()
      .min(1)
      .max(100),

    gravida: z.number().int().min(0).optional().nullable(),
    para: z.number().int().min(0).optional().nullable(),
    livingChildren: z.number().int().min(0).optional().nullable(),
    abortions: z.number().int().min(0).optional().nullable(),

    lmpDate: optionalDate,
    eddDate: optionalDate,

    gestationalAgeWeeks: numberOptional,

    gestationalAgeDays: z
      .number()
      .int()
      .min(0)
      .max(6)
      .optional()
      .nullable(),

    pregnancyType: optionalText(100),

    highRisk: z.boolean().optional(),

    highRiskReasons: optionalText(5000),

    bloodGroup: optionalText(20),
    rhesusFactor: optionalText(30),

    prenatalRiskNotes: optionalText(5000),
    pastObstetricHistory: optionalText(10000),
    medicalHistory: optionalText(10000),
    surgicalHistory: optionalText(10000),
    medicationHistory: optionalText(10000),
    allergySummary: optionalText(5000),
    familyHistory: optionalText(10000),
    socialHistory: optionalText(10000),

    antenatalExamSummary: optionalText(10000),

    fundalHeightCm: numberOptional,

    fetalHeartRate: z
      .number()
      .int()
      .positive()
      .optional()
      .nullable(),

    fetalMovementStatus: optionalText(500),
    fetalPresentation: optionalText(500),
    fetalPosition: optionalText(500),

    bloodPressureSystolic: z
      .number()
      .positive()
      .optional()
      .nullable(),

    bloodPressureDiastolic: z
      .number()
      .positive()
      .optional()
      .nullable(),

    weightKg: z
      .number()
      .positive()
      .optional()
      .nullable(),

    hemoglobinGdl: z
      .number()
      .positive()
      .optional()
      .nullable(),

    urineSummary: optionalText(5000),
    ultrasoundSummary: optionalText(10000),
    laboratorySummary: optionalText(10000),
    supplements: optionalText(5000),
    immunizations: optionalText(5000),
    antenatalPlan: optionalText(10000),
    dangerSignsEducation: optionalText(10000),

    nextVisitAt: optionalDateTime,

    status: z
      .string()
      .trim()
      .max(50)
      .optional(),

    attendingStaffId: optionalUuid,

    notes: optionalText(10000),

    metadata: metadataSchema.optional(),
  })
  .superRefine((data, ctx) => {
      if (data.bloodPressureSystolic != null && data.bloodPressureDiastolic != null && data.bloodPressureSystolic <= data.bloodPressureDiastolic) ctx.addIssue({ code: 'custom', path: ['bloodPressureSystolic'], message: 'Systolic blood pressure must be higher than diastolic.' });
    if (
      data.eddDate &&
      data.lmpDate &&
      data.eddDate < data.lmpDate
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['eddDate'],
        message:
          'EDD cannot be earlier than LMP.',
      });
    }

    if (
      data.highRisk === true &&
      !data.highRiskReasons
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['highRiskReasons'],
        message:
          'highRiskReasons is required when highRisk is true.',
      });
    }

    if (
      data.bloodPressureSystolic !== undefined &&
      data.bloodPressureDiastolic === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['bloodPressureDiastolic'],
        message:
          'Diastolic blood pressure is required when systolic is provided.',
      });
    }

    if (
      data.bloodPressureDiastolic !== undefined &&
      data.bloodPressureSystolic === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['bloodPressureSystolic'],
        message:
          'Systolic blood pressure is required when diastolic is provided.',
      });
    }
  });

export const updateAntenatalSchema = z
  .object({
    patientId: z.uuid().optional(),
    encounterId: optionalUuid,

    antenatalNumber: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional(),

    gravida: z.number().int().min(0).optional().nullable(),
    para: z.number().int().min(0).optional().nullable(),
    livingChildren: z.number().int().min(0).optional().nullable(),
    abortions: z.number().int().min(0).optional().nullable(),

    lmpDate: optionalDate,
    eddDate: optionalDate,

    gestationalAgeWeeks: numberOptional,

    gestationalAgeDays: z
      .number()
      .int()
      .min(0)
      .max(6)
      .optional()
      .nullable(),

    pregnancyType: optionalText(100),

    highRisk: z.boolean().optional(),

    highRiskReasons: optionalText(5000),

    bloodGroup: optionalText(20),
    rhesusFactor: optionalText(30),

    prenatalRiskNotes: optionalText(5000),
    pastObstetricHistory: optionalText(10000),
    medicalHistory: optionalText(10000),
    surgicalHistory: optionalText(10000),
    medicationHistory: optionalText(10000),
    allergySummary: optionalText(5000),
    familyHistory: optionalText(10000),
    socialHistory: optionalText(10000),

    antenatalExamSummary: optionalText(10000),

    fundalHeightCm: numberOptional,

    fetalHeartRate: z
      .number()
      .int()
      .positive()
      .optional()
      .nullable(),

    fetalMovementStatus: optionalText(500),
    fetalPresentation: optionalText(500),
    fetalPosition: optionalText(500),

    bloodPressureSystolic: z
      .number()
      .positive()
      .optional()
      .nullable(),

    bloodPressureDiastolic: z
      .number()
      .positive()
      .optional()
      .nullable(),

    weightKg: z
      .number()
      .positive()
      .optional()
      .nullable(),

    hemoglobinGdl: z
      .number()
      .positive()
      .optional()
      .nullable(),

    urineSummary: optionalText(5000),
    ultrasoundSummary: optionalText(10000),
    laboratorySummary: optionalText(10000),
    supplements: optionalText(5000),
    immunizations: optionalText(5000),
    antenatalPlan: optionalText(10000),
    dangerSignsEducation: optionalText(10000),

    nextVisitAt: optionalDateTime,

    status: z
      .string()
      .trim()
      .max(50)
      .optional(),

    completedAt: optionalDateTime,

    attendingStaffId: optionalUuid,

    notes: optionalText(10000),

    metadata: metadataSchema.optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    {
      message:
        'At least one field must be provided for update.',
    }
  );

export const searchAntenatalSchema = z.object({
  patientId: z.uuid().optional(),

  encounterId: z.uuid().optional(),

  antenatalNumber: z
    .string()
    .trim()
    .max(100)
    .optional(),

  status: z
    .string()
    .trim()
    .max(50)
    .optional(),

  highRisk: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),

  pregnancyType: z
    .string()
    .trim()
    .max(100)
    .optional(),

  attendingStaffId: z.uuid().optional(),

  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50),

  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(0),
});

export type CreateAntenatalInput =
  z.infer<typeof createAntenatalSchema>;

export type UpdateAntenatalInput =
  z.infer<typeof updateAntenatalSchema>;

export type SearchAntenatalInput =
  z.infer<typeof searchAntenatalSchema>;