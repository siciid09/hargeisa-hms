import { z } from 'zod';

import { PROCEDURE_CREATE_STATUSES } from './procedure.workflow';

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

const nullableText2000 = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

const statusSchema = z
  .string()
  .trim()
  .min(1)
  .max(50);

export const createProcedureSchema = z
  .object({
    patientId:
      uuidSchema,

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    serviceRequestId:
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

    // New records start scheduled/in progress, or completed when recorded after the
    // fact. Later changes go through the lifecycle actions.
    status:
      z
        .enum(PROCEDURE_CREATE_STATUSES)
        .default('completed'),

    performedStart:
      dateTimeSchema
        .nullable()
        .optional(),

    performedEnd:
      dateTimeSchema
        .nullable()
        .optional(),

    performerStaffId:
      uuidSchema
        .nullable()
        .optional(),

    locationId:
      uuidSchema
        .nullable()
        .optional(),

    reason:
      nullableText2000,

    outcome:
      nullableText2000,

    complications:
      nullableText2000,

    note:
      nullableText2000,

    metadata:
      metadataSchema
        .default({}),
  })
  .refine(
    (data) => {
      if (
        data.performedStart == null ||
        data.performedEnd == null
      ) {
        return true;
      }

      return (
        data.performedStart <=
        data.performedEnd
      );
    },
    {
      message:
        'performedStart must be earlier than or equal to performedEnd.',
      path: ['performedStart'],
    }
  );

export const updateProcedureSchema = z
  .object({
    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    serviceRequestId:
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

    status:
      statusSchema
        .optional(),

    performedStart:
      dateTimeSchema
        .nullable()
        .optional(),

    performedEnd:
      dateTimeSchema
        .nullable()
        .optional(),

    performerStaffId:
      uuidSchema
        .nullable()
        .optional(),

    locationId:
      uuidSchema
        .nullable()
        .optional(),

    reason:
      nullableText2000,

    outcome:
      nullableText2000,

    complications:
      nullableText2000,

    note:
      nullableText2000,

    metadata:
      metadataSchema
        .optional(),
  })
  .refine(
    (data) => {
      if (
        data.performedStart == null ||
        data.performedEnd == null
      ) {
        return true;
      }

      return (
        data.performedStart <=
        data.performedEnd
      );
    },
    {
      message:
        'performedStart must be earlier than or equal to performedEnd.',
      path: ['performedStart'],
    }
  );

export const procedureSearchSchema =
  z
    .object({
      patientId:
        uuidSchema
          .optional(),

      encounterId:
        uuidSchema
          .optional(),

      serviceRequestId:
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

      status:
        z
          .string()
          .trim()
          .max(50)
          .optional(),

      performerStaffId:
        uuidSchema
          .optional(),

      locationId:
        uuidSchema
          .optional(),

      performedFrom:
        dateTimeSchema
          .optional(),

      performedTo:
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
          data.performedFrom == null ||
          data.performedTo == null
        ) {
          return true;
        }

        return (
          data.performedFrom <=
          data.performedTo
        );
      },
      {
        message:
          'performedFrom must be earlier than or equal to performedTo.',
        path: ['performedFrom'],
      }
    );