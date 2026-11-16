import { z } from 'zod';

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

const metadataSchema = z
  .record(z.string(), z.unknown())
  .optional();

export const createImagingStudySchema =
  z.object({
    imagingOrderId: z.uuid(),

    patientId: z.uuid(),

    accessionNumber:
      optionalText(200),

    studyInstanceUid:
      optionalText(200),

    modality:
      optionalText(100),

    studyDate:
      optionalDateTime,

    externalPacsUrl:
      optionalText(2000),

    storageReference:
      optionalText(2000),

    metadata:
      metadataSchema,
  });

export const updateImagingStudySchema =
  z
    .object({
      imagingOrderId:
        z.uuid().optional(),

      patientId:
        z.uuid().optional(),

      accessionNumber:
        optionalText(200),

      studyInstanceUid:
        optionalText(200),

      modality:
        optionalText(100),

      studyDate:
        optionalDateTime,

      externalPacsUrl:
        optionalText(2000),

      storageReference:
        optionalText(2000),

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

export const searchImagingStudiesSchema =
  z.object({
    imagingOrderId:
      z.uuid().optional(),

    patientId:
      z.uuid().optional(),

    accessionNumber:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    studyInstanceUid:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    modality:
      z
        .string()
        .trim()
        .max(100)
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

export type CreateImagingStudyInput =
  z.infer<
    typeof createImagingStudySchema
  >;

export type UpdateImagingStudyInput =
  z.infer<
    typeof updateImagingStudySchema
  >;

export type SearchImagingStudiesInput =
  z.infer<
    typeof searchImagingStudiesSchema
  >;
