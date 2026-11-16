import { query } from '@/lib/database';

import {
  CreateClinicalHandoverDto,
  ClinicalHandoverListResult,
  SearchClinicalHandoversDto,
  UpdateClinicalHandoverDto,
} from './clinical-handover.types';

import {
  ClinicalHandoverRow,
  mapClinicalHandoverRowToClinicalHandover,
} from './clinical-handover.mapper';

async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.patients
        WHERE id = $1
          AND organization_id = $2
      ) AS exists
    `,
    [patientId, organizationId]
  );

  return result.rows[0]?.exists ?? false;
}

async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND f.organization_id = $2
      ) AS exists
    `,
    [encounterId, organizationId]
  );

  return result.rows[0]?.exists ?? false;
}

async function departmentBelongsToOrganization(
  departmentId: string,
  organizationId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.departments d
        INNER JOIN hms.facilities f
          ON f.id = d.facility_id
        WHERE d.id = $1
          AND f.organization_id = $2
      ) AS exists
    `,
    [departmentId, organizationId]
  );

  return result.rows[0]?.exists ?? false;
}

async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.staff
        WHERE id = $1
          AND organization_id = $2
      ) AS exists
    `,
    [staffId, organizationId]
  );

  return result.rows[0]?.exists ?? false;
}

async function departmentBelongsToEncounterFacility(
  departmentId: string,
  encounterId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.departments d
        INNER JOIN hms.encounters e
          ON e.facility_id = d.facility_id
        WHERE d.id = $1
          AND e.id = $2
      ) AS exists
    `,
    [departmentId, encounterId]
  );

  return result.rows[0]?.exists ?? false;
}

async function encounterPatientMatches(
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.encounters
        WHERE id = $1
          AND patient_id = $2
      ) AS exists
    `,
    [encounterId, patientId]
  );

  return result.rows[0]?.exists ?? false;
}

export async function findClinicalHandoverById(
  organizationId: string,
  clinicalHandoverId: string
): Promise<ClinicalHandoverRow | null> {
  const result = await query<ClinicalHandoverRow>(
    `
      SELECT
        ch.id,
        ch.patient_id,
        ch.encounter_id,
        ch.department_id,
        ch.from_staff_id,
        ch.to_staff_id,
        ch.handover_type,
        ch.handed_over_at,
        ch.situation,
        ch.background,
        ch.assessment,
        ch.recommendation,
        ch.pending_items,
        ch.acknowledged_at,
        ch.metadata
      FROM hms.clinical_handovers ch
      INNER JOIN hms.patients p
        ON p.id = ch.patient_id
      WHERE ch.id = $1
        AND p.organization_id = $2
      LIMIT 1
    `,
    [clinicalHandoverId, organizationId]
  );

  return result.rows[0] ?? null;
}

export async function findClinicalHandoverScope(
  organizationId: string,
  clinicalHandoverId: string
): Promise<{
  facilityId: string | null;
  departmentId: string | null;
} | null> {
  const result = await query<{
    facility_id: string | null;
    department_id: string | null;
  }>(
    `
      SELECT
        e.facility_id,
        ch.department_id
      FROM hms.clinical_handovers ch
      INNER JOIN hms.patients p
        ON p.id = ch.patient_id
      LEFT JOIN hms.encounters e
        ON e.id = ch.encounter_id
      WHERE ch.id = $1
        AND p.organization_id = $2
      LIMIT 1
    `,
    [clinicalHandoverId, organizationId]
  );

  if (!result.rows[0]) {
    return null;
  }

  return {
    facilityId: result.rows[0].facility_id,
    departmentId: result.rows[0].department_id,
  };
}

export async function createClinicalHandover(
  organizationId: string,
  data: CreateClinicalHandoverDto
): Promise<ClinicalHandoverRow> {
  const patientValid =
    await patientBelongsToOrganization(
      data.patientId,
      organizationId
    );

  if (!patientValid) {
    throw new Error('PATIENT_NOT_FOUND');
  }

  if (data.encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        data.encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new Error('ENCOUNTER_NOT_FOUND');
    }

    const patientMatches =
      await encounterPatientMatches(
        data.encounterId,
        data.patientId
      );

    if (!patientMatches) {
      throw new Error('ENCOUNTER_PATIENT_MISMATCH');
    }
  }

  if (data.departmentId) {
    const departmentValid =
      await departmentBelongsToOrganization(
        data.departmentId,
        organizationId
      );

    if (!departmentValid) {
      throw new Error('DEPARTMENT_NOT_FOUND');
    }

    if (data.encounterId) {
      const sameFacility =
        await departmentBelongsToEncounterFacility(
          data.departmentId,
          data.encounterId
        );

      if (!sameFacility) {
        throw new Error(
          'DEPARTMENT_ENCOUNTER_FACILITY_MISMATCH'
        );
      }
    }
  }

  if (data.fromStaffId) {
    const valid = await staffBelongsToOrganization(
      data.fromStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('FROM_STAFF_NOT_FOUND');
    }
  }

  if (data.toStaffId) {
    const valid = await staffBelongsToOrganization(
      data.toStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('TO_STAFF_NOT_FOUND');
    }
  }

  const result = await query<ClinicalHandoverRow>(
    `
      INSERT INTO hms.clinical_handovers (
        patient_id,
        encounter_id,
        department_id,
        from_staff_id,
        to_staff_id,
        handover_type,
        handed_over_at,
        situation,
        background,
        assessment,
        recommendation,
        pending_items,
        acknowledged_at,
        metadata
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        COALESCE($7, now()),
        $8,
        $9,
        $10,
        $11,
        $12,
        $13,
        COALESCE($14, '{}'::jsonb)
      )
      RETURNING
        id,
        patient_id,
        encounter_id,
        department_id,
        from_staff_id,
        to_staff_id,
        handover_type,
        handed_over_at,
        situation,
        background,
        assessment,
        recommendation,
        pending_items,
        acknowledged_at,
        metadata
    `,
    [
      data.patientId,
      data.encounterId ?? null,
      data.departmentId ?? null,
      data.fromStaffId ?? null,
      data.toStaffId ?? null,
      data.handoverType,
      data.handedOverAt ?? null,
      data.situation ?? null,
      data.background ?? null,
      data.assessment ?? null,
      data.recommendation ?? null,
      data.pendingItems ?? null,
      data.acknowledgedAt ?? null,
      data.metadata ?? {},
    ]
  );

  return result.rows[0];
}

export async function searchClinicalHandovers(
  organizationId: string,
  filters: SearchClinicalHandoversDto
): Promise<ClinicalHandoverListResult> {
  const conditions: string[] = [
    `p.organization_id = $1`,
  ];

  const values: unknown[] = [organizationId];

  let index = 2;

  if (filters.patientId) {
    conditions.push(`ch.patient_id = $${index}`);
    values.push(filters.patientId);
    index += 1;
  }

  if (filters.encounterId) {
    conditions.push(`ch.encounter_id = $${index}`);
    values.push(filters.encounterId);
    index += 1;
  }

  if (filters.departmentId) {
    conditions.push(`ch.department_id = $${index}`);
    values.push(filters.departmentId);
    index += 1;
  }

  if (filters.fromStaffId) {
    conditions.push(`ch.from_staff_id = $${index}`);
    values.push(filters.fromStaffId);
    index += 1;
  }

  if (filters.toStaffId) {
    conditions.push(`ch.to_staff_id = $${index}`);
    values.push(filters.toStaffId);
    index += 1;
  }

  if (filters.handoverType) {
    conditions.push(
      `ch.handover_type ILIKE $${index}`
    );
    values.push(`%${filters.handoverType}%`);
    index += 1;
  }

  if (filters.acknowledged !== undefined) {
    if (filters.acknowledged) {
      conditions.push(
        `ch.acknowledged_at IS NOT NULL`
      );
    } else {
      conditions.push(
        `ch.acknowledged_at IS NULL`
      );
    }
  }

  const whereClause = conditions.join(' AND ');

  const countResult = await query<{ count: string }>(
    `
      SELECT COUNT(*)::text AS count
      FROM hms.clinical_handovers ch
      INNER JOIN hms.patients p
        ON p.id = ch.patient_id
      WHERE ${whereClause}
    `,
    values
  );

  const limitIndex = index;
  const offsetIndex = index + 1;

  const result = await query<ClinicalHandoverRow>(
    `
      SELECT
        ch.id,
        ch.patient_id,
        ch.encounter_id,
        ch.department_id,
        ch.from_staff_id,
        ch.to_staff_id,
        ch.handover_type,
        ch.handed_over_at,
        ch.situation,
        ch.background,
        ch.assessment,
        ch.recommendation,
        ch.pending_items,
        ch.acknowledged_at,
        ch.metadata
      FROM hms.clinical_handovers ch
      INNER JOIN hms.patients p
        ON p.id = ch.patient_id
      WHERE ${whereClause}
      ORDER BY ch.handed_over_at DESC
      LIMIT $${limitIndex}
      OFFSET $${offsetIndex}
    `,
    [
      ...values,
      filters.limit ?? 50,
      filters.offset ?? 0,
    ]
  );

  return {
    items: result.rows.map(
      mapClinicalHandoverRowToClinicalHandover
    ),
    total: Number(
      countResult.rows[0]?.count ?? 0
    ),
    limit: filters.limit ?? 50,
    offset: filters.offset ?? 0,
  };
}

export async function updateClinicalHandover(
  organizationId: string,
  clinicalHandoverId: string,
  data: UpdateClinicalHandoverDto
): Promise<ClinicalHandoverRow | null> {
  const existing =
    await findClinicalHandoverById(
      organizationId,
      clinicalHandoverId
    );

  if (!existing) {
    return null;
  }

  const patientId =
    data.patientId ?? existing.patient_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  const departmentId =
    data.departmentId !== undefined
      ? data.departmentId
      : existing.department_id;

  const fromStaffId =
    data.fromStaffId !== undefined
      ? data.fromStaffId
      : existing.from_staff_id;

  const toStaffId =
    data.toStaffId !== undefined
      ? data.toStaffId
      : existing.to_staff_id;

  const handoverType =
    data.handoverType ??
    existing.handover_type;

  const handedOverAt =
    data.handedOverAt ??
    (
      existing.handed_over_at instanceof Date
        ? existing.handed_over_at.toISOString()
        : existing.handed_over_at
    );

  const situation =
    data.situation !== undefined
      ? data.situation
      : existing.situation;

  const background =
    data.background !== undefined
      ? data.background
      : existing.background;

  const assessment =
    data.assessment !== undefined
      ? data.assessment
      : existing.assessment;

  const recommendation =
    data.recommendation !== undefined
      ? data.recommendation
      : existing.recommendation;

  const pendingItems =
    data.pendingItems !== undefined
      ? data.pendingItems
      : existing.pending_items;

  const acknowledgedAt =
    data.acknowledgedAt !== undefined
      ? data.acknowledgedAt
      : existing.acknowledged_at;

  const metadata =
    data.metadata !== undefined
      ? data.metadata
      : existing.metadata ?? {};

  const patientValid =
    await patientBelongsToOrganization(
      patientId,
      organizationId
    );

  if (!patientValid) {
    throw new Error('PATIENT_NOT_FOUND');
  }

  if (encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new Error('ENCOUNTER_NOT_FOUND');
    }

    const patientMatches =
      await encounterPatientMatches(
        encounterId,
        patientId
      );

    if (!patientMatches) {
      throw new Error('ENCOUNTER_PATIENT_MISMATCH');
    }
  }

  if (departmentId) {
    const departmentValid =
      await departmentBelongsToOrganization(
        departmentId,
        organizationId
      );

    if (!departmentValid) {
      throw new Error('DEPARTMENT_NOT_FOUND');
    }

    if (encounterId) {
      const sameFacility =
        await departmentBelongsToEncounterFacility(
          departmentId,
          encounterId
        );

      if (!sameFacility) {
        throw new Error(
          'DEPARTMENT_ENCOUNTER_FACILITY_MISMATCH'
        );
      }
    }
  }

  if (fromStaffId) {
    const valid = await staffBelongsToOrganization(
      fromStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('FROM_STAFF_NOT_FOUND');
    }
  }

  if (toStaffId) {
    const valid = await staffBelongsToOrganization(
      toStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('TO_STAFF_NOT_FOUND');
    }
  }

  if (
    fromStaffId &&
    toStaffId &&
    fromStaffId === toStaffId
  ) {
    throw new Error('SAME_HANDOVER_STAFF');
  }

  if (
    acknowledgedAt &&
    handedOverAt &&
    new Date(acknowledgedAt).getTime() <
      new Date(handedOverAt).getTime()
  ) {
    throw new Error(
      'ACKNOWLEDGED_BEFORE_HANDOVER'
    );
  }

  const result = await query<ClinicalHandoverRow>(
    `
      UPDATE hms.clinical_handovers
      SET
        patient_id = $1,
        encounter_id = $2,
        department_id = $3,
        from_staff_id = $4,
        to_staff_id = $5,
        handover_type = $6,
        handed_over_at = $7,
        situation = $8,
        background = $9,
        assessment = $10,
        recommendation = $11,
        pending_items = $12,
        acknowledged_at = $13,
        metadata = $14
      WHERE id = $15
      RETURNING
        id,
        patient_id,
        encounter_id,
        department_id,
        from_staff_id,
        to_staff_id,
        handover_type,
        handed_over_at,
        situation,
        background,
        assessment,
        recommendation,
        pending_items,
        acknowledged_at,
        metadata
    `,
    [
      patientId,
      encounterId ?? null,
      departmentId ?? null,
      fromStaffId ?? null,
      toStaffId ?? null,
      handoverType,
      handedOverAt,
      situation ?? null,
      background ?? null,
      assessment ?? null,
      recommendation ?? null,
      pendingItems ?? null,
      acknowledgedAt ?? null,
      metadata ?? {},
      clinicalHandoverId,
    ]
  );

  return result.rows[0] ?? null;
}

export async function deleteClinicalHandover(
  organizationId: string,
  clinicalHandoverId: string
): Promise<boolean> {
  const existing =
    await findClinicalHandoverById(
      organizationId,
      clinicalHandoverId
    );

  if (!existing) {
    return false;
  }

  const result = await query(
    `
      DELETE FROM hms.clinical_handovers
      WHERE id = $1
    `,
    [clinicalHandoverId]
  );

  return (result.rowCount ?? 0) > 0;
}