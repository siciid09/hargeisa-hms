// M7 (owner 2026-11-23): register a newborn as their own patient (own MRN), linked to the mother.
// The newborn record (NB-number) keeps mother_patient_id; this fills newborn_patient_id, adds the
// mother as the baby's first contact, and keeps motherPatientId in its metadata.
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { query, transaction } from '@/lib/database';
import type { PermissionCode } from '@/lib/authorization.types';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { patientService } from '@/modules/patients/patient.service';
import { nextEncounterNumber } from '@/modules/encounters/encounter.repository';

type NewbornRow = { id: string; newborn_number: string; birth_order: number; siblings: number; sex_at_birth: string | null; birth_at: Date | string | null; newborn_patient_id: string | null;
  mother_patient_id: string; m_first: string | null; m_middle: string | null; m_last: string | null; m_mrn: string | null };

const hargeisaDate = (value: Date | string | null) => value ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(value)) : null;

export async function registerNewbornAsPatient(organizationId: string, authUserId: string, newbornId: string) {
  const found = await query<NewbornRow>(`
    SELECT nb.id, nb.newborn_number, nb.birth_order, (SELECT count(*)::int FROM hms.newborn_records sib WHERE sib.delivery_id = nb.delivery_id) AS siblings, nb.sex_at_birth, nb.birth_at, nb.newborn_patient_id, nb.mother_patient_id,
           m.first_name AS m_first, m.middle_name AS m_middle, m.last_name AS m_last, m.medical_record_number AS m_mrn
      FROM hms.newborn_records nb JOIN hms.patients m ON m.id = nb.mother_patient_id AND m.organization_id = $2
     WHERE nb.id = $1`, [newbornId, organizationId]);
  const nb = found.rows[0];
  if (!nb) throw new NotFoundError('Newborn record was not found in this organization.');
  if (nb.newborn_patient_id) throw new ConflictError('This baby is already registered as a patient.');
  const motherName = [nb.m_first, nb.m_middle, nb.m_last].filter(Boolean).join(' ') || 'mother';
  const sex = nb.sex_at_birth === 'male' || nb.sex_at_birth === 'female' ? nb.sex_at_birth : 'unknown';
  // Somali naming: the family gives the name later; until then "Baby" + the mother's names, editable.
  const baby = await patientService.registerPatient(organizationId, authUserId, {
    first_name: 'Baby', middle_name: nb.m_first ?? null, last_name: nb.m_middle ?? null,
    // Note 101: 'Baby 2 of …' only for twins and more; a single baby is 'Baby of …'.
    preferred_name: `Baby ${nb.siblings > 1 ? `${nb.birth_order} ` : ''}of ${motherName}`.slice(0, 160),
    sex_at_birth: sex, date_of_birth: hargeisaDate(nb.birth_at), date_of_birth_estimated: false,
    // The mother is the baby's first contact (shown under Emergency Contact on the patient page).
    emergency_contacts: [{ relationship_type: 'mother', full_name: `${motherName}${nb.m_mrn ? ` (${nb.m_mrn})` : ''}`.slice(0, 160) }],
  });
  return transaction(async (client) => {
    const linked = await client.query(`UPDATE hms.newborn_records SET newborn_patient_id = $2 WHERE id = $1 AND newborn_patient_id IS NULL RETURNING id`, [nb.id, baby.id]);
    if (!linked.rowCount) throw new ConflictError('This baby was registered by someone else a moment ago. Reload the page.');
    await client.query(`UPDATE hms.patients SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('motherPatientId', $2::text, 'newbornRecordId', $3::text, 'newbornNumber', $4::text) WHERE id = $1`,
      [baby.id, nb.mother_patient_id, nb.id, nb.newborn_number]);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'newborn.registered_as_patient', entityType: 'newborn_records', entityId: nb.id, patientId: baby.id,
      newValues: { newbornPatientId: baby.id, motherPatientId: nb.mother_patient_id } });
    // Note 105: a baby born here gets its own inpatient visit at once (same facility and department as the
    // mother's visit), so tests, medicines or surgery can be asked for it.
    const mother = await client.query<{ id: string; facility_id: string; department_id: string | null; location_id: string | null }>(
      `SELECT e.id, e.facility_id, e.department_id, e.location_id FROM hms.newborn_records nb
       JOIN hms.encounters e ON e.id = nb.encounter_id OR (nb.encounter_id IS NULL AND e.patient_id = nb.mother_patient_id AND e.status = 'in_progress')
       WHERE nb.id = $1 ORDER BY (e.id = nb.encounter_id) DESC NULLS LAST, (e.encounter_type = 'inpatient') DESC, e.started_at DESC LIMIT 1`, [nb.id]);
    let visit: { id: string; encounterNumber: string } | null = null;
    if (mother.rows[0]) {
      const m = mother.rows[0];
      const encounterNumber = await nextEncounterNumber(organizationId, m.facility_id, client);
      const made = await client.query<{ id: string }>(`INSERT INTO hms.encounters (facility_id, patient_id, encounter_number, encounter_type, department_id, location_id, status, reason_for_visit, started_at, metadata)
        VALUES ($1, $2, $3, 'inpatient', $4, $5, 'in_progress', 'Newborn care (born in this hospital)', COALESCE($6::timestamptz, now()), $7::jsonb) RETURNING id`,
        [m.facility_id, baby.id, encounterNumber, m.department_id, m.location_id, nb.birth_at, JSON.stringify({ newbornRecordId: nb.id, motherEncounterId: m.id, source: 'newborn_registration' })]);
      visit = { id: made.rows[0].id, encounterNumber };
      await writeAuditEvent(client, { organizationId, authUserId, action: 'encounter.created_for_newborn', entityType: 'encounters', entityId: visit.id, patientId: baby.id,
        newValues: { encounterNumber, motherEncounterId: m.id } });
    }
    return { newbornId: nb.id, newbornNumber: nb.newborn_number, patientId: baby.id, medicalRecordNumber: baby.medical_record_number, motherPatientId: nb.mother_patient_id, motherName, motherMrn: nb.m_mrn, visitNumber: visit?.encounterNumber ?? null };
  });
}

/** POST /api/v1/newborns/{newbornId}/register-patient */
export async function registerNewbornAsPatientHandler(req: NextRequest, newbornId: string) {
  try {
    // Owner decision 2026-11-30: midwives and obstetricians (those who record deliveries) may do this too.
    // Only for a baby: they still cannot register other patients.
    const auth = await requirePermission(req, PERMISSIONS.PATIENTS.CREATE).catch((error) => {
      if (!(error instanceof ForbiddenError)) throw error;
      return requirePermission(req, 'deliveries.create' as PermissionCode);
    });
    if (!/^[0-9a-f-]{36}$/i.test(newbornId)) throw new ValidationError('Newborn id must be a valid identifier.');
    return successResponse(await registerNewbornAsPatient(auth.organizationId, auth.userId, newbornId), 201);
  } catch (error) { return errorResponse(error); }
}
