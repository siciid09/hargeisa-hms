import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const text255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const text100 = z
  .string()
  .trim()
  .min(1)
  .max(100);

const longText = z
  .string()
  .trim()
  .max(5000)
  .nullable()
  .optional();

const metadataSchema = z
  .record(
    z.string(),
    z.unknown()
  )
  .default({});

export const serviceRequestStatusSchema =
  z
    .string()
    .trim()
    .min(1)
    .max(50);

export const serviceRequestIntentSchema =
  z
    .string()
    .trim()
    .min(1)
    .max(50);

export const createServiceRequestSchema = z
  .object({
    facilityId:
      uuidSchema,

    patientId:
      uuidSchema,

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    requestNumber:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    requestType:
      text100,

    category:
      text255,

    serviceCode:
      text255,

    serviceName:
      z
        .string()
        .trim()
        .min(1)
        .max(255),

    status:
      serviceRequestStatusSchema
        .default('active'),

    intent:
      serviceRequestIntentSchema
        .default('order'),

    priority:
      text255,

    requestedByStaffId:
      uuidSchema
        .nullable()
        .optional(),

    requestedDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    performerDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    performerStaffId:
      uuidSchema
        .nullable()
        .optional(),

    requestedAt:
      dateTimeSchema
        .optional(),

    scheduledAt:
      dateTimeSchema
        .nullable()
        .optional(),

    reason:
      longText,

    clinicalInformation:
      longText,

    instructions:
      longText,

    completedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    cancelledAt:
      dateTimeSchema
        .nullable()
        .optional(),

    cancellationReason:
      longText,

    metadata:
      metadataSchema,
  })
  .refine(
    (data) => {
      if (
        data.scheduledAt == null ||
        data.requestedAt == null
      ) {
        return true;
      }

      return (
        data.requestedAt <=
        data.scheduledAt
      );
    },
    {
      message:
        'requestedAt must be earlier than or equal to scheduledAt.',
      path: ['scheduledAt'],
    }
  )
  .refine(
    (data) => {
      if (
        data.completedAt == null ||
        data.requestedAt == null
      ) {
        return true;
      }

      return (
        data.requestedAt <=
        data.completedAt
      );
    },
    {
      message:
        'requestedAt must be earlier than or equal to completedAt.',
      path: ['completedAt'],
    }
  )
  .refine(
    (data) => {
      if (
        data.status === 'cancelled'
      ) {
        return (
          data.cancelledAt != null
        );
      }

      return true;
    },
    {
      message:
        'Cancelled service requests must have cancelledAt.',
      path: ['cancelledAt'],
    }
  )
  .refine(
    (data) => {
      if (
        data.status === 'completed'
      ) {
        return (
          data.completedAt != null
        );
      }

      return true;
    },
    {
      message:
        'Completed service requests must have completedAt.',
      path: ['completedAt'],
    }
  );

export const updateServiceRequestSchema = z
  .object({
    facilityId:
      uuidSchema
        .optional(),

    patientId:
      uuidSchema
        .optional(),

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    requestNumber:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    requestType:
      text100
        .optional(),

    category:
      text255,

    serviceCode:
      text255,

    serviceName:
      z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional(),

    status:
      serviceRequestStatusSchema
        .optional(),

    intent:
      serviceRequestIntentSchema
        .optional(),

    priority:
      text255,

    requestedByStaffId:
      uuidSchema
        .nullable()
        .optional(),

    requestedDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    performerDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    performerStaffId:
      uuidSchema
        .nullable()
        .optional(),

    scheduledAt:
      dateTimeSchema
        .nullable()
        .optional(),

    reason:
      longText,

    clinicalInformation:
      longText,

    instructions:
      longText,

    completedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    cancelledAt:
      dateTimeSchema
        .nullable()
        .optional(),

    cancellationReason:
      longText,

    metadata:
      z
        .record(
          z.string(),
          z.unknown()
        )
        .optional(),
  });

export const serviceRequestSearchSchema =
  z
    .object({
      facilityId:
        uuidSchema
          .optional(),

      patientId:
        uuidSchema
          .optional(),

      encounterId:
        uuidSchema
          .optional(),

      requestNumber:
        z
          .string()
          .trim()
          .max(100)
          .optional(),

      requestType:
        z
          .string()
          .trim()
          .max(100)
          .optional(),

      category:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      serviceCode:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      serviceName:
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

      intent:
        z
          .string()
          .trim()
          .max(50)
          .optional(),

      priority:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      requestedByStaffId:
        uuidSchema
          .optional(),

      requestedDepartmentId:
        uuidSchema
          .optional(),

      performerDepartmentId:
        uuidSchema
          .optional(),

      performerStaffId:
        uuidSchema
          .optional(),

      requestedFrom:
        dateTimeSchema
          .optional(),

      requestedTo:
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
          !data.requestedFrom ||
          !data.requestedTo
        ) {
          return true;
        }

        return (
          data.requestedFrom <=
          data.requestedTo
        );
      },
      {
        message:
          'requestedFrom must be earlier than or equal to requestedTo.',
        path: ['requestedFrom'],
      }
    );