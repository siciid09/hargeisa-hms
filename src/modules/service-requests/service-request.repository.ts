import {
  query,
} from '@/lib/database';

import type {
  CreateServiceRequestDTO,
  UpdateServiceRequestDTO,
} from './service-request.types';

import type {
  ServiceRequestRow,
} from './service-request.mapper';

export interface ServiceRequestSearchResult {
  rows: ServiceRequestRow[];
  total: number;
}

export interface ServiceRequestScopeRow {
  facility_id: string;
  patient_id: string;
  encounter_id: string | null;
  department_id: string | null;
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
        WHERE id = $1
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

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.patients
        WHERE id = $1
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

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterMatchesPatient(
  encounterId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND e.patient_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        encounterId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function departmentBelongsToFacility(
  departmentId: string,
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT d.id
        FROM hms.departments d
        INNER JOIN hms.facilities f
          ON f.id = d.facility_id
        WHERE d.id = $1
          AND d.facility_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        departmentId,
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
        WHERE id = $1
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

export async function nextServiceRequestNumber(
  organizationId: string,
  facilityId: string
): Promise<string> {
  const sequenceKey =
    'SERVICE_REQUEST';

  const result =
    await query<{
      prefix: string | null;
      value: number | string;
      padding: number;
    }>(
      `
        INSERT INTO hms.number_sequences (
          organization_id,
          facility_id,
          sequence_key,
          prefix,
          next_value,
          padding,
          reset_period
        )
        VALUES ($1, $2, $3, 'SR-', 2, 6, 'never')
        ON CONFLICT (organization_id, facility_id, sequence_key)
        DO UPDATE SET
          next_value = hms.number_sequences.next_value + 1
        RETURNING
          COALESCE(prefix, 'SR-') AS prefix,
          next_value - 1 AS value,
          padding;
      `,
      [
        organizationId,
        facilityId,
        sequenceKey,
      ]
    );

  if (result.rows.length === 0) {
    throw new Error(
      `Failed to generate next sequence number for: ${sequenceKey}`
    );
  }

  const row =
    result.rows[0];

  return `${row.prefix}${String(
    row.value
  ).padStart(
    row.padding,
    '0'
  )}`;
}

export async function createServiceRequest(
  data: CreateServiceRequestDTO,
  requestNumber: string
): Promise<ServiceRequestRow> {
  const result =
    await query<ServiceRequestRow>(
      `
        INSERT INTO hms.service_requests (
          facility_id,
          patient_id,
          encounter_id,
          request_number,
          request_type,
          category,
          service_code,
          service_name,
          status,
          intent,
          priority,
          requested_by_staff_id,
          requested_department_id,
          performer_department_id,
          performer_staff_id,
          requested_at,
          scheduled_at,
          reason,
          clinical_information,
          instructions,
          completed_at,
          cancelled_at,
          cancellation_reason,
          metadata
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15, $16,
          $17, $18, $19, $20, $21, $22, $23, $24
        )
        RETURNING
          id,
          facility_id,
          patient_id,
          encounter_id,
          request_number,
          request_type,
          category,
          service_code,
          service_name,
          status,
          intent,
          priority,
          requested_by_staff_id,
          requested_department_id,
          performer_department_id,
          performer_staff_id,
          requested_at,
          scheduled_at,
          reason,
          clinical_information,
          instructions,
          completed_at,
          cancelled_at,
          cancellation_reason,
          metadata,
          created_at,
          updated_at;
      `,
      [
        data.facilityId,
        data.patientId,
        data.encounterId ?? null,
        requestNumber,
        data.requestType,
        data.category ?? null,
        data.serviceCode ?? null,
        data.serviceName,
        data.status ?? 'active',
        data.intent ?? 'order',
        data.priority ?? null,
        data.requestedByStaffId ?? null,
        data.requestedDepartmentId ?? null,
        data.performerDepartmentId ?? null,
        data.performerStaffId ?? null,
        data.requestedAt ?? new Date().toISOString(),
        data.scheduledAt ?? null,
        data.reason ?? null,
        data.clinicalInformation ?? null,
        data.instructions ?? null,
        data.completedAt ?? null,
        data.cancelledAt ?? null,
        data.cancellationReason ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function findServiceRequestById(
  serviceRequestId: string,
  organizationId: string
): Promise<ServiceRequestRow | null> {
  const result =
    await query<ServiceRequestRow>(
      `
        SELECT
          sr.id,
          sr.facility_id,
          sr.patient_id,
          sr.encounter_id,
          sr.request_number,
          sr.request_type,
          sr.category,
          sr.service_code,
          sr.service_name,
          sr.status,
          sr.intent,
          sr.priority,
          sr.requested_by_staff_id,
          sr.requested_department_id,
          sr.performer_department_id,
          sr.performer_staff_id,
          sr.requested_at,
          sr.scheduled_at,
          sr.reason,
          sr.clinical_information,
          sr.instructions,
          sr.completed_at,
          sr.cancelled_at,
          sr.cancellation_reason,
          sr.metadata,
          sr.created_at,
          sr.updated_at
        FROM hms.service_requests sr
        INNER JOIN hms.facilities f
          ON f.id = sr.facility_id
        WHERE sr.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        serviceRequestId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findServiceRequestScope(
  serviceRequestId: string,
  organizationId: string
): Promise<ServiceRequestScopeRow | null> {
  const result =
    await query<ServiceRequestScopeRow>(
      `
        SELECT
          sr.facility_id,
          sr.patient_id,
          sr.encounter_id,
          sr.requested_department_id AS department_id
        FROM hms.service_requests sr
        INNER JOIN hms.facilities f
          ON f.id = sr.facility_id
        WHERE sr.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        serviceRequestId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchServiceRequests(
  organizationId: string,
  options: {
    facilityId?: string;
    patientId?: string;
    encounterId?: string;
    requestNumber?: string;
    requestType?: string;
    category?: string;
    serviceCode?: string;
    serviceName?: string;
    status?: string;
    intent?: string;
    priority?: string;
    requestedByStaffId?: string;
    requestedDepartmentId?: string;
    performerDepartmentId?: string;
    performerStaffId?: string;
    requestedFrom?: string;
    requestedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<ServiceRequestSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE f.organization_id = $1
  `;

  const addCondition = (
    clause: string,
    value: unknown
  ) => {
    where += `
      AND ${clause.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (options.facilityId) {
    addCondition(
      `sr.facility_id = $INDEX`,
      options.facilityId
    );
  }

  if (options.patientId) {
    addCondition(
      `sr.patient_id = $INDEX`,
      options.patientId
    );
  }

  if (options.encounterId) {
    addCondition(
      `sr.encounter_id = $INDEX`,
      options.encounterId
    );
  }

  if (options.requestNumber) {
    addCondition(
      `sr.request_number ILIKE $INDEX`,
      `%${options.requestNumber}%`
    );
  }

  if (options.requestType) {
    addCondition(
      `sr.request_type = $INDEX`,
      options.requestType
    );
  }

  if (options.category) {
    addCondition(
      `sr.category = $INDEX`,
      options.category
    );
  }

  if (options.serviceCode) {
    addCondition(
      `sr.service_code = $INDEX`,
      options.serviceCode
    );
  }

  if (options.serviceName) {
    addCondition(
      `sr.service_name ILIKE $INDEX`,
      `%${options.serviceName}%`
    );
  }

  if (options.status) {
    addCondition(
      `sr.status = $INDEX`,
      options.status
    );
  }

  if (options.intent) {
    addCondition(
      `sr.intent = $INDEX`,
      options.intent
    );
  }

  if (options.priority) {
    addCondition(
      `sr.priority = $INDEX`,
      options.priority
    );
  }

  if (options.requestedByStaffId) {
    addCondition(
      `sr.requested_by_staff_id = $INDEX`,
      options.requestedByStaffId
    );
  }

  if (options.requestedDepartmentId) {
    addCondition(
      `sr.requested_department_id = $INDEX`,
      options.requestedDepartmentId
    );
  }

  if (options.performerDepartmentId) {
    addCondition(
      `sr.performer_department_id = $INDEX`,
      options.performerDepartmentId
    );
  }

  if (options.performerStaffId) {
    addCondition(
      `sr.performer_staff_id = $INDEX`,
      options.performerStaffId
    );
  }

  if (options.requestedFrom) {
    addCondition(
      `sr.requested_at >= $INDEX`,
      options.requestedFrom
    );
  }

  if (options.requestedTo) {
    addCondition(
      `sr.requested_at <= $INDEX`,
      options.requestedTo
    );
  }

  if (options.q) {
    where += `
      AND (
        sr.request_number ILIKE $${index}
        OR sr.service_name ILIKE $${index}
        OR sr.service_code ILIKE $${index}
        OR sr.reason ILIKE $${index}
      )
    `;

    values.push(
      `%${options.q}%`
    );

    index++;
  }

  const limitIndex = index;
  const offsetIndex = index + 1;

  values.push(
    options.limit,
    options.offset
  );

  const sql = `
    SELECT
      sr.id,
      sr.facility_id,
      sr.patient_id,
      sr.encounter_id,
      sr.request_number,
      sr.request_type,
      sr.category,
      sr.service_code,
      sr.service_name,
      sr.status,
      sr.intent,
      sr.priority,
      sr.requested_by_staff_id,
      sr.requested_department_id,
      sr.performer_department_id,
      sr.performer_staff_id,
      sr.requested_at,
      sr.scheduled_at,
      sr.reason,
      sr.clinical_information,
      sr.instructions,
      sr.completed_at,
      sr.cancelled_at,
      sr.cancellation_reason,
      sr.metadata,
      sr.created_at,
      sr.updated_at,

      COUNT(*) OVER() AS total_count

    FROM hms.service_requests sr
    INNER JOIN hms.facilities f
      ON f.id = sr.facility_id

    ${where}

    ORDER BY
      sr.requested_at DESC,
      sr.created_at DESC

    LIMIT $${limitIndex}
    OFFSET $${offsetIndex};
  `;

  const result =
    await query<
      ServiceRequestRow & {
        total_count: string | number;
      }
    >(
      sql,
      values
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows: result.rows.map(
      ({
        total_count: _total,
        ...row
      }) => row
    ),
    total,
  };
}

export async function updateServiceRequest(
  serviceRequestId: string,
  organizationId: string,
  data: UpdateServiceRequestDTO
): Promise<ServiceRequestRow | null> {
  const setClauses: string[] = [];
  const values: unknown[] = [];

  let index = 1;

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
    requestNumber:
      'request_number',
    requestType:
      'request_type',
    category:
      'category',
    serviceCode:
      'service_code',
    serviceName:
      'service_name',
    status:
      'status',
    intent:
      'intent',
    priority:
      'priority',
    requestedByStaffId:
      'requested_by_staff_id',
    requestedDepartmentId:
      'requested_department_id',
    performerDepartmentId:
      'performer_department_id',
    performerStaffId:
      'performer_staff_id',
    scheduledAt:
      'scheduled_at',
    reason:
      'reason',
    clinicalInformation:
      'clinical_information',
    instructions:
      'instructions',
    completedAt:
      'completed_at',
    cancelledAt:
      'cancelled_at',
    cancellationReason:
      'cancellation_reason',
    metadata:
      'metadata',
  };

  for (const [
    key,
    value,
  ] of Object.entries(data)) {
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
    return findServiceRequestById(
      serviceRequestId,
      organizationId
    );
  }

  setClauses.push(
    'updated_at = now()'
  );

  const idIndex = index;
  const organizationIndex =
    index + 1;

  values.push(
    serviceRequestId,
    organizationId
  );

  const result =
    await query<ServiceRequestRow>(
      `
        UPDATE hms.service_requests sr
        SET
          ${setClauses.join(', ')}

        FROM hms.facilities f

        WHERE
          sr.id = $${idIndex}
          AND sr.facility_id = f.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          sr.id,
          sr.facility_id,
          sr.patient_id,
          sr.encounter_id,
          sr.request_number,
          sr.request_type,
          sr.category,
          sr.service_code,
          sr.service_name,
          sr.status,
          sr.intent,
          sr.priority,
          sr.requested_by_staff_id,
          sr.requested_department_id,
          sr.performer_department_id,
          sr.performer_staff_id,
          sr.requested_at,
          sr.scheduled_at,
          sr.reason,
          sr.clinical_information,
          sr.instructions,
          sr.completed_at,
          sr.cancelled_at,
          sr.cancellation_reason,
          sr.metadata,
          sr.created_at,
          sr.updated_at;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteServiceRequest(
  serviceRequestId: string,
  organizationId: string
): Promise<ServiceRequestRow | null> {
  const result =
    await query<ServiceRequestRow>(
      `
        DELETE FROM hms.service_requests sr
        USING hms.facilities f
        WHERE sr.id = $1
          AND sr.facility_id = f.id
          AND f.organization_id = $2
        RETURNING
          sr.id,
          sr.facility_id,
          sr.patient_id,
          sr.encounter_id,
          sr.request_number,
          sr.request_type,
          sr.category,
          sr.service_code,
          sr.service_name,
          sr.status,
          sr.intent,
          sr.priority,
          sr.requested_by_staff_id,
          sr.requested_department_id,
          sr.performer_department_id,
          sr.performer_staff_id,
          sr.requested_at,
          sr.scheduled_at,
          sr.reason,
          sr.clinical_information,
          sr.instructions,
          sr.completed_at,
          sr.cancelled_at,
          sr.cancellation_reason,
          sr.metadata,
          sr.created_at,
          sr.updated_at;
      `,
      [
        serviceRequestId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/** The staff record of a login, in this organization. */
export async function staffIdForLogin(authUserId: string, organizationId: string): Promise<string | null> {
  const result = await query<{ id: string }>(
    'SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1', [authUserId, organizationId]);
  return result.rows[0]?.id ?? null;
}

/** The patient's newest open visit in this facility. */
export async function openVisitFor(patientId: string, facilityId: string, organizationId: string): Promise<string | null> {
  const result = await query<{ id: string }>(
    `SELECT e.id FROM hms.encounters e JOIN hms.facilities f ON f.id = e.facility_id AND f.organization_id = $3
      WHERE e.patient_id = $1 AND e.facility_id = $2 AND e.status = 'in_progress' ORDER BY e.started_at DESC NULLS LAST LIMIT 1`, [patientId, facilityId, organizationId]);
  return result.rows[0]?.id ?? null;
}
