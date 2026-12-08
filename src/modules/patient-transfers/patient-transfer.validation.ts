import { z } from 'zod';

const uuidSchema = z.uuid();
export const transferEncounterIdSchema = uuidSchema;

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const nullableLongText = z
  .string()
  .trim()
  .max(5000)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createPatientTransferSchema =
  z
    .object({
      facilityId:
        uuidSchema,

      patientId:
        uuidSchema,

      encounterId:
        uuidSchema,

      admissionId:
        uuidSchema
          .nullable()
          .optional(),

      transferNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      transferType:
        z
          .string()
          .trim()
          .min(1)
          .max(50),

      priority:
        nullableText255,

      fromFacilityId:
        uuidSchema
          .nullable()
          .optional(),

      toFacilityId:
        uuidSchema
          .nullable()
          .optional(),

      fromDepartmentId:
        uuidSchema
          .nullable()
          .optional(),

      toDepartmentId:
        uuidSchema
          .nullable()
          .optional(),

      fromLocationId:
        uuidSchema
          .nullable()
          .optional(),

      toLocationId:
        uuidSchema
          .nullable()
          .optional(),

      fromBedId:
        uuidSchema
          .nullable()
          .optional(),

      toBedId:
        uuidSchema
          .nullable()
          .optional(),

      requestedByStaffId:
        uuidSchema
          .nullable()
          .optional(),

      requestedAt:
        dateTimeSchema
          .optional(),

      reason:
        z
          .string()
          .trim()
          .min(1)
          .max(5000),

      clinicalSummary:
        nullableLongText,

      transportRequirements:
        nullableLongText,

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .default('requested'),

      acceptedByStaffId:
        uuidSchema
          .nullable()
          .optional(),

      acceptedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      departedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      arrivedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      completedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      cancelledAt:
        dateTimeSchema
          .nullable()
          .optional(),

      cancellationReason:
        nullableLongText,

      externalDestinationName:
        nullableText255,

      metadata:
        metadataSchema
          .default({}),
    })
    .refine(
      (data) => {
        if (
          !data.acceptedAt ||
          !data.departedAt
        ) {
          return true;
        }

        return (
          data.acceptedAt <=
          data.departedAt
        );
      },
      {
        message:
          'acceptedAt must be earlier than or equal to departedAt.',
        path: [
          'departedAt',
        ],
      }
    )
    .refine(
      (data) => {
        if (
          !data.departedAt ||
          !data.arrivedAt
        ) {
          return true;
        }

        return (
          data.departedAt <=
          data.arrivedAt
        );
      },
      {
        message:
          'departedAt must be earlier than or equal to arrivedAt.',
        path: [
          'arrivedAt',
        ],
      }
    )
    .refine(
      (data) => {
        if (
          !data.arrivedAt ||
          !data.completedAt
        ) {
          return true;
        }

        return (
          data.arrivedAt <=
          data.completedAt
        );
      },
      {
        message:
          'arrivedAt must be earlier than or equal to completedAt.',
        path: [
          'completedAt',
        ],
      }
    );

export const updatePatientTransferSchema =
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

      admissionId:
        uuidSchema
          .nullable()
          .optional(),

      transferNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      transferType:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      priority:
        nullableText255,

      fromFacilityId:
        uuidSchema
          .nullable()
          .optional(),

      toFacilityId:
        uuidSchema
          .nullable()
          .optional(),

      fromDepartmentId:
        uuidSchema
          .nullable()
          .optional(),

      toDepartmentId:
        uuidSchema
          .nullable()
          .optional(),

      fromLocationId:
        uuidSchema
          .nullable()
          .optional(),

      toLocationId:
        uuidSchema
          .nullable()
          .optional(),

      fromBedId:
        uuidSchema
          .nullable()
          .optional(),

      toBedId:
        uuidSchema
          .nullable()
          .optional(),

      requestedByStaffId:
        uuidSchema
          .nullable()
          .optional(),

      requestedAt:
        dateTimeSchema
          .optional(),

      reason:
        z
          .string()
          .trim()
          .min(1)
          .max(5000)
          .optional(),

      clinicalSummary:
        nullableLongText,

      transportRequirements:
        nullableLongText,

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      acceptedByStaffId:
        uuidSchema
          .nullable()
          .optional(),

      acceptedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      departedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      arrivedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      completedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      cancelledAt:
        dateTimeSchema
          .nullable()
          .optional(),

      cancellationReason:
        nullableLongText,

      externalDestinationName:
        nullableText255,

      metadata:
        metadataSchema
          .optional(),
    })
    .refine(
      (data) => {
        if (
          !data.acceptedAt ||
          !data.departedAt
        ) {
          return true;
        }

        return (
          data.acceptedAt <=
          data.departedAt
        );
      },
      {
        message:
          'acceptedAt must be earlier than or equal to departedAt.',
        path: [
          'departedAt',
        ],
      }
    )
    .refine(
      (data) => {
        if (
          !data.departedAt ||
          !data.arrivedAt
        ) {
          return true;
        }

        return (
          data.departedAt <=
          data.arrivedAt
        );
      },
      {
        message:
          'departedAt must be earlier than or equal to arrivedAt.',
        path: [
          'arrivedAt',
        ],
      }
    )
    .refine(
      (data) => {
        if (
          !data.arrivedAt ||
          !data.completedAt
        ) {
          return true;
        }

        return (
          data.arrivedAt <=
          data.completedAt
        );
      },
      {
        message:
          'arrivedAt must be earlier than or equal to completedAt.',
        path: [
          'completedAt',
        ],
      }
    );

export const patientTransferSearchSchema =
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

      admissionId:
        uuidSchema
          .optional(),

      transferNumber:
        z
          .string()
          .trim()
          .max(100)
          .optional(),

      transferType:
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

      status:
        z
          .string()
          .trim()
          .max(50)
          .optional(),

      fromFacilityId:
        uuidSchema
          .optional(),

      toFacilityId:
        uuidSchema
          .optional(),

      fromDepartmentId:
        uuidSchema
          .optional(),

      toDepartmentId:
        uuidSchema
          .optional(),

      fromBedId:
        uuidSchema
          .optional(),

      toBedId:
        uuidSchema
          .optional(),

      requestedByStaffId:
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
        path: [
          'requestedFrom',
        ],
      }
    );
