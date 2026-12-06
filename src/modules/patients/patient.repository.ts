import { PoolClient } from 'pg';
import { query } from '@/lib/database';

// 1. Import raw database row interfaces from the mapper
import {
  PatientRow, PatientContactRow, PatientPreferenceRow, PatientIdentifierRow, PatientAddressRow, PatientRelatedPersonRow, PatientFlagRow
} from './patient.mapper';

// 2. Import DTOs from the types file
import {
  CreatePatientDTO, UpdatePatientManagementDTO, CreatePatientContactDTO, UpdatePatientPreferenceDTO, CreatePatientIdentifierDTO, CreatePatientAddressDTO, CreatePatientRelatedPersonDTO, CreatePatientFlagDTO
} from './patient.types';
import { patientSearchSql } from '@/lib/search-sql';

const patientManagementColumns = [
  'id', 'medical_record_number', 'first_name', 'middle_name', 'last_name',
  'preferred_name', 'sex_at_birth', 'gender_identity', 'date_of_birth',
  'date_of_birth_estimated', 'marital_status', 'nationality', 'occupation',
  'preferred_language', 'blood_group', 'rhesus_factor', 'status', 'created_at', 'updated_at',
  'identity_status', 'merged_into_patient_id', `metadata->>'provisionalCode' AS provisional_code`, `metadata->>'motherPatientId' AS mother_patient_id`, `metadata->>'newbornRecordId' AS newborn_record_id`,
  `metadata->>'clan' AS clan`, `metadata->>'noPhoneReason' AS no_phone_reason`,
].join(', ');

const editablePatientColumns: Record<Exclude<keyof UpdatePatientManagementDTO, 'clan' | 'no_phone_reason'>, string> = {
  first_name: 'first_name', middle_name: 'middle_name', last_name: 'last_name',
  preferred_name: 'preferred_name', sex_at_birth: 'sex_at_birth', gender_identity: 'gender_identity',
  date_of_birth: 'date_of_birth', date_of_birth_estimated: 'date_of_birth_estimated',
  marital_status: 'marital_status', nationality: 'nationality', occupation: 'occupation',
  preferred_language: 'preferred_language', blood_group: 'blood_group', rhesus_factor: 'rhesus_factor',
};
export class PatientRepository {
  /**
   * Routes the query through the transaction client if provided,
   * otherwise uses the global pool.
   */
  private async executeQuery(text: string, params: unknown[], client?: PoolClient) {
    if (client) {
      return client.query(text, params);
    }
    return query(text, params);
  }

  // =========================================================
  // CORE PATIENT & MRN OPERATIONS
  // =========================================================

  async generateSequenceNumber(organizationId: string, sequenceKey: string, client?: PoolClient): Promise<string | null> {
    const queryText = `
      UPDATE hms.number_sequences
      SET next_value = next_value + 1
      WHERE organization_id = $1 AND sequence_key = $2
      RETURNING prefix, next_value - 1 as value, padding
    `;
    const result = await this.executeQuery(queryText, [organizationId, sequenceKey], client);
    if (result.rows.length === 0) return null;
    
    const { prefix, value, padding } = result.rows[0];
    const paddedValue = String(value).padStart(padding, '0');
    return `${prefix}${paddedValue}`;
  }

  async createPatient(data: CreatePatientDTO, client?: PoolClient): Promise<PatientRow> {
    const queryText = `
      INSERT INTO hms.patients (
        organization_id, medical_record_number, first_name, middle_name, last_name, 
        preferred_name, sex_at_birth, gender_identity, date_of_birth, date_of_birth_estimated, 
        marital_status, nationality, occupation, preferred_language, blood_group, 
        rhesus_factor, deceased, deceased_at, photo_storage_path, status, metadata
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21
      ) RETURNING ${patientManagementColumns};
    `;
    const values = [
      data.organization_id, data.medical_record_number, data.first_name, data.middle_name,
      data.last_name, data.preferred_name, data.sex_at_birth, data.gender_identity,
      data.date_of_birth, data.date_of_birth_estimated, data.marital_status, data.nationality,
      data.occupation, data.preferred_language, data.blood_group, data.rhesus_factor,
      data.deceased, data.deceased_at, data.photo_storage_path, data.status, data.metadata
    ];
    const result = await this.executeQuery(queryText, values, client);
    return result.rows[0];
  }

  async findPatientById(patientId: string, organizationId: string, client?: PoolClient): Promise<PatientRow | null> {
    const queryText = `
      SELECT ${patientManagementColumns} FROM hms.patients
      WHERE id = $1 AND organization_id = $2
    `;
    const result = await this.executeQuery(queryText, [patientId, organizationId], client);
    return result.rows[0] || null;
  }

  async updatePatient(patientId: string, organizationId: string, data: UpdatePatientManagementDTO, client?: PoolClient): Promise<PatientRow | null> {
    const fields: string[] = [];
    const values: unknown[] = [];
    let metadata = 'metadata';
    for (const [key, value] of Object.entries(data) as [keyof UpdatePatientManagementDTO, unknown][]) {
      if (value === undefined) continue;
      values.push(value);
      // These live in metadata: set the key, or drop it when cleared (one assignment for both).
      const metadataKey = key === 'clan' ? 'clan' : key === 'no_phone_reason' ? 'noPhoneReason' : null;
      if (metadataKey) metadata = `(CASE WHEN $${values.length}::text IS NULL THEN ${metadata} #- '{${metadataKey}}' ELSE ${metadata} || jsonb_build_object('${metadataKey}', $${values.length}::text) END)`;
      else fields.push(`${editablePatientColumns[key as keyof typeof editablePatientColumns]} = $${values.length}`);
    }
    if (metadata !== 'metadata') fields.push(`metadata = ${metadata}`);
    if (fields.length === 0) return this.findPatientById(patientId, organizationId, client);
    values.push(patientId, organizationId);
    const result = await this.executeQuery(
      `UPDATE hms.patients SET ${fields.join(', ')}, updated_at = now()
       WHERE id = $${values.length - 1} AND organization_id = $${values.length}
       RETURNING ${patientManagementColumns}`,
      values,
      client,
    );
    return result.rows[0] ?? null;
  }

  async findAppUserIdByAuthUserId(authUserId: string, client: PoolClient): Promise<string | null> {
    const result = await this.executeQuery(
      `SELECT id FROM hms.app_users WHERE auth_user_id = $1 AND status = 'active' LIMIT 1`,
      [authUserId],
      client,
    );
    return result.rows[0]?.id ?? null;
  }

  async writePatientAuditLog(client: PoolClient, data: {
    organizationId: string; appUserId: string; patientId: string; action: string; oldValues: unknown; newValues: unknown;
  }): Promise<void> {
    await this.executeQuery(
      `INSERT INTO hms.audit_logs (
         organization_id, user_id, patient_id, action, entity_type, entity_id, old_values, new_values
       ) VALUES ($1, $2, $3, $4, 'patients', $3, $5::jsonb, $6::jsonb)`,
      [data.organizationId, data.appUserId, data.patientId, data.action, JSON.stringify(data.oldValues), JSON.stringify(data.newValues)],
      client,
    );
  }

  async getPatientActivity(patientId: string, organizationId: string) {
    const result = await this.executeQuery(
      `SELECT al.id, al.action, al.occurred_at,
        COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.last_name)), ''), u.username) AS actor_name
       FROM hms.audit_logs al
       JOIN hms.patients p ON p.id = al.patient_id AND p.organization_id = al.organization_id
       LEFT JOIN hms.app_users u ON u.id = al.user_id
       LEFT JOIN LATERAL (
         SELECT display_name, first_name, last_name
         FROM hms.staff
         WHERE user_id = u.id AND organization_id = al.organization_id
         ORDER BY updated_at DESC, id DESC
         LIMIT 1
       ) s ON true
       WHERE al.organization_id = $1 AND al.patient_id = $2
       ORDER BY al.occurred_at DESC, al.id DESC LIMIT 50`,
      [organizationId, patientId],
    );
    return result.rows as { id: string; action: string; occurred_at: Date | string; actor_name: string | null }[];
  }

  /** List / search; sex filters by sex at birth (female / male). Rows include the primary phone. */
  async searchPatients(organizationId: string, searchTerm: string, limit: number, offset: number, sex: string | null = null) {
    const normalizedSearch = searchTerm.trim() || null;
    const countQuery = `
      SELECT COUNT(*) FROM hms.patients p
      WHERE p.organization_id = $1
        AND ($2::text IS NULL OR ${patientSearchSql('p', '$2')}
          OR EXISTS (SELECT 1 FROM hms.patient_contacts pc WHERE pc.patient_id = p.id
            AND pc.active = true AND pc.contact_value ILIKE '%' || $2 || '%'))
        AND ($3::text IS NULL OR lower(p.sex_at_birth) = $3)
        AND p.identity_status <> 'merged'
    `;
    const dataQuery = `
      SELECT ${patientManagementColumns},
        (SELECT pc.contact_value FROM hms.patient_contacts pc WHERE pc.patient_id = p.id AND pc.active AND pc.contact_type = 'phone'
          ORDER BY pc.is_primary DESC, pc.id LIMIT 1) AS primary_phone
      FROM hms.patients p
      WHERE p.organization_id = $1
        AND ($2::text IS NULL OR ${patientSearchSql('p', '$2')}
          OR EXISTS (SELECT 1 FROM hms.patient_contacts pc WHERE pc.patient_id = p.id
            AND pc.active = true AND pc.contact_value ILIKE '%' || $2 || '%'))
        AND ($5::text IS NULL OR lower(p.sex_at_birth) = $5)
        AND p.identity_status <> 'merged'
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT $3 OFFSET $4
    `;
    const countResult = await this.executeQuery(countQuery, [organizationId, normalizedSearch, sex]);
    const result = await this.executeQuery(dataQuery, [organizationId, normalizedSearch, limit, offset, sex]);

    return {
      data: result.rows as PatientRow[],
      total: parseInt(countResult.rows[0].count, 10)
    };
  }

  // =========================================================
  // SUB-RESOURCES (TENANT-SCOPED USING INSERT...SELECT)
  // =========================================================

  async addContact(data: CreatePatientContactDTO, organizationId: string, client?: PoolClient): Promise<PatientContactRow | null> {
    const queryText = `
      INSERT INTO hms.patient_contacts (patient_id, contact_type, contact_value, label, is_primary, active)
      SELECT p.id, $2, $3, $4, $5, $6
      FROM hms.patients p
      WHERE p.id = $1 AND p.organization_id = $7
      RETURNING *;
    `;
    const values = [data.patient_id, data.contact_type, data.contact_value, data.label, data.is_primary, data.active, organizationId];
    const result = await this.executeQuery(queryText, values, client);
    return result.rows[0] || null;
  }

  async getContacts(patientId: string, organizationId: string): Promise<PatientContactRow[]> {
    const queryText = `
      SELECT c.* FROM hms.patient_contacts c
      JOIN hms.patients p ON p.id = c.patient_id
      WHERE c.patient_id = $1 AND p.organization_id = $2
      ORDER BY c.is_primary DESC, c.created_at DESC;
    `;
    const result = await this.executeQuery(queryText, [patientId, organizationId]);
    return result.rows;
  }

  async upsertPreferences(data: UpdatePatientPreferenceDTO, organizationId: string): Promise<PatientPreferenceRow | null> {
    const queryText = `
      INSERT INTO hms.patient_preferences (
        patient_id, communication_language, communication_method, accessibility_needs, 
        religious_or_cultural_notes, privacy_notes, consent_to_sms, consent_to_email, metadata
      )
      SELECT p.id, $2, $3, $4, $5, $6, $7, $8, $9
      FROM hms.patients p
      WHERE p.id = $1 AND p.organization_id = $10
      ON CONFLICT (patient_id) 
      DO UPDATE SET
        communication_language = EXCLUDED.communication_language,
        communication_method = EXCLUDED.communication_method,
        accessibility_needs = EXCLUDED.accessibility_needs,
        religious_or_cultural_notes = EXCLUDED.religious_or_cultural_notes,
        privacy_notes = EXCLUDED.privacy_notes,
        consent_to_sms = EXCLUDED.consent_to_sms,
        consent_to_email = EXCLUDED.consent_to_email,
        metadata = EXCLUDED.metadata,
        updated_at = NOW()
      RETURNING *;
    `;
    const values = [
      data.patient_id, data.communication_language, data.communication_method, 
      data.accessibility_needs, data.religious_or_cultural_notes, data.privacy_notes, 
      data.consent_to_sms, data.consent_to_email, data.metadata, organizationId
    ];
    const result = await this.executeQuery(queryText, values);
    return result.rows[0] || null;
  }

  async getPreferences(patientId: string, organizationId: string): Promise<PatientPreferenceRow | null> {
    const queryText = `
      SELECT pref.* FROM hms.patient_preferences pref
      JOIN hms.patients p ON p.id = pref.patient_id
      WHERE pref.patient_id = $1 AND p.organization_id = $2
    `;
    const result = await this.executeQuery(queryText, [patientId, organizationId]);
    return result.rows[0] || null;
  }

  async addAddress(data: CreatePatientAddressDTO, organizationId: string, client?: PoolClient): Promise<PatientAddressRow | null> {
    const queryText = `
      INSERT INTO hms.patient_addresses (
        patient_id, address_type, line1, line2, district, city, region, country_code, postal_code, is_primary, valid_from, valid_until
      )
      SELECT p.id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
      FROM hms.patients p
      WHERE p.id = $1 AND p.organization_id = $13
      RETURNING *;
    `;
    const values = [
      data.patient_id, data.address_type, data.line1, data.line2, data.district, data.city, 
      data.region, data.country_code, data.postal_code, data.is_primary, data.valid_from, data.valid_until, organizationId
    ];
    const result = await this.executeQuery(queryText, values, client);
    return result.rows[0] || null;
  }

  async getAddresses(patientId: string, organizationId: string): Promise<PatientAddressRow[]> {
    const queryText = `
      SELECT a.* FROM hms.patient_addresses a
      JOIN hms.patients p ON p.id = a.patient_id
      WHERE a.patient_id = $1 AND p.organization_id = $2
      ORDER BY a.is_primary DESC;
    `;
    const result = await this.executeQuery(queryText, [patientId, organizationId]);
    return result.rows;
  }

  async addIdentifier(data: CreatePatientIdentifierDTO, organizationId: string): Promise<PatientIdentifierRow | null> {
    const queryText = `
      INSERT INTO hms.patient_identifiers (
        patient_id, identifier_type, identifier_value, issuer, valid_from, valid_until, is_primary, active
      )
      SELECT p.id, $2, $3, $4, $5, $6, $7, $8
      FROM hms.patients p
      WHERE p.id = $1 AND p.organization_id = $9
      RETURNING *;
    `;
    const values = [
      data.patient_id, data.identifier_type, data.identifier_value, data.issuer, 
      data.valid_from, data.valid_until, data.is_primary, data.active, organizationId
    ];
    const result = await this.executeQuery(queryText, values);
    return result.rows[0] || null;
  }

  async getIdentifiers(patientId: string, organizationId: string): Promise<PatientIdentifierRow[]> {
    const queryText = `
      SELECT i.* FROM hms.patient_identifiers i
      JOIN hms.patients p ON p.id = i.patient_id
      WHERE i.patient_id = $1 AND p.organization_id = $2
      ORDER BY i.is_primary DESC;
    `;
    const result = await this.executeQuery(queryText, [patientId, organizationId]);
    return result.rows;
  }

  async addRelatedPerson(data: CreatePatientRelatedPersonDTO, organizationId: string, client?: PoolClient): Promise<PatientRelatedPersonRow | null> {
    const queryText = `
      INSERT INTO hms.patient_related_people (
        patient_id, relationship_type, full_name, phone, email, address, is_emergency_contact, is_guardian, is_next_of_kin, active
      )
      SELECT p.id, $2, $3, $4, $5, $6, $7, $8, $9, $10
      FROM hms.patients p
      WHERE p.id = $1 AND p.organization_id = $11
      RETURNING *;
    `;
    const values = [
      data.patient_id, data.relationship_type, data.full_name, data.phone, data.email, 
      data.address, data.is_emergency_contact, data.is_guardian, data.is_next_of_kin, data.active, organizationId
    ];
    const result = await this.executeQuery(queryText, values, client);
    return result.rows[0] || null;
  }

  async getRelatedPeople(patientId: string, organizationId: string): Promise<PatientRelatedPersonRow[]> {
    const queryText = `
      SELECT r.* FROM hms.patient_related_people r
      JOIN hms.patients p ON p.id = r.patient_id
      WHERE r.patient_id = $1 AND p.organization_id = $2
    `;
    const result = await this.executeQuery(queryText, [patientId, organizationId]);
    return result.rows;
  }

  async addFlag(data: CreatePatientFlagDTO, organizationId: string): Promise<PatientFlagRow | null> {
    const queryText = `
      INSERT INTO hms.patient_flags (
        patient_id, flag_type, severity, title, details, starts_at, ends_at, active, created_by
      )
      SELECT p.id, $2, $3, $4, $5, NOW(), $6, $7, $8
      FROM hms.patients p
      WHERE p.id = $1 AND p.organization_id = $9
      RETURNING *;
    `;
    const values = [
      data.patient_id, data.flag_type, data.severity, data.title, data.details, 
      data.ends_at, data.active, data.created_by, organizationId
    ];
    const result = await this.executeQuery(queryText, values);
    return result.rows[0] || null;
  }

  async getFlags(patientId: string, organizationId: string): Promise<PatientFlagRow[]> {
    const queryText = `
      SELECT f.* FROM hms.patient_flags f
      JOIN hms.patients p ON p.id = f.patient_id
      WHERE f.patient_id = $1 AND p.organization_id = $2
      ORDER BY f.starts_at DESC;
    `;
    const result = await this.executeQuery(queryText, [patientId, organizationId]);
    return result.rows;
  }
}

export const patientRepository = new PatientRepository();
