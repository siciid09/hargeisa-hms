import { z } from 'zod';

const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const email = z.string().trim().email().max(254).nullable().optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();

const providerFields = {
  employeeNumber: nullableText(120),
  firstName: z.string().trim().min(1).max(120),
  middleName: nullableText(120),
  lastName: nullableText(120),
  displayName: nullableText(200),
  phone: nullableText(60),
  email,
  employmentStatus: z.string().trim().min(1).max(80),
  professionalTitle: nullableText(160),
  licenseNumber: nullableText(160),
  licenseExpiryDate: date,
};

export const createProviderSchema = z.object({
  ...providerFields,
}).refine(
  (value) => Boolean(value.professionalTitle?.trim() || value.licenseNumber?.trim()),
  { message: 'A professional title or license number is required for the provider directory.', path: ['professionalTitle'] }
);

export const updateProviderSchema = z.object({
  ...providerFields,
  firstName: providerFields.firstName.optional(),
  employmentStatus: providerFields.employmentStatus.optional(),
}).partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: 'Provide at least one provider field to update.' }
);

export const providerSearchSchema = z.object({
  q: z.string().trim().max(120).optional(),
  departmentId: z.uuid().optional(),
  facilityId: z.uuid().optional(),
  employmentStatus: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(12),
});
