import {
  Patient,
  PatientIdentifier,
  PatientContact,
  PatientAddress,
  PatientRelatedPerson,
  PatientPreference,
  PatientFlag,
} from './patient.types';

// Raw database row interfaces
export interface PatientRow {
  id: string;
  organization_id: string;
  medical_record_number: string;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  sex_at_birth: string | null;
  /** From metadata.clan (management queries only). */
  clan?: string | null;
  /** From metadata.noPhoneReason (management queries only). */
  no_phone_reason?: string | null;
  gender_identity: string | null;
  date_of_birth: Date | null;
  date_of_birth_estimated: boolean;
  marital_status: string | null;
  nationality: string | null;
  occupation: string | null;
  preferred_language: string | null;
  blood_group: string | null;
  rhesus_factor: string | null;
  deceased: boolean;
  deceased_at: Date | null;
  photo_storage_path: string | null;
  status: string;
  merged_into_patient_id: string | null;
  identity_status?: string | null;
  provisional_code?: string | null;
  mother_patient_id?: string | null;
  /** Note 98: the birth record of a baby born here (metadata.newbornRecordId). */
  newborn_record_id?: string | null;
  metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface PatientIdentifierRow {
  id: string;
  patient_id: string;
  identifier_type: string;
  identifier_value: string;
  issuer: string | null;
  valid_from: Date | null;
  valid_until: Date | null;
  is_primary: boolean;
  active: boolean;
  created_at: Date;
}

export interface PatientContactRow {
  id: string;
  patient_id: string;
  contact_type: string;
  contact_value: string;
  label: string | null;
  is_primary: boolean;
  active: boolean;
  created_at: Date;
}

export interface PatientAddressRow {
  id: string;
  patient_id: string;
  address_type: string | null;
  line1: string | null;
  line2: string | null;
  district: string | null;
  city: string | null;
  region: string | null;
  country_code: string | null;
  postal_code: string | null;
  is_primary: boolean;
  valid_from: Date | null;
  valid_until: Date | null;
  created_at: Date;
}

export interface PatientRelatedPersonRow {
  id: string;
  patient_id: string;
  relationship_type: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  is_emergency_contact: boolean;
  is_guardian: boolean;
  is_next_of_kin: boolean;
  active: boolean;
  created_at: Date;
}

export interface PatientPreferenceRow {
  patient_id: string;
  communication_language: string | null;
  communication_method: string | null;
  accessibility_needs: string | null;
  religious_or_cultural_notes: string | null;
  privacy_notes: string | null;
  consent_to_sms: boolean | null;
  consent_to_email: boolean | null;
  metadata: Record<string, unknown>;
  updated_at: Date;
}

export interface PatientFlagRow {
  id: string;
  patient_id: string;
  flag_type: string;
  severity: string | null;
  title: string;
  details: string | null;
  starts_at: Date;
  ends_at: Date | null;
  active: boolean;
  created_by: string | null;
  created_at: Date;
}

// Mapper Functions
export function mapToPatientDTO(row: PatientRow): Patient {
  return {
    id: row.id,
    medical_record_number: row.medical_record_number,
    first_name: row.first_name,
    middle_name: row.middle_name,
    last_name: row.last_name,
    preferred_name: row.preferred_name,
    sex_at_birth: row.sex_at_birth,
    clan: row.clan ?? null,
    no_phone_reason: row.no_phone_reason ?? null,
    gender_identity: row.gender_identity,
    date_of_birth: row.date_of_birth ? row.date_of_birth.toISOString().split('T')[0] : null,
    date_of_birth_estimated: row.date_of_birth_estimated,
    marital_status: row.marital_status,
    nationality: row.nationality,
    occupation: row.occupation,
    preferred_language: row.preferred_language,
    blood_group: row.blood_group,
    rhesus_factor: row.rhesus_factor,
    status: row.status,
    identity_status: row.identity_status ?? 'identified',
    merged_into_patient_id: row.merged_into_patient_id ?? null,
    provisional_code: row.provisional_code ?? null,
    mother_patient_id: row.mother_patient_id ?? null,
    newborn_record_id: row.newborn_record_id ?? null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export function mapToPatientIdentifierDTO(row: PatientIdentifierRow): PatientIdentifier {
  return {
    ...row,
    valid_from: row.valid_from ? row.valid_from.toISOString().split('T')[0] : null,
    valid_until: row.valid_until ? row.valid_until.toISOString().split('T')[0] : null,
    created_at: row.created_at.toISOString(),
  };
}

export function mapToPatientContactDTO(row: PatientContactRow): PatientContact {
  return { ...row, created_at: row.created_at.toISOString() };
}

export function mapToPatientAddressDTO(row: PatientAddressRow): PatientAddress {
  return {
    ...row,
    valid_from: row.valid_from ? row.valid_from.toISOString().split('T')[0] : null,
    valid_until: row.valid_until ? row.valid_until.toISOString().split('T')[0] : null,
    created_at: row.created_at.toISOString(),
  };
}

export function mapToPatientRelatedPersonDTO(row: PatientRelatedPersonRow): PatientRelatedPerson {
  return { ...row, created_at: row.created_at.toISOString() };
}

export function mapToPatientPreferenceDTO(row: PatientPreferenceRow): PatientPreference {
  return { ...row, updated_at: row.updated_at.toISOString() };
}

export function mapToPatientFlagDTO(row: PatientFlagRow): PatientFlag {
  return {
    ...row,
    starts_at: row.starts_at.toISOString(),
    ends_at: row.ends_at ? row.ends_at.toISOString() : null,
    created_at: row.created_at.toISOString(),
  };
}
