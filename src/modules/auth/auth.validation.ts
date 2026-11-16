import { z } from 'zod';

const optionalEmail = z
  .string()
  .trim()
  .email()
  .max(320)
  .optional()
  .nullable();

const optionalDate = z
  .string()
  .trim()
  .regex(
    /^\d{4}-\d{2}-\d{2}$/,
    'Date must use YYYY-MM-DD format.'
  )
  .optional()
  .nullable();

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(
      1,
      'Email or phone number is required.'
    )
    .max(320),
  password: z
    .string()
    .min(
      1,
      'Password is required.'
    )
    .max(200),
});

export const registerSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(
      2,
      'Full name must contain at least 2 characters.'
    )
    .max(150),

  phone: z
    .string()
    .trim()
    .min(
      7,
      'Phone number is too short.'
    )
    .max(40),

  email: optionalEmail,

  password: z
    .string()
    .min(
      8,
      'Password must contain at least 8 characters.'
    )
    .max(200),

  dateOfBirth: optionalDate,

  sex: z
    .string()
    .trim()
    .max(50)
    .optional()
    .nullable(),

  address: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable(),

  emergencyContactName: z
    .string()
    .trim()
    .max(150)
    .optional()
    .nullable(),

  emergencyContactPhone: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable(),
});

export const refreshSchema = z.object({
  refreshToken: z
    .string()
    .trim()
    .min(
      1,
      'Refresh token is required.'
    ),
});

export type LoginInput =
  z.infer<typeof loginSchema>;

export type RegisterInput =
  z.infer<typeof registerSchema>;

export type RefreshInput =
  z.infer<typeof refreshSchema>;