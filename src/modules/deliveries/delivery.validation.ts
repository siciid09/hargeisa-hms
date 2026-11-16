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

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createDeliverySchema =
  z
    .object({
      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      antenatalId:
        optionalUuid,

      laborId:
        optionalUuid,

      deliveryNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100),

      deliveryAt:
        dateTime,

      deliveryMode:
        z
          .string()
          .trim()
          .min(1)
          .max(200),

      indication:
        optionalText(5000),

      placeOfDelivery:
        optionalText(500),

      deliveringStaffId:
        optionalUuid,

      assistantStaffId:
        optionalUuid,

      anesthesiaType:
        optionalText(200),

      analgesiaGiven:
        optionalText(3000),

      episiotomy:
        z
          .boolean()
          .optional()
          .nullable(),

      perinealTearDegree:
        optionalText(200),

      placentaDeliveryAt:
        optionalDateTime,

      placentaComplete:
        z
          .boolean()
          .optional()
          .nullable(),

      estimatedBloodLossMl:
        z
          .number()
          .finite()
          .nonnegative()
          .optional()
          .nullable(),

      maternalComplications:
        optionalText(10000),

      maternalCondition:
        optionalText(5000),

      postpartumHemorrhage:
        z
          .boolean()
          .optional(),

      hemorrhageManagement:
        optionalText(10000),

      cordClamping:
        optionalText(500),

      cordComplications:
        optionalText(5000),

      cordBloodCollected:
        z
          .boolean()
          .optional(),

      numberOfNewborns:
        z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional(),

      birthSummary:
        optionalText(10000),

      immediateMaternalPlan:
        optionalText(10000),

      newbornPlan:
        optionalText(10000),

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      notes:
        optionalText(10000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.placentaDeliveryAt
        ) {
          const delivery =
            new Date(
              data.deliveryAt
            ).getTime();

          const placenta =
            new Date(
              data.placentaDeliveryAt
            ).getTime();

          if (
            placenta <
            delivery
          ) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'placentaDeliveryAt',
              ],
              message:
                'placentaDeliveryAt cannot be earlier than deliveryAt.',
            });
          }
        }

        if (
          data.postpartumHemorrhage ===
            true &&
          !data.hemorrhageManagement
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'hemorrhageManagement',
            ],
            message:
              'hemorrhageManagement is required when postpartumHemorrhage is true.',
          });
        }
      }
    );

export const updateDeliverySchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      antenatalId:
        optionalUuid,

      laborId:
        optionalUuid,

      deliveryNumber:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      deliveryAt:
        dateTime.optional(),

      deliveryMode:
        z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional(),

      indication:
        optionalText(5000),

      placeOfDelivery:
        optionalText(500),

      deliveringStaffId:
        optionalUuid,

      assistantStaffId:
        optionalUuid,

      anesthesiaType:
        optionalText(200),

      analgesiaGiven:
        optionalText(3000),

      episiotomy:
        z
          .boolean()
          .optional()
          .nullable(),

      perinealTearDegree:
        optionalText(200),

      placentaDeliveryAt:
        optionalDateTime,

      placentaComplete:
        z
          .boolean()
          .optional()
          .nullable(),

      estimatedBloodLossMl:
        z
          .number()
          .finite()
          .nonnegative()
          .optional()
          .nullable(),

      maternalComplications:
        optionalText(10000),

      maternalCondition:
        optionalText(5000),

      postpartumHemorrhage:
        z
          .boolean()
          .optional(),

      hemorrhageManagement:
        optionalText(10000),

      cordClamping:
        optionalText(500),

      cordComplications:
        optionalText(5000),

      cordBloodCollected:
        z
          .boolean()
          .optional(),

      numberOfNewborns:
        z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional(),

      birthSummary:
        optionalText(10000),

      immediateMaternalPlan:
        optionalText(10000),

      newbornPlan:
        optionalText(10000),

      status:
        z
          .string()
          .trim()
          .min(1)
          .max(50)
          .optional(),

      notes:
        optionalText(10000),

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
    );

export const searchDeliverySchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    antenatalId:
      z.uuid().optional(),

    laborId:
      z.uuid().optional(),

    deliveryNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    deliveryMode:
      z
        .string()
        .trim()
        .max(200)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    deliveringStaffId:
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
  });

export type CreateDeliveryInput =
  z.infer<
    typeof createDeliverySchema
  >;

export type UpdateDeliveryInput =
  z.infer<
    typeof updateDeliverySchema
  >;

export type SearchDeliveryInput =
  z.infer<
    typeof searchDeliverySchema
  >;