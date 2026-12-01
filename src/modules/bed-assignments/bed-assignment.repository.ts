import { markBedsForCleaning } from '@/modules/beds/bed-cleaning';
import {
  query,
  transaction,
} from '@/lib/database';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateBedAssignmentDTO,
} from './bed-assignment.types';

import type {
  BedAssignmentRow,
} from './bed-assignment.mapper';

export interface BedAssignmentSearchResult {
  rows: Array<
    BedAssignmentRow & {
      total_count:
        | string
        | number;
    }
  >;
  total: number;
}

export async function findAdmissionScope(
  admissionId: string,
  organizationId: string
): Promise<{
  id: string;
  patient_id: string;
  encounter_id: string;
  facility_id: string;
  status: string;
} | null> {
  const result =
    await query<{
      id: string;
      patient_id: string;
      encounter_id: string;
      facility_id: string;
      status: string;
    }>(
      `
        SELECT
          a.id,
          a.patient_id,
          a.encounter_id,
          e.facility_id,
          a.status
        FROM hms.admissions a
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          a.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        admissionId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.patients
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function bedBelongsToOrganization(
  bedId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT b.id
        FROM hms.beds b
        INNER JOIN hms.wards w
          ON w.id = b.ward_id
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        WHERE
          b.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        bedId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function bedBelongsToFacility(
  bedId: string,
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT b.id
        FROM hms.beds b
        INNER JOIN hms.wards w
          ON w.id = b.ward_id
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        WHERE
          b.id = $1
          AND f.id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        bedId,
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.staff
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findBedAssignmentById(
  organizationId: string,
  bedAssignmentId: string
): Promise<BedAssignmentRow | null> {
  const result =
    await query<BedAssignmentRow>(
      `
        SELECT
          ba.id,
          ba.admission_id,
          ba.patient_id,
          ba.bed_id,
          ba.assigned_by_staff_id,
          ba.starts_at,
          ba.ends_at,
          ba.status,
          ba.reason_for_change,
          ba.metadata,
          b.bed_number,
          b.bed_type,
          w.name AS ward_name,
          r.room_number,
          l.name AS location_name,
          bed_facility.name AS facility_name
        FROM hms.bed_assignments ba
        INNER JOIN hms.admissions a
          ON a.id = ba.admission_id
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        INNER JOIN hms.beds b ON b.id = ba.bed_id
        INNER JOIN hms.wards w ON w.id = b.ward_id
        INNER JOIN hms.facilities bed_facility ON bed_facility.id = w.facility_id AND bed_facility.organization_id = f.organization_id
        LEFT JOIN hms.rooms r ON r.id = b.room_id
        LEFT JOIN hms.locations l ON l.id = COALESCE(b.location_id, w.location_id)
        WHERE
          ba.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        bedAssignmentId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchBedAssignments(
  organizationId: string,
  options: {
    admissionId?: string; patientId?: string; bedId?: string; status?: string;
    assignedByStaffId?: string; startsFrom?: string; startsTo?: string; q?: string;
    limit: number; offset: number;
  }
): Promise<BedAssignmentSearchResult> {
  const values: unknown[] = [organizationId];
  let index = 2;
  let where = 'WHERE f.organization_id = $1';
  const add = (sql: string, value: unknown) => { where += ` AND ${sql.replace('$INDEX', `$${index}`)}`; values.push(value); index++; };
  if (options.admissionId) add('ba.admission_id = $INDEX', options.admissionId);
  if (options.patientId) add('ba.patient_id = $INDEX', options.patientId);
  if (options.bedId) add('ba.bed_id = $INDEX', options.bedId);
  if (options.status) add('ba.status = $INDEX', options.status);
  if (options.assignedByStaffId) add('ba.assigned_by_staff_id = $INDEX', options.assignedByStaffId);
  if (options.startsFrom) add('ba.starts_at >= $INDEX', options.startsFrom);
  if (options.startsTo) add('ba.starts_at <= $INDEX', options.startsTo);
  if (options.q) {
    where += ` AND (ba.status ILIKE $${index} OR ba.reason_for_change ILIKE $${index} OR b.bed_number ILIKE $${index} OR w.name ILIKE $${index} OR r.room_number ILIKE $${index})`;
    values.push(`%${options.q}%`); index++;
  }
  const limitIndex = index;
  values.push(options.limit, options.offset);
  const result = await query<BedAssignmentRow & { total_count: string | number }>(`
    SELECT ba.id, ba.admission_id, ba.patient_id, ba.bed_id, ba.assigned_by_staff_id,
      (SELECT COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) FROM hms.staff s WHERE s.id = ba.assigned_by_staff_id) AS assigned_by_name,
      ba.starts_at, ba.ends_at, ba.status, ba.reason_for_change, ba.metadata,
      b.bed_number, b.bed_type, w.name AS ward_name, r.room_number,
      l.name AS location_name, bed_facility.name AS facility_name,
      COUNT(*) OVER() AS total_count
    FROM hms.bed_assignments ba
    INNER JOIN hms.admissions a ON a.id = ba.admission_id
    INNER JOIN hms.encounters e ON e.id = a.encounter_id
    INNER JOIN hms.facilities f ON f.id = e.facility_id
    INNER JOIN hms.beds b ON b.id = ba.bed_id
    INNER JOIN hms.wards w ON w.id = b.ward_id
    INNER JOIN hms.facilities bed_facility ON bed_facility.id = w.facility_id AND bed_facility.organization_id = f.organization_id
    LEFT JOIN hms.rooms r ON r.id = b.room_id
    LEFT JOIN hms.locations l ON l.id = COALESCE(b.location_id, w.location_id)
    ${where}
    ORDER BY ba.starts_at DESC, ba.id DESC
    LIMIT $${limitIndex} OFFSET $${limitIndex + 1};
  `, values);
  return { rows: result.rows, total: result.rows.length ? Number(result.rows[0].total_count) : 0 };
}

export async function updateBedAssignment(
  organizationId: string,
  authUserId: string,
  bedAssignmentId: string,
  reasonForChange?: string | null
): Promise<BedAssignmentRow | null> {
  return transaction(async (client) => {
    const currentResult = await client.query<{ id: string; admission_id: string; patient_id: string; encounter_id: string; status: string; ends_at: string | Date | null }>(`
      SELECT ba.id, ba.admission_id, ba.patient_id, e.id AS encounter_id, ba.status, ba.ends_at
      FROM hms.bed_assignments ba
      INNER JOIN hms.admissions a ON a.id = ba.admission_id
      INNER JOIN hms.encounters e ON e.id = a.encounter_id
      INNER JOIN hms.facilities f ON f.id = e.facility_id
      WHERE ba.id = $1 AND f.organization_id = $2
      FOR UPDATE OF ba;
    `, [bedAssignmentId, organizationId]);
    const current = currentResult.rows[0];
    if (!current) return null;
    if (current.status !== 'active' || current.ends_at) throw new ConflictError('This bed assignment is already closed.');
    const updated = await client.query<BedAssignmentRow>(`
      UPDATE hms.bed_assignments
      SET status = 'completed', ends_at = now(),
        reason_for_change = COALESCE($2, reason_for_change)
      WHERE id = $1
      RETURNING id, admission_id, patient_id, bed_id, assigned_by_staff_id,
        starts_at, ends_at, status, reason_for_change, metadata;
    `, [bedAssignmentId, reasonForChange ?? null]);
    const row = updated.rows[0];
    await markBedsForCleaning(client, [row?.bed_id]); // M6
    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'bed_assignment.completed', entityType: 'bed_assignment',
      entityId: row.id, patientId: current.patient_id, encounterId: current.encounter_id,
      oldValues: { status: current.status }, newValues: { status: 'completed' },
    });
    return row;
  });
}

export async function deleteBedAssignment(
  organizationId: string,
  bedAssignmentId: string
): Promise<BedAssignmentRow | null> {
  const result = await query<BedAssignmentRow>(`
    DELETE FROM hms.bed_assignments ba
    USING hms.admissions a
    INNER JOIN hms.encounters e ON e.id = a.encounter_id
    INNER JOIN hms.facilities f ON f.id = e.facility_id
    WHERE ba.id = $1 AND ba.admission_id = a.id AND f.organization_id = $2
    RETURNING ba.id, ba.admission_id, ba.patient_id, ba.bed_id,
      ba.assigned_by_staff_id, ba.starts_at, ba.ends_at, ba.status,
      ba.reason_for_change, ba.metadata;
  `, [bedAssignmentId, organizationId]);
  return result.rows[0] ?? null;
}

export async function createBedAssignment(
  organizationId: string,
  authUserId: string,
  admissionId: string,
  data: Pick<CreateBedAssignmentDTO, 'bedId' | 'reasonForChange'>
): Promise<BedAssignmentRow> {
  return transaction(async (client) => {
    const admissionResult = await client.query<{ id: string; patient_id: string; encounter_id: string; status: string }>(`
      SELECT a.id, a.patient_id, a.encounter_id, a.status
      FROM hms.admissions a
      INNER JOIN hms.encounters e ON e.id = a.encounter_id
      INNER JOIN hms.facilities f ON f.id = e.facility_id
      WHERE a.id = $1 AND f.organization_id = $2
      FOR UPDATE OF a;
    `, [admissionId, organizationId]);
    const admission = admissionResult.rows[0];
    if (!admission) throw new NotFoundError('The admission was not found in this organization.');
    if (admission.status !== 'admitted') throw new ConflictError('A bed can only be assigned to an admitted patient.');

    const bedResult = await client.query<{ id: string; active: boolean; operational_status: string }>(`
      SELECT b.id, b.active, b.operational_status
      FROM hms.beds b
      INNER JOIN hms.wards w ON w.id = b.ward_id
      INNER JOIN hms.facilities f ON f.id = w.facility_id
      WHERE b.id = $1 AND f.organization_id = $2
      FOR UPDATE OF b;
    `, [data.bedId, organizationId]);
    const bed = bedResult.rows[0];
    if (!bed) throw new NotFoundError('The selected bed was not found in this organization.');
    if (bed.active && bed.operational_status === 'cleaning') throw new ConflictError('This bed needs cleaning first. Housekeeping marks it clean, then it can be assigned.');
    if (!bed.active || bed.operational_status !== 'available') throw new ConflictError('The selected bed is not active and operationally available.');

    const occupied = await client.query<{ id: string; admission_id: string }>(`
      SELECT ba.id, ba.admission_id
      FROM hms.bed_assignments ba
      WHERE ba.bed_id = $1 AND ba.status = 'active' AND ba.ends_at IS NULL
      FOR UPDATE;
    `, [data.bedId]);
    if (occupied.rows.some((row) => row.admission_id !== admissionId)) {
      const error = new Error('The selected bed is already assigned to another active admission.') as Error & { code?: string };
      error.code = 'BED_OCCUPIED';
      throw error;
    }
    if (occupied.rows.some((row) => row.admission_id === admissionId)) throw new ConflictError('This admission already has the selected bed assigned.');

    const movedFrom = await client.query<{ bed_id: string }>(`
      UPDATE hms.bed_assignments SET status = 'completed', ends_at = now()
      WHERE admission_id = $1 AND status = 'active' AND ends_at IS NULL
      RETURNING bed_id;
    `, [admissionId]);
    await markBedsForCleaning(client, movedFrom.rows.map((r) => r.bed_id)); // M6: the old bed needs cleaning

    const actor = await client.query<{ id: string }>(`
      SELECT s.id FROM hms.app_users u
      INNER JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
      WHERE u.auth_user_id = $1 ORDER BY s.updated_at DESC, s.id LIMIT 1;
    `, [authUserId, organizationId]);
    const assignedByStaffId = actor.rows[0]?.id;
    if (!assignedByStaffId) throw new Error('The signed-in staff account could not be resolved in this organization.');

    const result = await client.query<BedAssignmentRow>(`
      INSERT INTO hms.bed_assignments (
        admission_id, patient_id, bed_id, assigned_by_staff_id,
        starts_at, ends_at, status, reason_for_change, metadata
      ) VALUES ($1, $2, $3, $4, now(), NULL, 'active', $5, '{}'::jsonb)
      RETURNING id, admission_id, patient_id, bed_id, assigned_by_staff_id,
        starts_at, ends_at, status, reason_for_change, metadata;
    `, [admissionId, admission.patient_id, data.bedId, assignedByStaffId, data.reasonForChange ?? null]);
    const assignment = result.rows[0];

    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'bed_assignment.created', entityType: 'bed_assignment',
      entityId: assignment.id, patientId: admission.patient_id, encounterId: admission.encounter_id,
      newValues: { admissionId, bedId: data.bedId, status: 'active' },
    });
    return assignment;
  });
}

/** False only for someone whose sole right to assign beds comes from the doctor role, on another doctor's patient. */
export async function mayChangeBed(organizationId: string, authUserId: string, admissionId: string): Promise<boolean> {
  const result = await query<{ ok: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM hms.app_users u JOIN hms.user_roles ur ON ur.user_id = u.id AND ur.active
        AND (ur.starts_at IS NULL OR ur.starts_at <= now()) AND (ur.ends_at IS NULL OR ur.ends_at > now())
      JOIN hms.roles r ON r.id = ur.role_id AND r.active AND r.code <> 'doctor'
      JOIN hms.role_permissions rp ON rp.role_id = r.id JOIN hms.permissions p ON p.id = rp.permission_id AND p.code = 'bed_assignments.create'
      WHERE u.auth_user_id = $1
    ) OR EXISTS (
      SELECT 1 FROM hms.admissions a JOIN hms.encounters e ON e.id = a.encounter_id
      JOIN hms.staff s ON s.id IN (a.admitted_by_staff_id, e.attending_staff_id) AND s.organization_id = $2
      JOIN hms.app_users u ON u.id = s.user_id AND u.auth_user_id = $1
      WHERE a.id = $3
    ) AS ok`, [authUserId, organizationId, admissionId]);
  return result.rows[0]?.ok === true;
}
