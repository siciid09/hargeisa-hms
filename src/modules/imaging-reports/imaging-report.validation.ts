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

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

const optionalStatus = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .optional();

const metadataSchema = z
  .record(z.string(), z.unknown())
  .optional();

export const createImagingReportSchema =
  z.object({
    imagingOrderId: z.uuid(),

    patientId: z.uuid(),

    encounterId: optionalUuid,

    radiologistStaffId: optionalUuid,

    findings: optionalText(10000),

    impression: optionalText(10000),

    status: optionalStatus,

    issuedAt: optionalDateTime,

    verifiedAt: optionalDateTime,

    metadata: metadataSchema,
  });

export const updateImagingReportSchema =
  z
    .object({
      imagingOrderId:
        z.uuid().optional(),

      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      radiologistStaffId:
        optionalUuid,

      findings:
        optionalText(10000),

      impression:
        optionalText(10000),

      status:
        optionalStatus,

      issuedAt:
        optionalDateTime,

      verifiedAt:
        optionalDateTime,

      metadata:
        z
          .record(
            z.string(),
            z.unknown()
          )
          .optional(),
    })
    .refine(
      (value) =>
        Object.keys(value).length > 0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchImagingReportsSchema =
  z.object({
    imagingOrderId:
      z.uuid().optional(),

    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    radiologistStaffId:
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

export type CreateImagingReportInput =
  z.infer<
    typeof createImagingReportSchema
  >;

export type UpdateImagingReportInput =
  z.infer<
    typeof updateImagingReportSchema
  >;

export type SearchImagingReportsInput =
  z.infer<
    typeof searchImagingReportsSchema
  >;