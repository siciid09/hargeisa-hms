import { query } from '@/lib/database';

interface AppUserRow {
  id: string;
  auth_user_id: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  locale: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | Date;
  updated_at: string | Date;
}

interface PatientRow {
  id: string;
  organization_id: string;
  medical_record_number: string;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  sex_at_birth: string | null;
  gender_identity: string | null;
  date_of_birth: string | Date | null;
  date_of_birth_estimated: boolean;
  marital_status: string | null;
  nationality: string | null;
  occupation: string | null;
  preferred_language: string | null;
  blood_group: string | null;
  rhesus_factor: string | null;
  photo_storage_path: string | null;
  status: string;
  metadata: Record<string, unknown> | null;
  created_at: string | Date;
  updated_at: string | Date;
}

type SqlParam =
  | string
  | number
  | boolean
  | null
  | Record<string, unknown>
  | Date;

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : value;
}

export async function findAppUserByAuthUserId(
  authUserId: string,
): Promise<AppUserRow | null> {
  const result = await query<AppUserRow>(
    `
      SELECT
        id,
        auth_user_id,
        username,
        email,
        phone,
        status,
        locale,
        metadata,
        created_at,
        updated_at
      FROM hms.app_users
      WHERE auth_user_id = $1
      LIMIT 1;
    `,
    [authUserId],
  );

  return result.rows[0] ?? null;
}

export async function findPatientById(
  patientId: string,
): Promise<PatientRow | null> {
  const result = await query<PatientRow>(
    `
      SELECT
        id,
        organization_id,
        medical_record_number,
        first_name,
        middle_name,
        last_name,
        preferred_name,
        sex_at_birth,
        gender_identity,
        date_of_birth,
        date_of_birth_estimated,
        marital_status,
        nationality,
        occupation,
        preferred_language,
        blood_group,
        rhesus_factor,
        photo_storage_path,
        status,
        metadata,
        created_at,
        updated_at
      FROM hms.patients
      WHERE id = $1
      LIMIT 1;
    `,
    [patientId],
  );

  return result.rows[0] ?? null;
}

export async function getPatientStats(
  patientId: string,
): Promise<{ appointmentsCount: number; visitsCount: number }> {
  const result = await query<{
    appointments_count: string | number;
    visits_count: string | number;
  }>(
    `
      SELECT
        (
          SELECT COUNT(*)
          FROM hms.appointments a
          WHERE a.patient_id = $1
        ) AS appointments_count,
        (
          SELECT COUNT(*)
          FROM hms.encounters e
          WHERE e.patient_id = $1
        ) AS visits_count;
    `,
    [patientId],
  );

  const row = result.rows[0];

  return {
    appointmentsCount: Number(row?.appointments_count ?? 0),
    visitsCount: Number(row?.visits_count ?? 0),
  };
}

export async function updateAppUserProfile(
  appUserId: string,
  data: {
    email: string | null;
    phone: string | null;
    locale?: string | null;
    metadata: Record<string, unknown>;
  },
): Promise<AppUserRow> {
  const result = await query<AppUserRow>(
    `
      UPDATE hms.app_users
      SET
        email = $2,
        phone = $3,
        locale = COALESCE($4, locale),
        metadata = $5::jsonb,
        updated_at = now()
      WHERE id = $1
      RETURNING
        id,
        auth_user_id,
        username,
        email,
        phone,
        status,
        locale,
        metadata,
        created_at,
        updated_at;
    `,
    [
      appUserId,
      data.email,
      data.phone,
      data.locale ?? null,
      JSON.stringify(data.metadata),
    ],
  );

  const row = result.rows[0];

  if (!row) {
    throw new Error('Application account could not be updated.');
  }

  return row;
}

export async function updatePatientProfile(
  patientId: string,
  data: {
    firstName?: string;
    middleName?: string | null;
    lastName?: string | null;
    preferredName?: string | null;
    sexAtBirth?: string | null;
    genderIdentity?: string | null;
    dateOfBirth?: string | null;
    maritalStatus?: string | null;
    nationality?: string | null;
    occupation?: string | null;
    preferredLanguage?: string | null;
    metadata: Record<string, unknown>;
  },
): Promise<PatientRow> {
  const result = await query<PatientRow>(
    `
      UPDATE hms.patients
      SET
        first_name = COALESCE($2, first_name),
        middle_name = CASE WHEN $3::boolean THEN $4 ELSE middle_name END,
        last_name = CASE WHEN $5::boolean THEN $6 ELSE last_name END,
        preferred_name = CASE WHEN $7::boolean THEN $8 ELSE preferred_name END,
        sex_at_birth = CASE WHEN $9::boolean THEN $10 ELSE sex_at_birth END,
        gender_identity = CASE WHEN $11::boolean THEN $12 ELSE gender_identity END,
        date_of_birth = CASE WHEN $13::boolean THEN $14::date ELSE date_of_birth END,
        marital_status = CASE WHEN $15::boolean THEN $16 ELSE marital_status END,
        nationality = CASE WHEN $17::boolean THEN $18 ELSE nationality END,
        occupation = CASE WHEN $19::boolean THEN $20 ELSE occupation END,
        preferred_language = CASE WHEN $21::boolean THEN $22 ELSE preferred_language END,
        metadata = $23::jsonb,
        updated_at = now()
      WHERE id = $1
      RETURNING
        id,
        organization_id,
        medical_record_number,
        first_name,
        middle_name,
        last_name,
        preferred_name,
        sex_at_birth,
        gender_identity,
        date_of_birth,
        date_of_birth_estimated,
        marital_status,
        nationality,
        occupation,
        preferred_language,
        blood_group,
        rhesus_factor,
        photo_storage_path,
        status,
        metadata,
        created_at,
        updated_at;
    `,
    [
      patientId,
      data.firstName ?? null,
      data.middleName !== undefined,
      data.middleName ?? null,
      data.lastName !== undefined,
      data.lastName ?? null,
      data.preferredName !== undefined,
      data.preferredName ?? null,
      data.sexAtBirth !== undefined,
      data.sexAtBirth ?? null,
      data.genderIdentity !== undefined,
      data.genderIdentity ?? null,
      data.dateOfBirth !== undefined,
      data.dateOfBirth ?? null,
      data.maritalStatus !== undefined,
      data.maritalStatus ?? null,
      data.nationality !== undefined,
      data.nationality ?? null,
      data.occupation !== undefined,
      data.occupation ?? null,
      data.preferredLanguage !== undefined,
      data.preferredLanguage ?? null,
      JSON.stringify(data.metadata),
    ],
  );

  const row = result.rows[0];

  if (!row) {
    throw new Error('Patient profile could not be updated.');
  }

  return row;
}

export async function writeAuditLog(data: {
  organizationId: string | null;
  appUserId: string;
  patientId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldValues: unknown;
  newValues: unknown;
  reason?: string | null;
}): Promise<void> {
  const params: SqlParam[] = [
    data.organizationId,
    data.appUserId,
    data.patientId,
    data.action,
    data.entityType,
    data.entityId,
    JSON.stringify(data.oldValues),
    JSON.stringify(data.newValues),
    data.reason ?? null,
  ];

  await query(
    `
      INSERT INTO hms.audit_logs (
        organization_id,
        user_id,
        patient_id,
        action,
        entity_type,
        entity_id,
        old_values,
        new_values,
        reason
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7::jsonb,
        $8::jsonb,
        $9
      );
    `,
    params,
  );
}

export function mapAppUser(row: AppUserRow) {
  return {
    id: row.id,
    authUserId: row.auth_user_id,
    username: row.username,
    email: row.email,
    phone: row.phone,
    status: row.status,
    locale: row.locale,
    metadata: row.metadata ?? {},
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function mapPatient(row: PatientRow) {
  const metadata = row.metadata ?? {};

  return {
    id: row.id,
    organizationId: row.organization_id,
    medicalRecordNumber: row.medical_record_number,
    firstName: row.first_name,
    middleName: row.middle_name,
    lastName: row.last_name,
    preferredName: row.preferred_name,
    sexAtBirth: row.sex_at_birth,
    genderIdentity: row.gender_identity,
    dateOfBirth:
      row.date_of_birth instanceof Date
        ? row.date_of_birth.toISOString().slice(0, 10)
        : row.date_of_birth,
    dateOfBirthEstimated: row.date_of_birth_estimated,
    maritalStatus: row.marital_status,
    nationality: row.nationality,
    occupation: row.occupation,
    preferredLanguage: row.preferred_language,
    bloodGroup: row.blood_group,
    rhesusFactor: row.rhesus_factor,
    photoStoragePath: row.photo_storage_path,
    status: row.status,
    address:
      typeof metadata.address === 'string' ? metadata.address : null,
    emergencyContactName:
      typeof metadata.emergencyContactName === 'string'
        ? metadata.emergencyContactName
        : typeof metadata.emergency_contact_name === 'string'
          ? metadata.emergency_contact_name
          : null,
    emergencyContactPhone:
      typeof metadata.emergencyContactPhone === 'string'
        ? metadata.emergencyContactPhone
        : typeof metadata.emergency_contact_phone === 'string'
          ? metadata.emergency_contact_phone
          : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}
