import {
  query,
  transaction,
} from '@/lib/database';
import { allocateSpecimenCode } from '@/lib/specimen-code';

import type {
  CreateSpecimenDto,
  SearchSpecimensDto,
  SpecimenListResult,
  UpdateSpecimenDto,
} from './specimen.types';

import type {
  SpecimenRow,
} from './specimen.mapper';

export async function findSpecimenById(
  organizationId: string,
  specimenId: string
): Promise<SpecimenRow | null> {
  const result =
    await query<SpecimenRow>(
      `
        SELECT
          s.id,
          s.patient_id,
          CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patient_name,
          p.medical_record_number,
          s.encounter_id,
          s.lab_order_id,
          s.accession_number,
          s.specimen_type,
          s.body_site,
          s.collected_by_staff_id,
          COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', collected_staff.first_name, collected_staff.last_name)), ''), collected_staff.display_name) AS collected_by_staff_name,
          s.collected_at,
          s.received_by_staff_id,
          COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', received_staff.first_name, received_staff.last_name)), ''), received_staff.display_name) AS received_by_staff_name,
          s.received_at,
          s.status,
          s.rejection_reason,
          s.processing_at,
          s.processing_by_staff_id,
          s.processed_at,
          s.processed_by_staff_id,
          s.rejected_at,
          s.rejected_by_staff_id,
          s.container_type,
          s.volume,
          s.metadata,
          (SELECT string_agg(loi.test_name_snapshot, ', ' ORDER BY loi.test_name_snapshot) FROM hms.lab_order_items loi
            WHERE loi.lab_order_id = s.lab_order_id AND loi.status <> 'cancelled') AS test_names
        FROM hms.specimens s
        INNER JOIN hms.patients p
          ON p.id = s.patient_id
        LEFT JOIN hms.staff collected_staff
          ON collected_staff.id = s.collected_by_staff_id
          AND collected_staff.organization_id = p.organization_id
        LEFT JOIN hms.staff received_staff
          ON received_staff.id = s.received_by_staff_id
          AND received_staff.organization_id = p.organization_id
        WHERE s.id = $1
          AND p.organization_id = $2
        LIMIT 1
      `,
      [
        specimenId,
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
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.patients
          WHERE id = $1
            AND organization_id = $2
        ) AS exists
      `,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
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
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.encounters
          WHERE id = $1
            AND patient_id = $2
        ) AS exists
      `,
      [
        encounterId,
        patientId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function labOrderBelongsToOrganization(
  labOrderId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.lab_orders lo
          INNER JOIN hms.patients p
            ON p.id = lo.patient_id
          WHERE lo.id = $1
            AND p.organization_id = $2
        ) AS exists
      `,
      [
        labOrderId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function labOrderBelongsToPatient(
  labOrderId: string,
  patientId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.lab_orders
          WHERE id = $1
            AND patient_id = $2
        ) AS exists
      `,
      [
        labOrderId,
        patientId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.staff
          WHERE id = $1
            AND organization_id = $2
        ) AS exists
      `,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function specimenHasDuplicateAccessionNumber(
  patientId: string,
  accessionNumber: string,
  excludeSpecimenId?: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.specimens
          WHERE patient_id = $1
            AND accession_number = $2
            AND (
              $3::uuid IS NULL
              OR id <> $3::uuid
            )
        ) AS exists
      `,
      [
        patientId,
        accessionNumber,
        excludeSpecimenId ?? null,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function createSpecimen(
  data: CreateSpecimenDto
): Promise<SpecimenRow> {
  return transaction(async (client) => {
  const accessionNumber =
    data.accessionNumber ?? await allocateSpecimenCode(client);
  const result =
    await client.query<SpecimenRow>(
      `
        INSERT INTO hms.specimens (
          patient_id,
          encounter_id,
          lab_order_id,
          accession_number,
          specimen_type,
          body_site,
          collected_by_staff_id,
          collected_at,
          received_by_staff_id,
          received_at,
          status,
          rejection_reason,
          container_type,
          volume,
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
          COALESCE($11, 'pending'),
          $12,
          $13,
          $14,
          COALESCE($15, '{}'::jsonb)
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          lab_order_id,
          accession_number,
          specimen_type,
          body_site,
          collected_by_staff_id,
          collected_at,
          received_by_staff_id,
          received_at,
          status,
          rejection_reason,
          container_type,
          volume,
          metadata
      `,
      [
        data.patientId,
        data.encounterId ?? null,
        data.labOrderId ?? null,
        accessionNumber,
        data.specimenType,
        data.bodySite ?? null,
        data.collectedByStaffId ?? null,
        data.collectedAt ?? null,
        data.receivedByStaffId ?? null,
        data.receivedAt ?? null,
        data.status ?? null,
        data.rejectionReason ?? null,
        data.containerType ?? null,
        data.volume ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
  });
}

export async function searchSpecimens(
  organizationId: string,
  filters: SearchSpecimensDto
): Promise<SpecimenListResult> {
  const conditions: string[] = [
    'p.organization_id = $1',
  ];

  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  if (filters.patientId) {
    conditions.push(
      `s.patient_id = $${index}`
    );

    values.push(
      filters.patientId
    );

    index += 1;
  }

  if (filters.encounterId) {
    conditions.push(
      `s.encounter_id = $${index}`
    );

    values.push(
      filters.encounterId
    );

    index += 1;
  }

  if (filters.labOrderId) {
    conditions.push(
      `s.lab_order_id = $${index}`
    );

    values.push(
      filters.labOrderId
    );

    index += 1;
  }

  if (filters.accessionNumber) {
    conditions.push(
      `s.accession_number ILIKE $${index}`
    );

    values.push(
      `%${filters.accessionNumber}%`
    );

    index += 1;
  }

  if (filters.specimenType) {
    conditions.push(
      `s.specimen_type ILIKE $${index}`
    );

    values.push(
      `%${filters.specimenType}%`
    );

    index += 1;
  }

  if (filters.status) {
    conditions.push(
      `s.status = $${index}`
    );

    values.push(
      filters.status
    );

    index += 1;
  }

  if (filters.collectedByStaffId) {
    conditions.push(
      `s.collected_by_staff_id = $${index}`
    );

    values.push(
      filters.collectedByStaffId
    );

    index += 1;
  }

  if (filters.receivedByStaffId) {
    conditions.push(
      `s.received_by_staff_id = $${index}`
    );

    values.push(
      filters.receivedByStaffId
    );

    index += 1;
  }

  const whereClause =
    conditions.join(' AND ');

  const countResult =
    await query<{
      count: string;
    }>(
      `
        SELECT COUNT(*)::text AS count
        FROM hms.specimens s
        INNER JOIN hms.patients p
          ON p.id = s.patient_id
        WHERE ${whereClause}
      `,
      values
    );

  const limitIndex = index;
  const offsetIndex = index + 1;

  const result =
    await query<SpecimenRow>(
      `
        SELECT
          s.id,
          s.patient_id,
          CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patient_name,
          p.medical_record_number,
          s.encounter_id,
          s.lab_order_id,
          s.accession_number,
          s.specimen_type,
          s.body_site,
          s.collected_by_staff_id,
          COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', collected_staff.first_name, collected_staff.last_name)), ''), collected_staff.display_name) AS collected_by_staff_name,
          s.collected_at,
          s.received_by_staff_id,
          COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', received_staff.first_name, received_staff.last_name)), ''), received_staff.display_name) AS received_by_staff_name,
          s.received_at,
          s.status,
          s.rejection_reason,
          s.processing_at,
          s.processing_by_staff_id,
          s.processed_at,
          s.processed_by_staff_id,
          s.rejected_at,
          s.rejected_by_staff_id,
          s.container_type,
          s.volume,
          s.metadata
        FROM hms.specimens s
        INNER JOIN hms.patients p
          ON p.id = s.patient_id
        LEFT JOIN hms.staff collected_staff
          ON collected_staff.id = s.collected_by_staff_id
          AND collected_staff.organization_id = p.organization_id
        LEFT JOIN hms.staff received_staff
          ON received_staff.id = s.received_by_staff_id
          AND received_staff.organization_id = p.organization_id
        WHERE ${whereClause}
        ORDER BY s.collected_at DESC NULLS LAST, s.id DESC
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
      (row) => ({
        id: row.id,
        patientId: row.patient_id,
        patientName: row.patient_name,
        mrn: row.medical_record_number,
        encounterId: row.encounter_id,
        labOrderId: row.lab_order_id,
        accessionNumber:
          row.accession_number,
        specimenType:
          row.specimen_type,
        bodySite:
          row.body_site,
        collectedByStaffId:
          row.collected_by_staff_id,
        collectedByName:
          row.collected_by_staff_name ?? null,
        collectedAt:
          row.collected_at instanceof Date
            ? row.collected_at.toISOString()
            : row.collected_at,
        receivedByStaffId:
          row.received_by_staff_id,
        receivedByName:
          row.received_by_staff_name ?? null,
        receivedAt:
          row.received_at instanceof Date
            ? row.received_at.toISOString()
            : row.received_at,
        status:
          row.status,
        rejectionReason:
          row.rejection_reason,
        processingAt:
          row.processing_at instanceof Date ? row.processing_at.toISOString() : row.processing_at,
        processingByStaffId: row.processing_by_staff_id,
        processedAt:
          row.processed_at instanceof Date ? row.processed_at.toISOString() : row.processed_at,
        processedByStaffId: row.processed_by_staff_id,
        rejectedAt:
          row.rejected_at instanceof Date ? row.rejected_at.toISOString() : row.rejected_at,
        rejectedByStaffId: row.rejected_by_staff_id,
        containerType:
          row.container_type,
        volume:
          row.volume,
        metadata:
          row.metadata ?? {},
      })
    ),

    total: Number(
      countResult.rows[0]?.count ?? 0
    ),

    limit:
      filters.limit ?? 50,

    offset:
      filters.offset ?? 0,
  };
}

export async function updateSpecimen(
  organizationId: string,
  specimenId: string,
  data: UpdateSpecimenDto
): Promise<SpecimenRow | null> {
  const current =
    await findSpecimenById(
      organizationId,
      specimenId
    );

  if (!current) {
    return null;
  }

  const patientId =
    data.patientId ??
    current.patient_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : current.encounter_id;

  const labOrderId =
    data.labOrderId !== undefined
      ? data.labOrderId
      : current.lab_order_id;

  const accessionNumber =
    data.accessionNumber !== undefined
      ? data.accessionNumber
      : current.accession_number;

  const specimenType =
    data.specimenType ??
    current.specimen_type;

  const bodySite =
    data.bodySite !== undefined
      ? data.bodySite
      : current.body_site;

  const containerType =
    data.containerType !== undefined
      ? data.containerType
      : current.container_type;

  const volume =
    data.volume !== undefined
      ? data.volume
      : current.volume;

  const metadata =
    data.metadata !== undefined
      ? data.metadata
      : current.metadata ?? {};

  const patientValid =
    await patientBelongsToOrganization(
      patientId,
      organizationId
    );

  if (!patientValid) {
    throw new Error(
      'PATIENT_NOT_FOUND'
    );
  }

  if (encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new Error(
        'ENCOUNTER_NOT_FOUND'
      );
    }

    const relationshipValid =
      await encounterBelongsToPatient(
        encounterId,
        patientId
      );

    if (!relationshipValid) {
      throw new Error(
        'ENCOUNTER_PATIENT_MISMATCH'
      );
    }
  }

  if (labOrderId) {
    const labOrderValid =
      await labOrderBelongsToOrganization(
        labOrderId,
        organizationId
      );

    if (!labOrderValid) {
      throw new Error(
        'LAB_ORDER_NOT_FOUND'
      );
    }

    const labOrderPatientValid =
      await labOrderBelongsToPatient(
        labOrderId,
        patientId
      );

    if (!labOrderPatientValid) {
      throw new Error(
        'LAB_ORDER_PATIENT_MISMATCH'
      );
    }
  }

  if (accessionNumber) {
    const duplicate =
      await specimenHasDuplicateAccessionNumber(
        patientId,
        accessionNumber,
        specimenId
      );

    if (duplicate) {
      throw new Error(
        'DUPLICATE_ACCESSION_NUMBER'
      );
    }
  }

  const result =
    await query<SpecimenRow>(
      `
        UPDATE hms.specimens
        SET
          patient_id = $1,
          encounter_id = $2,
          lab_order_id = $3,
          accession_number = $4,
          specimen_type = $5,
          body_site = $6,
          container_type = $7,
          volume = $8,
          metadata = $9
        WHERE id = $10 AND status = 'pending'
        RETURNING
          id,
          patient_id,
          encounter_id,
          lab_order_id,
          accession_number,
          specimen_type,
          body_site,
          collected_by_staff_id,
          collected_at,
          received_by_staff_id,
          received_at,
          status,
          rejection_reason,
          container_type,
          volume,
          metadata
      `,
      [
        patientId,
        encounterId ?? null,
        labOrderId ?? null,
        accessionNumber ?? null,
        specimenType,
        bodySite ?? null,
        containerType ?? null,
        volume ?? null,
        metadata,
        specimenId,
      ]
    );

  return result.rows[0] ?? null;
}
