import { z } from 'zod';
import { passwordRuleProblem } from '@/lib/password-rule';

const optionalNullableText = (max: number) =>
  z.string().trim().max(max).nullable().optional();

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD.')
  .nullable()
  .optional();

export const profileUpdateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  middleName: optionalNullableText(100),
  lastName: optionalNullableText(100),
  preferredName: optionalNullableText(100),
  sexAtBirth: optionalNullableText(30),
  genderIdentity: optionalNullableText(50),
  dateOfBirth: dateSchema,
  maritalStatus: optionalNullableText(50),
  nationality: optionalNullableText(80),
  occupation: optionalNullableText(120),
  preferredLanguage: optionalNullableText(20),
  email: z.string().trim().email().max(320).optional(),
  phone: z.string().trim().min(7).max(40).optional(),
  address: optionalNullableText(300),
  emergencyContactName: optionalNullableText(150),
  emergencyContactPhone: optionalNullableText(40),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().max(200),
    confirmPassword: z.string().max(200),
  })
  .superRefine((value, ctx) => {
    // One password rule for staff accounts (src/lib/password-rule.ts).
    const problem = passwordRuleProblem(value.newPassword);
    if (problem) ctx.addIssue({ code: 'custom', path: ['newPassword'], message: problem });
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'New password and confirmation do not match.',
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from current password.',
  });
