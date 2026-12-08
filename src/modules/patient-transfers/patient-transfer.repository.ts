import { nextOrganizationNumber } from '@/lib/org-number';
import { markBedsForCleaning } from '@/modules/beds/bed-cleaning';
import {
  query,
  transaction,
} from '@/lib/database';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreatePatientTransferDTO,
  UpdatePatientTransferDTO,
} from './patient-transfer.types';

import type {
  PatientTransferRow,
} from './patient-transfer.mapper';

export interface PatientTransferSearchResult {
  rows: Array<
    PatientTransferRow & {
      total_count:
        | string
        | number;
    }
  >;
  total: number;
}

export interface EncounterScope {
  id: string;
  patient_id: string;
  facility_id: string;
}

export async function findEncounterScope(
  encounterId: string,
  organizationId: string
): Promise<EncounterScope | null> {
  const result =
    await query<EncounterScope>(
      `
        SELECT
          e.id,
          e.patient_id,
          e.facility_id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          e.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        encounterId,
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

export async function facilityBelongsToOrganization(
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.facilities
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function departmentBelongsToFacility(
  departmentId: string,
  facilityId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.departments
        WHERE
          id = $1
          AND facility_id = $2
        LIMIT 1;
      `,
      [
        departmentId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToFacility(
  locationId: string,
  facilityId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.locations
        WHERE
          id = $1
          AND facility_id = $2
        LIMIT 1;
      `,
      [
        locationId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function bedBelongsToFacility(
  bedId: string,
  facilityId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT b.id
        FROM hms.beds b
        INNER JOIN hms.wards w
          ON w.id = b.ward_id
        WHERE
          b.id = $1
          AND w.facility_id = $2
        LIMIT 1;
      `,
      [
        bedId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function admissionBelongsToEncounter(
  admissionId: string,
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT a.id
        FROM hms.admissions a
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          a.id = $1
          AND a.encounter_id = $2
          AND f.organization_id = $3
          AND a.status = 'admitted'
        LIMIT 1;
      `,
      [
        admissionId,
        encounterId,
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

export async function findPatientTransferById(
  organizationId: string,
  transferId: string
): Promise<PatientTransferRow | null> {
  const result =
    await query<PatientTransferRow>(
      `
        SELECT
          pt.id,
          pt.facility_id,
          pt.patient_id,
          pt.encounter_id,
          pt.admission_id,
          pt.transfer_number,
          pt.transfer_type,
          pt.priority,
          pt.from_facility_id,
          pt.to_facility_id,
          pt.from_department_id,
          pt.to_department_id,
          pt.from_location_id,
          pt.to_location_id,
          pt.from_bed_id,
          pt.to_bed_id,
          pt.requested_by_staff_id,
          pt.requested_at,
          pt.reason,
          pt.clinical_summary,
          pt.transport_requirements,
          pt.status,
          pt.accepted_by_staff_id,
          pt.accepted_at,
          pt.departed_at,
          pt.arrived_at,
          pt.completed_at,
          pt.cancelled_at,
          pt.cancellation_reason,
          pt.external_destination_name,
          pt.metadata,
          pt.created_at,
          pt.updated_at
        FROM hms.patient_transfers pt
        INNER JOIN hms.facilities f
          ON f.id = pt.facility_id
        WHERE
          pt.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        transferId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createPatientTransfer(
  organizationId: string,
  authUserId: string,
  data: CreatePatientTransferDTO
): Promise<PatientTransferRow> {
  return transaction(async (client) => {
    // Short yearly number for the whole hospital (TRF-2026-00001) unless the caller gives one.
    const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date()).slice(0, 4);
    const transferNumber = data.transferNumber || await nextOrganizationNumber(client, organizationId, `PATIENT-TRANSFER-${year}`, `TRF-${year}-`, 5);
    const result = await client.query<PatientTransferRow>(
      `
        INSERT INTO hms.patient_transfers (
          facility_id,
          patient_id,
          encounter_id,
          admission_id,
          transfer_number,
          transfer_type,
          priority,
          from_facility_id,
          to_facility_id,
          from_department_id,
          to_department_id,
          from_location_id,
          to_location_id,
          from_bed_id,
          to_bed_id,
          requested_by_staff_id,
          requested_at,
          reason,
          clinical_summary,
          transport_requirements,
          status,
          accepted_by_staff_id,
          accepted_at,
          departed_at,
          arrived_at,
          completed_at,
          cancelled_at,
          cancellation_reason,
          external_destination_name,
          metadata
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          $6,
          $7,
          $8,
          $9,
          $10,
          $11,
          $12,
          $13,
          $14,
          $15,
          $16,
          $17,
          $18,
          $19,
          $20,
          $21,
          $22,
          $23,
          $24,
          $25,
          $26,
          $27,
          $28,
          $29,
          $30
        )
        RETURNING
          id,
          facility_id,
          patient_id,
          encounter_id,
          admission_id,
          transfer_number,
          transfer_type,
          priority,
          from_facility_id,
          to_facility_id,
          from_department_id,
          to_department_id,
          from_location_id,
          to_location_id,
          from_bed_id,
          to_bed_id,
          requested_by_staff_id,
          requested_at,
          reason,
          clinical_summary,
          transport_requirements,
          status,
          accepted_by_staff_id,
          accepted_at,
          departed_at,
          arrived_at,
          completed_at,
          cancelled_at,
          cancellation_reason,
          external_destination_name,
          metadata,
          created_at,
          updated_at;
      `,
      [
        data.facilityId,
        data.patientId,
        data.encounterId,
        data.admissionId ?? null,
        transferNumber,
        data.transferType,
        data.priority ?? null,
        data.fromFacilityId ?? null,
        data.toFacilityId ?? null,
        data.fromDepartmentId ?? null,
        data.toDepartmentId ?? null,
        data.fromLocationId ?? null,
        data.toLocationId ?? null,
        data.fromBedId ?? null,
        data.toBedId ?? null,
        data.requestedByStaffId ?? null,
        data.requestedAt ??
          new Date().toISOString(),
        data.reason,
        data.clinicalSummary ?? null,
        data.transportRequirements ?? null,
        data.status ?? 'requested',
        data.acceptedByStaffId ?? null,
        data.acceptedAt ?? null,
        data.departedAt ?? null,
        data.arrivedAt ?? null,
        data.completedAt ?? null,
        data.cancelledAt ?? null,
        data.cancellationReason ?? null,
        data.externalDestinationName ?? null,
        data.metadata ?? {},
      ]
    );
    const transfer = result.rows[0];
    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'patient_transfer.created', entityType: 'patient_transfer',
      entityId: transfer.id, patientId: transfer.patient_id, encounterId: transfer.encounter_id,
      newValues: { admissionId: transfer.admission_id, status: 'requested', transferType: transfer.transfer_type },
    });
    return transfer;
  });
}

export async function searchPatientTransfers(
  organizationId: string,
  options: {
    facilityId?: string;
    patientId?: string;
    encounterId?: string;
    admissionId?: string;
    transferNumber?: string;
    transferType?: string;
    priority?: string;
    status?: string;
    fromFacilityId?: string;
    toFacilityId?: string;
    fromDepartmentId?: string;
    toDepartmentId?: string;
    fromBedId?: string;
    toBedId?: string;
    requestedByStaffId?: string;
    requestedFrom?: string;
    requestedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<PatientTransferSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE f.organization_id = $1
  `;

  const addCondition = (
    sql: string,
    value: unknown
  ) => {
    where += `
      AND ${sql.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (options.facilityId) {
    addCondition(
      `pt.facility_id = $INDEX`,
      options.facilityId
    );
  }

  if (options.patientId) {
    addCondition(
      `pt.patient_id = $INDEX`,
      options.patientId
    );
  }

  if (options.encounterId) {
    addCondition(
      `pt.encounter_id = $INDEX`,
      options.encounterId
    );
  }

  if (options.admissionId) {
    addCondition(
      `pt.admission_id = $INDEX`,
      options.admissionId
    );
  }

  if (options.transferNumber) {
    addCondition(
      `pt.transfer_number = $INDEX`,
      options.transferNumber
    );
  }

  if (options.transferType) {
    addCondition(
      `pt.transfer_type = $INDEX`,
      options.transferType
    );
  }

  if (options.priority) {
    addCondition(
      `pt.priority = $INDEX`,
      options.priority
    );
  }

  if (options.status) {
    addCondition(
      `pt.status = $INDEX`,
      options.status
    );
  }

  if (options.fromFacilityId) {
    addCondition(
      `pt.from_facility_id = $INDEX`,
      options.fromFacilityId
    );
  }

  if (options.toFacilityId) {
    addCondition(
      `pt.to_facility_id = $INDEX`,
      options.toFacilityId
    );
  }

  if (options.fromDepartmentId) {
    addCondition(
      `pt.from_department_id = $INDEX`,
      options.fromDepartmentId
    );
  }

  if (options.toDepartmentId) {
    addCondition(
      `pt.to_department_id = $INDEX`,
      options.toDepartmentId
    );
  }

  if (options.fromBedId) {
    addCondition(
      `pt.from_bed_id = $INDEX`,
      options.fromBedId
    );
  }

  if (options.toBedId) {
    addCondition(
      `pt.to_bed_id = $INDEX`,
      options.toBedId
    );
  }

  if (options.requestedByStaffId) {
    addCondition(
      `pt.requested_by_staff_id = $INDEX`,
      options.requestedByStaffId
    );
  }

  if (options.requestedFrom) {
    addCondition(
      `pt.requested_at >= $INDEX`,
      options.requestedFrom
    );
  }

  if (options.requestedTo) {
    addCondition(
      `pt.requested_at <= $INDEX`,
      options.requestedTo
    );
  }

  if (options.q) {
    where += `
      AND (
        pt.transfer_number ILIKE $${index}
        OR pt.transfer_type ILIKE $${index}
        OR pt.priority ILIKE $${index}
        OR pt.reason ILIKE $${index}
        OR pt.clinical_summary ILIKE $${index}
        OR pt.transport_requirements ILIKE $${index}
        OR pt.status ILIKE $${index}
        OR pt.external_destination_name ILIKE $${index}
      )
    `;

    values.push(
      `%${options.q}%`
    );

    index++;
  }

  const limitIndex =
    index;

  const offsetIndex =
    index + 1;

  values.push(
    options.limit,
    options.offset
  );

  const result =
    await query<
      PatientTransferRow & {
        total_count:
          | string
          | number;
      }
    >(
      `
        SELECT
          pt.id,
          pt.facility_id,
          pt.patient_id,
          pt.encounter_id,
          pt.admission_id,
          pt.transfer_number,
          pt.transfer_type,
          pt.priority,
          pt.from_facility_id,
          pt.to_facility_id,
          pt.from_department_id,
          pt.to_department_id,
          pt.from_location_id,
          pt.to_location_id,
          pt.from_bed_id,
          pt.to_bed_id,
          pt.requested_by_staff_id,
          pt.requested_at,
          pt.reason,
          pt.clinical_summary,
          pt.transport_requirements,
          pt.status,
          pt.accepted_by_staff_id,
          pt.accepted_at,
          pt.departed_at,
          pt.arrived_at,
          pt.completed_at,
          pt.cancelled_at,
          pt.cancellation_reason,
          pt.external_destination_name,
          pt.metadata,
          pt.created_at,
          pt.updated_at,
          COUNT(*) OVER() AS total_count
        FROM hms.patient_transfers pt
        INNER JOIN hms.facilities f
          ON f.id = pt.facility_id
        ${where}
        ORDER BY
          pt.requested_at DESC,
          pt.id DESC
        LIMIT $${limitIndex}
        OFFSET $${offsetIndex};
      `,
      values
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows:
      result.rows,
    total,
  };
}

export async function updatePatientTransfer(
  organizationId: string,
  transferId: string,
  data: UpdatePatientTransferDTO
): Promise<PatientTransferRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    facilityId:
      'facility_id',

    patientId:
      'patient_id',

    encounterId:
      'encounter_id',

    admissionId:
      'admission_id',

    transferNumber:
      'transfer_number',

    transferType:
      'transfer_type',

    priority:
      'priority',

    fromFacilityId:
      'from_facility_id',

    toFacilityId:
      'to_facility_id',

    fromDepartmentId:
      'from_department_id',

    toDepartmentId:
      'to_department_id',

    fromLocationId:
      'from_location_id',

    toLocationId:
      'to_location_id',

    fromBedId:
      'from_bed_id',

    toBedId:
      'to_bed_id',

    requestedByStaffId:
      'requested_by_staff_id',

    requestedAt:
      'requested_at',

    reason:
      'reason',

    clinicalSummary:
      'clinical_summary',

    transportRequirements:
      'transport_requirements',

    status:
      'status',

    acceptedByStaffId:
      'accepted_by_staff_id',

    acceptedAt:
      'accepted_at',

    departedAt:
      'departed_at',

    arrivedAt:
      'arrived_at',

    completedAt:
      'completed_at',

    cancelledAt:
      'cancelled_at',

    cancellationReason:
      'cancellation_reason',

    externalDestinationName:
      'external_destination_name',

    metadata:
      'metadata',
  };

  const setClauses: string[] = [];

  const values: unknown[] = [];

  let index = 1;

  for (
    const [key, value]
    of Object.entries(data)
  ) {
    if (
      value === undefined
    ) {
      continue;
    }

    const column =
      fieldMap[key];

    if (!column) {
      continue;
    }

    setClauses.push(
      `${column} = $${index}`
    );

    values.push(value);

    index++;
  }

  if (
    setClauses.length === 0
  ) {
    return findPatientTransferById(
      organizationId,
      transferId
    );
  }

  const transferIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    transferId,
    organizationId
  );

  const result =
    await query<PatientTransferRow>(
      `
        UPDATE hms.patient_transfers pt

        SET
          ${setClauses.join(', ')},
          updated_at = now()

        FROM hms.facilities f

        WHERE
          pt.id = $${transferIndex}
          AND pt.facility_id = f.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          pt.id,
          pt.facility_id,
          pt.patient_id,
          pt.encounter_id,
          pt.admission_id,
          pt.transfer_number,
          pt.transfer_type,
          pt.priority,
          pt.from_facility_id,
          pt.to_facility_id,
          pt.from_department_id,
          pt.to_department_id,
          pt.from_location_id,
          pt.to_location_id,
          pt.from_bed_id,
          pt.to_bed_id,
          pt.requested_by_staff_id,
          pt.requested_at,
          pt.reason,
          pt.clinical_summary,
          pt.transport_requirements,
          pt.status,
          pt.accepted_by_staff_id,
          pt.accepted_at,
          pt.departed_at,
          pt.arrived_at,
          pt.completed_at,
          pt.cancelled_at,
          pt.cancellation_reason,
          pt.external_destination_name,
          pt.metadata,
          pt.created_at,
          pt.updated_at;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function transitionPatientTransfer(
  organizationId: string,
  authUserId: string,
  transferId: string,
  nextStatus: string,
  actorStaffId: string,
  cancellationReason: string | null
): Promise<PatientTransferRow | null> {
  return transaction(async (client) => {
    const currentResult = await client.query<PatientTransferRow>(`
      SELECT pt.*
      FROM hms.patient_transfers pt
      INNER JOIN hms.facilities f ON f.id = pt.facility_id
      WHERE pt.id = $1 AND f.organization_id = $2
      FOR UPDATE OF pt;
    `, [transferId, organizationId]);
    const current = currentResult.rows[0];
    if (!current) return null;

    const transitions: Record<string, string[]> = {
      requested: ['accepted', 'cancelled'],
      accepted: ['departed', 'cancelled'],
      departed: ['arrived', 'cancelled'],
      arrived: ['completed', 'cancelled'],
      completed: [],
      cancelled: [],
    };
    if (!(transitions[current.status] ?? []).includes(nextStatus)) {
      throw new ConflictError(`The transfer status changed before this action could be saved.`);
    }
    if (nextStatus === 'cancelled' && !cancellationReason?.trim()) throw new ConflictError('A cancellation reason is required.');

    const updatedResult = await client.query<PatientTransferRow>(`
      UPDATE hms.patient_transfers pt
      SET status = $3,
        accepted_by_staff_id = CASE WHEN $3 = 'accepted' THEN $4 ELSE pt.accepted_by_staff_id END,
        accepted_at = CASE WHEN $3 = 'accepted' THEN now() ELSE pt.accepted_at END,
        departed_at = CASE WHEN $3 = 'departed' THEN now() ELSE pt.departed_at END,
        arrived_at = CASE WHEN $3 = 'arrived' THEN now() ELSE pt.arrived_at END,
        completed_at = CASE WHEN $3 = 'completed' THEN now() ELSE pt.completed_at END,
        cancelled_at = CASE WHEN $3 = 'cancelled' THEN now() ELSE pt.cancelled_at END,
        cancellation_reason = CASE WHEN $3 = 'cancelled' THEN $5 ELSE pt.cancellation_reason END,
        updated_at = now()
      FROM hms.facilities f
      WHERE pt.id = $1 AND pt.facility_id = f.id AND f.organization_id = $2
      RETURNING pt.*;
    `, [transferId, organizationId, nextStatus, actorStaffId, cancellationReason]);
    const updated = updatedResult.rows[0];
    if (!updated) return null;

    let completedLocationId = updated.to_location_id;
    if (nextStatus === 'completed') {
      if (updated.admission_id) {
        const admissionResult = await client.query<{ status: string }>(`
          SELECT a.status FROM hms.admissions a
          INNER JOIN hms.encounters e ON e.id = a.encounter_id
          INNER JOIN hms.facilities f ON f.id = e.facility_id
          WHERE a.id = $1 AND f.organization_id = $2
          FOR UPDATE OF a;
        `, [updated.admission_id, organizationId]);
        if (admissionResult.rows[0]?.status !== 'admitted') throw new ConflictError('A transfer for an admission can only be completed while the patient is admitted.');
      }
      if (updated.admission_id && updated.to_bed_id) {
        const targetBedResult = await client.query<{ id: string; active: boolean; operational_status: string; location_id: string | null }>(`
          SELECT b.id, b.active, b.operational_status, COALESCE(b.location_id, w.location_id) AS location_id
          FROM hms.beds b
          INNER JOIN hms.wards w ON w.id = b.ward_id
          INNER JOIN hms.facilities f ON f.id = w.facility_id
          WHERE b.id = $1 AND f.organization_id = $2
          FOR UPDATE OF b;
        `, [updated.to_bed_id, organizationId]);
        const targetBed = targetBedResult.rows[0];
        if (!targetBed) throw new NotFoundError('The destination bed is not available in this organization.');
        if (!targetBed.active || targetBed.operational_status !== 'available') throw new ConflictError('The destination bed is not active and operationally available.');
        completedLocationId = completedLocationId ?? targetBed.location_id;

        const occupancy = await client.query<{ id: string; admission_id: string }>(`
          SELECT id, admission_id FROM hms.bed_assignments
          WHERE bed_id = $1 AND status = 'active' AND ends_at IS NULL
          FOR UPDATE;
        `, [updated.to_bed_id]);
        const alreadyAssigned = occupancy.rows.some((item) => item.admission_id === updated.admission_id);
        if (occupancy.rows.some((item) => item.admission_id !== updated.admission_id)) throw new ConflictError('The destination bed is already assigned to another active admission.');
        if (!alreadyAssigned) {
          const transferredFrom = await client.query<{ bed_id: string }>(`
            UPDATE hms.bed_assignments SET status = 'completed', ends_at = now()
            WHERE admission_id = $1 AND status = 'active' AND ends_at IS NULL
            RETURNING bed_id;
          `, [updated.admission_id]);
          await markBedsForCleaning(client, transferredFrom.rows.map((r) => r.bed_id)); // M6
          await client.query(`
            INSERT INTO hms.bed_assignments (
              admission_id, patient_id, bed_id, assigned_by_staff_id, starts_at, ends_at, status, metadata
            ) VALUES ($1, $2, $3, $4, now(), NULL, 'active', '{}'::jsonb);
          `, [updated.admission_id, updated.patient_id, updated.to_bed_id, actorStaffId]);
        }
      }

      if (completedLocationId) {
        await client.query(`
          UPDATE hms.encounter_locations
          SET ends_at = now()
          WHERE encounter_id = $1 AND ends_at IS NULL;
        `, [updated.encounter_id]);
        await client.query(`
          INSERT INTO hms.encounter_locations (encounter_id, location_id, starts_at, ends_at)
          VALUES ($1, $2, now(), NULL);
        `, [updated.encounter_id, completedLocationId]);
      }
    }

    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'patient_transfer.status_changed', entityType: 'patient_transfer',
      entityId: updated.id, patientId: updated.patient_id, encounterId: updated.encounter_id,
      oldValues: { status: current.status },
      newValues: { status: nextStatus, ...(nextStatus === 'completed' ? { bedId: updated.to_bed_id, locationId: completedLocationId } : {}) },
    });
    return updated;
  });
}

export async function deletePatientTransfer(
  organizationId: string,
  transferId: string
): Promise<PatientTransferRow | null> {
  const result =
    await query<PatientTransferRow>(
      `
        DELETE FROM hms.patient_transfers pt

        USING hms.facilities f

        WHERE
          pt.id = $1
          AND pt.facility_id = f.id
          AND f.organization_id = $2

        RETURNING
          pt.id,
          pt.facility_id,
          pt.patient_id,
          pt.encounter_id,
          pt.admission_id,
          pt.transfer_number,
          pt.transfer_type,
          pt.priority,
          pt.from_facility_id,
          pt.to_facility_id,
          pt.from_department_id,
          pt.to_department_id,
          pt.from_location_id,
          pt.to_location_id,
          pt.from_bed_id,
          pt.to_bed_id,
          pt.requested_by_staff_id,
          pt.requested_at,
          pt.reason,
          pt.clinical_summary,
          pt.transport_requirements,
          pt.status,
          pt.accepted_by_staff_id,
          pt.accepted_at,
          pt.departed_at,
          pt.arrived_at,
          pt.completed_at,
          pt.cancelled_at,
          pt.cancellation_reason,
          pt.external_destination_name,
          pt.metadata,
          pt.created_at,
          pt.updated_at;
      `,
      [
        transferId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}
