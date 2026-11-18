import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const optionalText = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const reasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(5000);

const statusSchema = z
  .string()
  .trim()
  .min(1)
  .max(50);

export const createReferralSchema = z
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

    referralType:
      optionalText,

    fromDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    toDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    toOrganizationName:
      optionalText,

    referredByStaffId:
      uuidSchema
        .nullable()
        .optional(),

    reason:
      reasonSchema,

    priority:
      optionalText,

    status:
      statusSchema
        .default('requested'),

    referredAt:
      dateTimeSchema
        .optional(),

    acceptedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    completedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    notes:
      z
        .string()
        .trim()
        .max(5000)
        .nullable()
        .optional(),
  })
  .refine(
    (data) => {
      if (
        data.acceptedAt == null ||
        data.referredAt == null
      ) {
        return true;
      }

      return (
        data.referredAt <=
        data.acceptedAt
      );
    },
    {
      message:
        'referredAt must be earlier than or equal to acceptedAt.',
      path: ['acceptedAt'],
    }
  )
  .refine(
    (data) => {
      if (
        data.completedAt == null ||
        data.referredAt == null
      ) {
        return true;
      }

      return (
        data.referredAt <=
        data.completedAt
      );
    },
    {
      message:
        'referredAt must be earlier than or equal to completedAt.',
      path: ['completedAt'],
    }
  )
  .refine(
    (data) => {
      if (
        data.status === 'accepted'
      ) {
        return (
          data.acceptedAt != null
        );
      }

      return true;
    },
    {
      message:
        'Accepted referrals must have acceptedAt.',
      path: ['acceptedAt'],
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
        'Completed referrals must have completedAt.',
      path: ['completedAt'],
    }
  );

export const updateReferralSchema = z
  .object({
    patientId:
      uuidSchema
        .optional(),

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    serviceRequestId:
      uuidSchema
        .nullable()
        .optional(),

    referralType:
      optionalText,

    fromDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    toDepartmentId:
      uuidSchema
        .nullable()
        .optional(),

    toOrganizationName:
      optionalText,

    referredByStaffId:
      uuidSchema
        .nullable()
        .optional(),

    reason:
      reasonSchema
        .optional(),

    priority:
      optionalText,

    status:
      statusSchema
        .optional(),

    acceptedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    completedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    notes:
      z
        .string()
        .trim()
        .max(5000)
        .nullable()
        .optional(),
  });

export const referralSearchSchema =
  z
    .object({
      id:
        uuidSchema
          .optional(),

      patientId:
        uuidSchema
          .optional(),

      encounterId:
        uuidSchema
          .optional(),

      serviceRequestId:
        uuidSchema
          .optional(),

      referralType:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      fromDepartmentId:
        uuidSchema
          .optional(),

      toDepartmentId:
        uuidSchema
          .optional(),

      toOrganizationName:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      referredByStaffId:
        uuidSchema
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

      referredFrom:
        dateTimeSchema
          .optional(),

      referredTo:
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
          !data.referredFrom ||
          !data.referredTo
        ) {
          return true;
        }

        return (
          data.referredFrom <=
          data.referredTo
        );
      },
      {
        message:
          'referredFrom must be earlier than or equal to referredTo.',
        path: ['referredFrom'],
      }
    );