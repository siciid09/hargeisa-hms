import { z } from 'zod';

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

const optionalDateTime =
  dateTime.optional().nullable();

const valueTypeSchema = z.enum([
  'numeric',
  'text',
  'boolean',
  'datetime',
]);

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

const baseCreateSchema =
  z.object({
    patientId:
      z.uuid(),

    encounterId:
      optionalUuid,

    requestedServiceId:
      optionalUuid,

    codeSystem:
      optionalText(100),

    code:
      optionalText(100),

    name:
      z
        .string()
        .trim()
        .min(1)
        .max(300),

    valueType:
      valueTypeSchema,

    valueNumeric:
      z
        .number()
        .finite()
        .optional()
        .nullable(),

    valueText:
      optionalText(5000),

    valueBoolean:
      z
        .boolean()
        .optional()
        .nullable(),

    valueDatetime:
      optionalDateTime,

    unit:
      optionalText(100),

    referenceRangeLow:
      z
        .number()
        .finite()
        .optional()
        .nullable(),

    referenceRangeHigh:
      z
        .number()
        .finite()
        .optional()
        .nullable(),

    interpretation:
      optionalText(1000),

    status:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    observedAt:
      dateTime,

    recordedBy:
      optionalUuid,

    bodySite:
      optionalText(500),

    method:
      optionalText(1000),

    note:
      optionalText(5000),

    admissionId:
      optionalUuid,

    bedId:
      optionalUuid,

    monitoringType:
      optionalText(100),

    vitalSignType:
      optionalText(100),

    deviceId:
      optionalUuid,

    deviceType:
      optionalText(200),

    monitoringFrequency:
      optionalText(100),

    alertLevel:
      optionalText(100),

    source:
      optionalText(200),

    metadata:
      metadataSchema.optional(),
  });

export const createIcuMonitoringSchema =
  baseCreateSchema.superRefine(
    (data, ctx) => {
      if (
        data.valueType ===
        'numeric'
      ) {
        if (
          data.valueNumeric ===
          null ||
          data.valueNumeric ===
          undefined
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'valueNumeric',
            ],
            message:
              'valueNumeric is required when valueType is numeric.',
          });
        }
      }

      if (
        data.valueType ===
        'text'
      ) {
        if (
          !data.valueText
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'valueText',
            ],
            message:
              'valueText is required when valueType is text.',
          });
        }
      }

      if (
        data.valueType ===
        'boolean'
      ) {
        if (
          data.valueBoolean ===
          null ||
          data.valueBoolean ===
          undefined
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'valueBoolean',
            ],
            message:
              'valueBoolean is required when valueType is boolean.',
          });
        }
      }

      if (
        data.valueType ===
        'datetime'
      ) {
        if (
          !data.valueDatetime
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'valueDatetime',
            ],
            message:
              'valueDatetime is required when valueType is datetime.',
          });
        }
      }

      if (
        data.referenceRangeLow !==
          null &&
        data.referenceRangeLow !==
          undefined &&
        data.referenceRangeHigh !==
          null &&
        data.referenceRangeHigh !==
          undefined &&
        data.referenceRangeLow >
          data.referenceRangeHigh
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'referenceRangeHigh',
          ],
          message:
            'referenceRangeHigh must be greater than or equal to referenceRangeLow.',
        });
      }
    }
  );

export const updateIcuMonitoringSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      requestedServiceId:
        optionalUuid,

      codeSystem:
        optionalText(100),

      code:
        optionalText(100),

      name:
        z
          .string()
          .trim()
          .min(1)
          .max(300)
          .optional(),

      valueType:
        valueTypeSchema.optional(),

      valueNumeric:
        z
          .number()
          .finite()
          .optional()
          .nullable(),

      valueText:
        optionalText(5000),

      valueBoolean:
        z
          .boolean()
          .optional()
          .nullable(),

      valueDatetime:
        optionalDateTime,

      unit:
        optionalText(100),

      referenceRangeLow:
        z
          .number()
          .finite()
          .optional()
          .nullable(),

      referenceRangeHigh:
        z
          .number()
          .finite()
          .optional()
          .nullable(),

      interpretation:
        optionalText(1000),

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      observedAt:
        dateTime.optional(),

      recordedBy:
        optionalUuid,

      bodySite:
        optionalText(500),

      method:
        optionalText(1000),

      note:
        optionalText(5000),

      admissionId:
        optionalUuid,

      bedId:
        optionalUuid,

      monitoringType:
        optionalText(100),

      vitalSignType:
        optionalText(100),

      deviceId:
        optionalUuid,

      deviceType:
        optionalText(200),

      monitoringFrequency:
        optionalText(100),

      alertLevel:
        optionalText(100),

      source:
        optionalText(200),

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
    )
    .superRefine(
      (data, ctx) => {
        if (
          data.referenceRangeLow !==
            null &&
          data.referenceRangeLow !==
            undefined &&
          data.referenceRangeHigh !==
            null &&
          data.referenceRangeHigh !==
            undefined &&
          data.referenceRangeLow >
            data.referenceRangeHigh
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'referenceRangeHigh',
            ],
            message:
              'referenceRangeHigh must be greater than or equal to referenceRangeLow.',
          });
        }
      }
    );

export const searchIcuMonitoringSchema =
  z.object({
    facilityId:
      z.uuid().optional(),
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    admissionId:
      z.uuid().optional(),

    bedId:
      z.uuid().optional(),

    monitoringType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    vitalSignType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    name:
      z
        .string()
        .trim()
        .max(300)
        .optional(),

    code:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    alertLevel:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    observedFrom:
      dateTime.optional(),

    observedTo:
      dateTime.optional(),

    recordedBy:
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
  })
  .superRefine(
    (data, ctx) => {
      if (
        data.observedFrom &&
        data.observedTo
      ) {
        const from =
          new Date(
            data.observedFrom
          ).getTime();

        const to =
          new Date(
            data.observedTo
          ).getTime();

        if (
          to < from
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'observedTo',
            ],
            message:
              'observedTo must not be earlier than observedFrom.',
          });
        }
      }
    }
  );

export type CreateIcuMonitoringInput =
  z.infer<
    typeof createIcuMonitoringSchema
  >;

export type UpdateIcuMonitoringInput =
  z.infer<
    typeof updateIcuMonitoringSchema
  >;

export type SearchIcuMonitoringInput =
  z.infer<
    typeof searchIcuMonitoringSchema
  >;
