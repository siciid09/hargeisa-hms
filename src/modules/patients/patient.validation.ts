import { z } from 'zod';

const optionalPatientText = z.preprocess(
  (value) => typeof value === 'string' ? value.trim() || null : value,
  z.string().max(160).nullable().optional(),
);

const optionalPatientDate = z.preprocess(
  (value) => typeof value === 'string' ? value.trim() || null : value,
  z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date.')
    .refine((value) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
    }, 'Enter a valid calendar date.')
    // Date of birth cannot be after today's date in Hargeisa.
    .refine((value) => value <= new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date()), 'Date of birth cannot be in the future.')
    .nullable()
    .optional(),
);

/** Fields intentionally editable in the management patient workflow. */
export const PatientManagementWriteSchema = z.strictObject({
  first_name: z.string().trim().min(1, 'First name is required.').max(160),
  middle_name: optionalPatientText,
  last_name: optionalPatientText,
  preferred_name: optionalPatientText,
  sex_at_birth: optionalPatientText,
  gender_identity: optionalPatientText,
  date_of_birth: optionalPatientDate,
  date_of_birth_estimated: z.boolean().optional(),
  marital_status: optionalPatientText,
  nationality: optionalPatientText,
  occupation: optionalPatientText,
  preferred_language: optionalPatientText,
  blood_group: optionalPatientText,
  rhesus_factor: optionalPatientText,
  /** Optional clan (owner decision 2026-11-18); stored in patients.metadata.clan. */
  clan: optionalPatientText,
  /** Owner decision 2026-11-30: why the patient has no phone; stored in patients.metadata.noPhoneReason. */
  no_phone_reason: optionalPatientText,
});

const PatientRegistrationContactSchema = z.strictObject({
  contact_type: z.enum(['phone', 'email']),
  contact_value: z.string().trim().min(1).max(254),
  label: optionalPatientText,
}).superRefine((value, context) => {
  const valid = value.contact_type === 'email'
    ? z.string().email().safeParse(value.contact_value).success
    : /^\+?[0-9().\-\s]{7,25}$/.test(value.contact_value);
  if (!valid) context.addIssue({ code: 'custom', path: ['contact_value'], message: `Enter a valid ${value.contact_type}.` });
});

const PatientRegistrationAddressSchema = z.strictObject({
  line1: optionalPatientText,
  line2: optionalPatientText,
  district: optionalPatientText,
  city: optionalPatientText,
  region: optionalPatientText,
  country_code: z.preprocess(
    (value) => typeof value === 'string' ? value.trim().toUpperCase() || null : value,
    z.string().length(2).nullable().optional(),
  ),
  postal_code: optionalPatientText,
});

const PatientRegistrationEmergencyContactSchema = z.strictObject({
  relationship_type: z.string().trim().min(1).max(120),
  full_name: z.string().trim().min(1).max(160),
  phone: z.preprocess(
    (value) => typeof value === 'string' ? value.trim() || null : value,
    z.string().regex(/^\+?[0-9().\-\s]{7,25}$/, 'Enter a valid phone number.').nullable().optional(),
  ),
  email: z.preprocess(
    (value) => typeof value === 'string' ? value.trim().toLowerCase() || null : value,
    z.string().email('Enter a valid email address.').max(254).nullable().optional(),
  ),
});

export const CreatePatientManagementSchema = PatientManagementWriteSchema.extend({
  contacts: z.array(PatientRegistrationContactSchema).max(2).optional(),
  address: PatientRegistrationAddressSchema.optional(),
  emergency_contact: PatientRegistrationEmergencyContactSchema.optional(),
  // Up to two emergency contacts (backlog 2026-11-21 item 6); emergency_contact is kept for older clients.
  emergency_contacts: z.array(PatientRegistrationEmergencyContactSchema).max(2).optional(),
}).refine((value) => (value.emergency_contact ? 1 : 0) + (value.emergency_contacts?.length ?? 0) <= 2, { message: 'Add at most two emergency contacts.', path: ['emergency_contacts'] });
/** Edit patient (fix notes 2026-11-24 G8): the same fields as Add patient. When contacts, address or
 *  emergency_contacts are sent they REPLACE the current ones (old rows are kept, marked inactive). */
export const UpdatePatientManagementSchema = PatientManagementWriteSchema
  .partial()
  .extend({
    contacts: z.array(PatientRegistrationContactSchema).max(2).optional(),
    address: PatientRegistrationAddressSchema.nullable().optional(),
    emergency_contacts: z.array(PatientRegistrationEmergencyContactSchema).max(2).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update.');

export const PatientManagementRecordSchema = z.object({
  id: z.string().uuid(),
  medical_record_number: z.string(),
  first_name: z.string(),
  middle_name: z.string().nullable(),
  last_name: z.string().nullable(),
  preferred_name: z.string().nullable(),
  sex_at_birth: z.string().nullable(),
  clan: z.string().nullable().optional(),
  no_phone_reason: z.string().nullable().optional(),
  gender_identity: z.string().nullable(),
  date_of_birth: z.string().nullable(),
  date_of_birth_estimated: z.boolean(),
  marital_status: z.string().nullable(),
  nationality: z.string().nullable(),
  occupation: z.string().nullable(),
  preferred_language: z.string().nullable(),
  blood_group: z.string().nullable(),
  rhesus_factor: z.string().nullable(),
  status: z.string(),
  // M1: identified, provisional (unidentified emergency patient) or merged (linked to the real record).
  identity_status: z.string().optional(),
  merged_into_patient_id: z.string().nullable().optional(),
  provisional_code: z.string().nullable().optional(),
  // M7: a baby registered from Maternity keeps a link to the mother.
  mother_patient_id: z.string().nullable().optional(),
  newborn_record_id: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

// =========================================================
// PATIENTS
// =========================================================
export const PatientSchema = z.object({
  id: z.string().uuid(),
  organization_id: z.string().uuid(),
  medical_record_number: z.string(),
  first_name: z.string(),
  middle_name: z.string().nullish(),
  last_name: z.string().nullish(),
  preferred_name: z.string().nullish(),
  sex_at_birth: z.string().nullish(),
  gender_identity: z.string().nullish(),
  date_of_birth: z.string().nullish(), // Strings used for date representation in JSON
  date_of_birth_estimated: z.boolean().default(false),
  marital_status: z.string().nullish(),
  nationality: z.string().nullish(),
  occupation: z.string().nullish(),
  preferred_language: z.string().nullish(),
  blood_group: z.string().nullish(),
  rhesus_factor: z.string().nullish(),
  deceased: z.boolean().default(false),
  deceased_at: z.string().nullish(),
  photo_storage_path: z.string().nullish(),
  status: z.string().default('active'),
  merged_into_patient_id: z.string().uuid().nullish(),
  metadata: z.record(z.string(), z.any()).default({}),
  created_at: z.string(),
  updated_at: z.string(),
});

// DTO for creating a patient (omits DB-generated fields)
export const CreatePatientSchema = PatientSchema.omit({
  id: true,
  created_at: true,
  updated_at: true,
});

export const UpdatePatientSchema = CreatePatientSchema.partial();

// =========================================================
// PATIENT IDENTIFIERS
// =========================================================
export const PatientIdentifierSchema = z.object({
  id: z.string().uuid(),
  patient_id: z.string().uuid(),
  identifier_type: z.string(),
  identifier_value: z.string(),
  issuer: z.string().nullish(),
  valid_from: z.string().nullish(),
  valid_until: z.string().nullish(),
  is_primary: z.boolean().default(false),
  active: z.boolean().default(true),
  created_at: z.string(),
});

export const CreatePatientIdentifierSchema = PatientIdentifierSchema.omit({ id: true, created_at: true });

// =========================================================
// PATIENT CONTACTS
// =========================================================
export const PatientContactSchema = z.object({
  id: z.string().uuid(),
  patient_id: z.string().uuid(),
  contact_type: z.string(), // phone, email
  contact_value: z.string(),
  label: z.string().nullish(),
  is_primary: z.boolean().default(false),
  active: z.boolean().default(true),
  created_at: z.string(),
});

export const CreatePatientContactSchema = PatientContactSchema.omit({ id: true, created_at: true });

// =========================================================
// PATIENT ADDRESSES
// =========================================================
export const PatientAddressSchema = z.object({
  id: z.string().uuid(),
  patient_id: z.string().uuid(),
  address_type: z.string().nullish(),
  line1: z.string().nullish(),
  line2: z.string().nullish(),
  district: z.string().nullish(),
  city: z.string().nullish(),
  region: z.string().nullish(),
  country_code: z.string().length(2).nullish(),
  postal_code: z.string().nullish(),
  is_primary: z.boolean().default(false),
  valid_from: z.string().nullish(),
  valid_until: z.string().nullish(),
  created_at: z.string(),
});

export const CreatePatientAddressSchema = PatientAddressSchema.omit({ id: true, created_at: true });

// =========================================================
// PATIENT RELATED PEOPLE
// =========================================================
export const PatientRelatedPersonSchema = z.object({
  id: z.string().uuid(),
  patient_id: z.string().uuid(),
  relationship_type: z.string(),
  full_name: z.string(),
  phone: z.string().nullish(),
  email: z.string().nullish(),
  address: z.string().nullish(),
  is_emergency_contact: z.boolean().default(false),
  is_guardian: z.boolean().default(false),
  is_next_of_kin: z.boolean().default(false),
  active: z.boolean().default(true),
  created_at: z.string(),
});

export const CreatePatientRelatedPersonSchema = PatientRelatedPersonSchema.omit({ id: true, created_at: true });

// =========================================================
// PATIENT PREFERENCES
// =========================================================
export const PatientPreferenceSchema = z.object({
  patient_id: z.string().uuid(),
  communication_language: z.string().nullish(),
  communication_method: z.string().nullish(),
  accessibility_needs: z.string().nullish(),
  religious_or_cultural_notes: z.string().nullish(),
  privacy_notes: z.string().nullish(),
  consent_to_sms: z.boolean().nullish(),
  consent_to_email: z.boolean().nullish(),
  metadata: z.record(z.string(), z.any()).default({}),
  updated_at: z.string(),
});

export const UpdatePatientPreferenceSchema = PatientPreferenceSchema.omit({ updated_at: true });

// =========================================================
// PATIENT FLAGS
// =========================================================
export const PatientFlagSchema = z.object({
  id: z.string().uuid(),
  patient_id: z.string().uuid(),
  flag_type: z.string(),
  severity: z.string().nullish(),
  title: z.string(),
  details: z.string().nullish(),
  starts_at: z.string(),
  ends_at: z.string().nullish(),
  active: z.boolean().default(true),
  created_by: z.string().uuid().nullish(),
  created_at: z.string(),
});

export const CreatePatientFlagSchema = PatientFlagSchema.omit({ id: true, created_at: true, starts_at: true });
