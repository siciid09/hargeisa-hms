import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const nullableText100 = z
  .string()
  .trim()
  .max(100)
  .nullable()
  .optional();

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const nullableText1000 = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

const observationStatusSchema = z
  .string()
  .trim()
  .min(1)
  .max(50);

const finiteNumberSchema = z
  .number()
  .finite();

function hasObservationValue(
  data: {
    valueNumeric?: number | null;
    valueText?: string | null;
    valueBoolean?: boolean | null;
    valueDatetime?: string | null;
  }
): boolean {
  return (
    data.valueNumeric !== undefined &&
    data.valueNumeric !== null
  ) || (
    data.valueText !== undefined &&
    data.valueText !== null
  ) || (
    data.valueBoolean !== undefined &&
    data.valueBoolean !== null
  ) || (
    data.valueDatetime !== undefined &&
    data.valueDatetime !== null
  );
}

function countObservationValues(
  data: {
    valueNumeric?: number | null;
    valueText?: string | null;
    valueBoolean?: boolean | null;
    valueDatetime?: string | null;
  }
): number {
  let count = 0;

  if (
    data.valueNumeric !== undefined &&
    data.valueNumeric !== null
  ) {
    count++;
  }

  if (
    data.valueText !== undefined &&
    data.valueText !== null
  ) {
    count++;
  }

  if (
    data.valueBoolean !== undefined &&
    data.valueBoolean !== null
  ) {
    count++;
  }

  if (
    data.valueDatetime !== undefined &&
    data.valueDatetime !== null
  ) {
    count++;
  }

  return count;
}

export const createObservationSchema = z
  .object({
    patientId:
      uuidSchema,

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    requestedServiceId:
      uuidSchema
        .nullable()
        .optional(),

    codeSystem:
      nullableText100,

    code:
      nullableText255,

    name:
      z
        .string()
        .trim()
        .min(1)
        .max(255),

    category:
      nullableText100,

    valueNumeric:
      finiteNumberSchema
        .nullable()
        .optional(),

    valueText:
      z
        .string()
        .trim()
        .max(2000)
        .nullable()
        .optional(),

    valueBoolean:
      z
        .boolean()
        .nullable()
        .optional(),

    valueDatetime:
      dateTimeSchema
        .nullable()
        .optional(),

    unit:
      nullableText100,

    referenceRangeLow:
      finiteNumberSchema
        .nullable()
        .optional(),

    referenceRangeHigh:
      finiteNumberSchema
        .nullable()
        .optional(),

    interpretation:
      nullableText100,

    status:
      observationStatusSchema
        .default('final'),

    observedAt:
      dateTimeSchema
        .optional(),

    recordedBy:
      uuidSchema
        .nullable()
        .optional(),

    bodySite:
      nullableText100,

    method:
      nullableText100,

    note:
      nullableText1000,

    metadata:
      metadataSchema
        .default({}),
  })
  .superRefine(
    (data, ctx) => {
      if (
        !hasObservationValue(data)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['valueText'],
          message:
            'At least one observation value is required.',
        });
      }

      if (
        countObservationValues(data) > 1
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['valueText'],
          message:
            'Only one observation value type may be provided.',
        });
      }

      if (
        data.referenceRangeLow !== undefined &&
        data.referenceRangeLow !== null &&
        data.referenceRangeHigh !== undefined &&
        data.referenceRangeHigh !== null &&
        data.referenceRangeLow >
          data.referenceRangeHigh
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'referenceRangeLow',
          ],
          message:
            'referenceRangeLow must be less than or equal to referenceRangeHigh.',
        });
      }
    }
  );

export const updateObservationSchema = z
  .object({
    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    requestedServiceId:
      uuidSchema
        .nullable()
        .optional(),

    codeSystem:
      nullableText100,

    code:
      nullableText255,

    name:
      z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional(),

    category:
      nullableText100,

    valueNumeric:
      finiteNumberSchema
        .nullable()
        .optional(),

    valueText:
      z
        .string()
        .trim()
        .max(2000)
        .nullable()
        .optional(),

    valueBoolean:
      z
        .boolean()
        .nullable()
        .optional(),

    valueDatetime:
      dateTimeSchema
        .nullable()
        .optional(),

    unit:
      nullableText100,

    referenceRangeLow:
      finiteNumberSchema
        .nullable()
        .optional(),

    referenceRangeHigh:
      finiteNumberSchema
        .nullable()
        .optional(),

    interpretation:
      nullableText100,

    status:
      observationStatusSchema
        .optional(),

    observedAt:
      dateTimeSchema
        .optional(),

    recordedBy:
      uuidSchema
        .nullable()
        .optional(),

    bodySite:
      nullableText100,

    method:
      nullableText100,

    note:
      nullableText1000,

    metadata:
      metadataSchema
        .optional(),
  })
  .superRefine(
    (data, ctx) => {
      const suppliedValues = countObservationValues(
        data
      );

      if (
        suppliedValues > 1
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['valueText'],
          message:
            'Only one observation value type may be provided in an update.',
        });
      }

      if (
        data.referenceRangeLow !== undefined &&
        data.referenceRangeLow !== null &&
        data.referenceRangeHigh !== undefined &&
        data.referenceRangeHigh !== null &&
        data.referenceRangeLow >
          data.referenceRangeHigh
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [
            'referenceRangeLow',
          ],
          message:
            'referenceRangeLow must be less than or equal to referenceRangeHigh.',
        });
      }
    }
  );

export const observationSearchSchema =
  z.object({
    patientId:
      uuidSchema
        .optional(),

    encounterId:
      uuidSchema
        .optional(),

    requestedServiceId:
      uuidSchema
        .optional(),

    codeSystem:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    code:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    name:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    category:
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

    recordedBy:
      uuidSchema
        .optional(),

    observedFrom:
      dateTimeSchema
        .optional(),

    observedTo:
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
        data.observedFrom == null ||
        data.observedTo == null
      ) {
        return true;
      }

      return (
        data.observedFrom <=
        data.observedTo
      );
    },
    {
      message:
        'observedFrom must be earlier than or equal to observedTo.',
      path: [
        'observedFrom',
      ],
    }
  );