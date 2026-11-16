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

const textField = (
  min: number,
  max: number
) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max);

export const nursingTaskStatusSchema =
  z.enum([
    'pending',
    'in_progress',
    'completed',
    'cancelled',
  ]);

export const nursingTaskPrioritySchema =
  z.enum([
    'low',
    'normal',
    'high',
    'urgent',
  ]);

/**
 * CREATE
 *
 * completedAt is allowed only when the
 * client explicitly creates a completed task.
 *
 * For normal task creation:
 * status defaults to pending.
 */
export const createNursingTaskSchema =
  z
    .object({
      patientId: z.uuid(),

      encounterId:
        optionalUuid,

      assignedToStaffId:
        optionalUuid,

      createdByStaffId:
        optionalUuid,

      taskType:
        textField(1, 100),

      description:
        textField(1, 2000),

      priority:
        nursingTaskPrioritySchema
          .optional()
          .nullable(),

      status:
        nursingTaskStatusSchema
          .optional(),

      dueAt:
        optionalDateTime,

      completedAt:
        optionalDateTime,

      resultNote:
        z
          .string()
          .trim()
          .max(4000)
          .optional()
          .nullable(),
    })
    .superRefine((data, ctx) => {
      /*
       * completedAt may only be supplied
       * for a completed task.
       */
      if (
        data.status !== 'completed' &&
        data.completedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['completedAt'],
          message:
            'completedAt can only be provided when status is completed.',
        });
      }

      /*
       * If creating a task directly as completed,
       * completedAt must be supplied.
       */
      if (
        data.status === 'completed' &&
        !data.completedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['completedAt'],
          message:
            'completedAt is required when creating a completed task.',
        });
      }
    });

/**
 * UPDATE
 *
 * Important:
 *
 * status = completed
 * does NOT require completedAt from the client.
 *
 * The service automatically generates completedAt.
 *
 * This prevents the validation layer from
 * blocking the lifecycle transition.
 */
export const updateNursingTaskSchema =
  z
    .object({
      patientId:
        z
          .uuid()
          .optional(),

      encounterId:
        optionalUuid,

      assignedToStaffId:
        optionalUuid,

      createdByStaffId:
        optionalUuid,

      taskType:
        textField(1, 100)
          .optional(),

      description:
        textField(1, 2000)
          .optional(),

      priority:
        nursingTaskPrioritySchema
          .optional()
          .nullable(),

      status:
        nursingTaskStatusSchema
          .optional(),

      dueAt:
        optionalDateTime,

      completedAt:
        optionalDateTime,

      resultNote:
        z
          .string()
          .trim()
          .max(4000)
          .optional()
          .nullable(),
    })
    .superRefine((data, ctx) => {
      /*
       * The API is allowed to automatically
       * generate completedAt when status becomes
       * completed.
       *
       * Therefore:
       *
       * {
       *   status: "completed"
       * }
       *
       * is VALID.
       */

      /*
       * But completedAt must never be supplied
       * for a non-completed status.
       */
      if (
        data.status !== undefined &&
        data.status !== 'completed' &&
        data.completedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['completedAt'],
          message:
            'completedAt can only be provided when status is completed.',
        });
      }
    });

/**
 * SEARCH / LIST
 */
export const searchNursingTasksSchema =
  z.object({
    patientId:
      z
        .uuid()
        .optional(),

    encounterId:
      z
        .uuid()
        .optional(),

    assignedToStaffId:
      z
        .uuid()
        .optional(),

    createdByStaffId:
      z
        .uuid()
        .optional(),

    status:
      nursingTaskStatusSchema
        .optional(),

    priority:
      nursingTaskPrioritySchema
        .optional(),

    taskType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    limit:
      z
        .coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(50),

    offset:
      z
        .coerce
        .number()
        .int()
        .min(0)
        .default(0),
  });

export type CreateNursingTaskInput =
  z.infer<
    typeof createNursingTaskSchema
  >;

export type UpdateNursingTaskInput =
  z.infer<
    typeof updateNursingTaskSchema
  >;

export type SearchNursingTasksInput =
  z.infer<
    typeof searchNursingTasksSchema
  >;