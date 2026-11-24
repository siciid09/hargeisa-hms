import type { PoolClient, QueryResultRow } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  canAmendReport,
  canCancelOrder,
  canTransitionOrder,
  canTransitionReport,
  canVerifyReport,
} from './workflow-rules';
import {
  createOrderSchema,
  updateOrderSchema,
  scheduleOrderSchema,
  searchSchema,
  createStudySchema,
  updateStudySchema,
  createReportSchema,
  updateReportSchema,
  correctionSchema,
  criticalNotificationSchema,
  criticalAcknowledgementSchema,
  criticalFollowUpAssignmentSchema,
  criticalFollowUpCompletionSchema,
  criticalFindingResolutionSchema,
  cancelOrderSchema,
  idSchema,
} from './imaging-workflow.validation';
import type {
  CreateOrderInput,
  UpdateOrderInput,
  ScheduleOrderInput,
  ImagingSearchInput,
  CreateStudyInput,
  UpdateStudyInput,
  CreateReportInput,
  UpdateReportInput,
  CorrectionInput,
  CriticalNotificationInput,
  CriticalAcknowledgementInput,
  CriticalFollowUpAssignmentInput,
  CriticalFollowUpCompletionInput,
  CriticalFindingResolutionInput,
} from './imaging-workflow.validation';
import { patientSearchSql } from '@/lib/search-sql';

interface OrderRow extends QueryResultRow {
  id: string;
  study_id?: string | null;
  organization_id: string;
  service_request_id: string;
  patient_id: string;
  encounter_id: string | null;
  modality: string | null;
  body_site: string | null;
  status: string;
  scheduled_at: Date | string | null;
  performed_at: Date | string | null;
  patient_name?: string;
  medical_record_number?: string;
  request_number?: string;
  service_name?: string;
  encounter_number?: string | null;
}

interface StudyRow extends QueryResultRow {
  id: string;
  organization_id: string;
  imaging_order_id: string;
  patient_id: string;
  status: string;
  accession_number: string | null;
  study_instance_uid: string | null;
  modality: string | null;
  study_date: Date | string | null;
  external_pacs_url: string | null;
  storage_reference: string | null;
  metadata: Record<string, unknown>;
  patient_name?: string;
  medical_record_number?: string;
  order_status?: string;
  report_status?: string | null;
}

interface ReportRow extends QueryResultRow {
  id: string;
  organization_id: string;
  imaging_order_id: string;
  imaging_study_id: string;
  patient_id: string;
  encounter_id: string | null;
  radiologist_staff_id: string | null;
  findings: string | null;
  impression: string | null;
  status: string;
  issued_at: Date | string | null;
  verified_at: Date | string | null;
  is_critical: boolean;
  current_version: number;
  metadata: Record<string, unknown>;
  patient_name?: string;
  medical_record_number?: string;
  modality?: string | null;
  accession_number?: string | null;
  order_status?: string;
  critical_notification_documented?: boolean;
  follow_up_status?: string | null;
  follow_up_assigned_to_staff_id?: string | null;
  follow_up_assignee_name?: string | null;
  follow_up_due_at?: Date | string | null;
  follow_up_completed_at?: Date | string | null;
  finding_resolved_at?: Date | string | null;
}

interface HistoryRow extends QueryResultRow {
  id: string;
  version_number: number;
  status: string;
  findings: string | null;
  impression: string | null;
  issued_at: Date | string | null;
  verified_at: Date | string | null;
  is_critical: boolean;
  metadata: Record<string, unknown>;
  correction_reason: string;
  changed_at: Date | string;
  changed_by_name: string | null;
}

interface CriticalEventRow extends QueryResultRow {
  id: string;
  event_type: string;
  recipient: string;
  contact_method: string | null;
  event_note: string | null;
  occurred_at: Date | string;
  recorded_by_name: string | null;
  notification_event_id?: string | null;
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: { flatten(): unknown } } }, value: unknown, message: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError(message, result.error.flatten());
  return result.data;
}

function date(value: Date | string | null): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function pgCode(error: unknown): string | null {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code ?? '') || null
    : null;
}

function conflictForUnique(error: unknown, message: string): never | void {
  if (pgCode(error) === '23505') throw new ConflictError(message);
}

async function requireActor(client: PoolClient, organizationId: string, authUserId: string): Promise<string> {
  const result = await client.query<{ id: string }>(`
    SELECT u.id
    FROM hms.app_users u
    JOIN hms.staff s ON s.user_id=u.id
    WHERE u.auth_user_id=$1 AND u.status='active'
      AND s.organization_id=$2 AND s.employment_status='active'
    LIMIT 1
  `, [authUserId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Authenticated active staff member was not found in this organization.');
  return result.rows[0].id;
}

function orderDto(row: OrderRow) {
  return {
    id: row.id,
    serviceRequestId: row.service_request_id,
    patientId: row.patient_id,
    patientName: row.patient_name ?? null,
    medicalRecordNumber: row.medical_record_number ?? null,
    encounterId: row.encounter_id,
    encounterNumber: row.encounter_number ?? null,
    requestNumber: row.request_number ?? null,
    serviceName: row.service_name ?? null,
    modality: row.modality,
    bodySite: row.body_site,
    status: row.status,
    scheduledAt: date(row.scheduled_at),
    performedAt: date(row.performed_at),
    studyId: row.study_id ?? null,
  };
}

function studyDto(row: StudyRow) {
  return {
    id: row.id,
    imagingOrderId: row.imaging_order_id,
    patientId: row.patient_id,
    patientName: row.patient_name ?? null,
    medicalRecordNumber: row.medical_record_number ?? null,
    orderStatus: row.order_status ?? null,
    reportStatus: row.report_status ?? null,
    status: row.status,
    accessionNumber: row.accession_number,
    studyInstanceUid: row.study_instance_uid,
    modality: row.modality,
    studyDate: date(row.study_date),
    externalPacsUrl: row.external_pacs_url,
    storageReference: row.storage_reference,
    metadata: row.metadata ?? {},
  };
}

function reportDto(row: ReportRow) {
  return {
    id: row.id,
    imagingOrderId: row.imaging_order_id,
    imagingStudyId: row.imaging_study_id,
    patientId: row.patient_id,
    patientName: row.patient_name ?? null,
    medicalRecordNumber: row.medical_record_number ?? null,
    modality: row.modality ?? null,
    accessionNumber: row.accession_number ?? null,
    orderStatus: row.order_status ?? null,
    encounterId: row.encounter_id,
    radiologistStaffId: row.radiologist_staff_id,
    findings: row.findings,
    impression: row.impression,
    status: row.status,
    issuedAt: date(row.issued_at),
    verifiedAt: date(row.verified_at),
    isCritical: row.is_critical,
    currentVersion: row.current_version,
    criticalNotificationDocumented: row.critical_notification_documented ?? false,
    criticalFollowUpStatus: row.is_critical ? row.follow_up_status ?? 'required' : null,
    criticalFollowUpAssignedToStaffId: row.follow_up_assigned_to_staff_id ?? null,
    criticalFollowUpAssigneeName: row.follow_up_assignee_name ?? null,
    criticalFollowUpDueAt: date(row.follow_up_due_at ?? null),
    criticalFollowUpCompletedAt: date(row.follow_up_completed_at ?? null),
    criticalFindingResolvedAt: date(row.finding_resolved_at ?? null),
    metadata: row.metadata ?? {},
  };
}

const orderSelect = `
  SELECT io.*, COALESCE(NULLIF(p.preferred_name,''),p.first_name) || COALESCE(' '||NULLIF(p.last_name,''),'') AS patient_name,
    p.medical_record_number, sr.request_number, sr.service_name, e.encounter_number,
    (SELECT ims.id FROM hms.imaging_studies ims WHERE ims.imaging_order_id=io.id AND ims.status<>'cancelled' ORDER BY ims.id LIMIT 1) AS study_id
  FROM hms.imaging_orders io
  JOIN hms.patients p ON p.id=io.patient_id AND p.organization_id=io.organization_id
  JOIN hms.service_requests sr ON sr.id=io.service_request_id
  LEFT JOIN hms.encounters e ON e.id=io.encounter_id
`;

const studySelect = `
  SELECT ims.*, COALESCE(NULLIF(p.preferred_name,''),p.first_name) || COALESCE(' '||NULLIF(p.last_name,''),'') AS patient_name,
    p.medical_record_number, io.status AS order_status, ir.status AS report_status
  FROM hms.imaging_studies ims
  JOIN hms.patients p ON p.id=ims.patient_id AND p.organization_id=ims.organization_id
  JOIN hms.imaging_orders io ON io.id=ims.imaging_order_id AND io.organization_id=ims.organization_id
  LEFT JOIN hms.imaging_reports ir ON ir.imaging_study_id=ims.id AND ir.organization_id=ims.organization_id
`;

const reportSelect = `
  SELECT ir.*, COALESCE(NULLIF(p.preferred_name,''),p.first_name) || COALESCE(' '||NULLIF(p.last_name,''),'') AS patient_name,
    p.medical_record_number, ims.modality, ims.accession_number, io.status AS order_status,
    EXISTS (SELECT 1 FROM hms.imaging_critical_events ce WHERE ce.imaging_report_id=ir.id
      AND ce.organization_id=ir.organization_id AND ce.event_type='notification_documented') AS critical_notification_documented,
    cf.follow_up_status, cf.assigned_to_staff_id AS follow_up_assigned_to_staff_id,
    COALESCE(NULLIF(BTRIM(fs.display_name),''), NULLIF(BTRIM(CONCAT_WS(' ',fs.first_name,fs.last_name)),'')) AS follow_up_assignee_name,
    cf.due_at AS follow_up_due_at, cf.completed_at AS follow_up_completed_at, cf.resolved_at AS finding_resolved_at
  FROM hms.imaging_reports ir
  JOIN hms.patients p ON p.id=ir.patient_id AND p.organization_id=ir.organization_id
  JOIN hms.imaging_orders io ON io.id=ir.imaging_order_id AND io.organization_id=ir.organization_id
  JOIN hms.imaging_studies ims ON ims.id=ir.imaging_study_id AND ims.organization_id=ir.organization_id
  LEFT JOIN hms.imaging_critical_followups cf ON cf.imaging_report_id=ir.id AND cf.organization_id=ir.organization_id
  LEFT JOIN hms.staff fs ON fs.id=cf.assigned_to_staff_id AND fs.organization_id=ir.organization_id
`;

async function getOrderForUpdate(client: PoolClient, organizationId: string, orderId: string): Promise<OrderRow> {
  const result = await client.query<OrderRow>(`
    SELECT * FROM hms.imaging_orders WHERE id=$1 AND organization_id=$2 FOR UPDATE
  `, [orderId, organizationId]);
  const row = result.rows[0];
  if (!row) throw new NotFoundError('Imaging order was not found in this organization.');
  return row;
}

async function getReportForUpdate(client: PoolClient, organizationId: string, reportId: string): Promise<ReportRow> {
  const result = await client.query<ReportRow>(`
    SELECT * FROM hms.imaging_reports WHERE id=$1 AND organization_id=$2 FOR UPDATE
  `, [reportId, organizationId]);
  const row = result.rows[0];
  if (!row) throw new NotFoundError('Imaging report was not found in this organization.');
  return row;
}

export async function getImagingOverview(organizationId: string) {
  const result = await query<{
    order_total: number; order_ordered: number; order_scheduled: number; order_in_progress: number;
    order_performed: number; order_completed: number; study_received: number; study_in_reporting: number;
    report_draft: number; report_preliminary: number; report_amended: number; report_verified: number;
    critical_action: number;
  }>(`
    SELECT
      (SELECT count(*)::int FROM hms.imaging_orders WHERE organization_id=$1) AS order_total,
      (SELECT count(*)::int FROM hms.imaging_orders WHERE organization_id=$1 AND status='ordered') AS order_ordered,
      (SELECT count(*)::int FROM hms.imaging_orders WHERE organization_id=$1 AND status='scheduled') AS order_scheduled,
      (SELECT count(*)::int FROM hms.imaging_orders WHERE organization_id=$1 AND status='in_progress') AS order_in_progress,
      (SELECT count(*)::int FROM hms.imaging_orders WHERE organization_id=$1 AND status='performed') AS order_performed,
      (SELECT count(*)::int FROM hms.imaging_orders WHERE organization_id=$1 AND status='completed') AS order_completed,
      (SELECT count(*)::int FROM hms.imaging_studies WHERE organization_id=$1 AND status IN ('legacy_unclassified','received')) AS study_received,
      (SELECT count(*)::int FROM hms.imaging_studies WHERE organization_id=$1 AND status='in_reporting') AS study_in_reporting,
      (SELECT count(*)::int FROM hms.imaging_reports WHERE organization_id=$1 AND status='draft') AS report_draft,
      (SELECT count(*)::int FROM hms.imaging_reports WHERE organization_id=$1 AND status='preliminary') AS report_preliminary,
      (SELECT count(*)::int FROM hms.imaging_reports WHERE organization_id=$1 AND status='amended') AS report_amended,
      (SELECT count(*)::int FROM hms.imaging_reports WHERE organization_id=$1 AND status='verified') AS report_verified,
      (SELECT count(*)::int FROM hms.imaging_reports ir WHERE ir.organization_id=$1 AND ir.is_critical=true AND ir.status<>'cancelled'
        AND NOT EXISTS (SELECT 1 FROM hms.imaging_critical_followups cf WHERE cf.imaging_report_id=ir.id
          AND cf.organization_id=ir.organization_id AND cf.follow_up_status='completed' AND cf.resolved_at IS NOT NULL)) AS critical_action
  `, [organizationId]);
  const row = result.rows[0];
  return {
    orders: { total: row.order_total, ordered: row.order_ordered, scheduled: row.order_scheduled, inProgress: row.order_in_progress, performed: row.order_performed, completed: row.order_completed },
    studies: { awaitingReporting: row.study_received, inReporting: row.study_in_reporting },
    reports: { draft: row.report_draft, preliminary: row.report_preliminary, amended: row.report_amended, verified: row.report_verified },
    criticalFindingsRequiringAction: row.critical_action,
  };
}

export async function searchImagingOrders(organizationId: string, input: unknown) {
  const data = parse(searchSchema, input, 'Invalid Imaging order search parameters.') as ImagingSearchInput;
  const conditions = ['io.organization_id=$1'];
  const params: Array<string | number> = [organizationId];
  if (data.status) { params.push(data.status); conditions.push(`io.status=$${params.length}`); }
  if (data.patientId) { params.push(data.patientId); conditions.push(`io.patient_id=$${params.length}`); }
  if (data.q) {
    params.push(`%${data.q}%`); const p = `$${params.length}`;
    conditions.push(`(${patientSearchSql('p', p)} OR sr.request_number ILIKE ${p} OR sr.service_name ILIKE ${p} OR COALESCE(io.modality,'') ILIKE ${p})`);
  }
  const where = conditions.join(' AND ');
  const count = await query<{ total: number }>(`
    SELECT count(*)::int AS total FROM hms.imaging_orders io
    JOIN hms.patients p ON p.id=io.patient_id AND p.organization_id=io.organization_id
    JOIN hms.service_requests sr ON sr.id=io.service_request_id WHERE ${where}
  `, params);
  const rows = await query<OrderRow>(`${orderSelect} WHERE ${where}
    ORDER BY sr.created_at DESC NULLS LAST, io.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
  [...params, data.limit, data.offset]);
  return { items: rows.rows.map(orderDto), total: count.rows[0]?.total ?? 0, limit: data.limit, offset: data.offset };
}

export async function getImagingOrder(organizationId: string, orderId: string) {
  const id = parse(idSchema, orderId, 'Invalid Imaging order identifier.');
  const result = await query<OrderRow>(`${orderSelect} WHERE io.id=$1 AND io.organization_id=$2 LIMIT 1`, [id, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Imaging order was not found in this organization.');
  return orderDto(result.rows[0]);
}

export async function createImagingOrder(organizationId: string, authUserId: string, input: unknown) {
  const data = parse(createOrderSchema, input, 'Invalid Imaging order data.') as CreateOrderInput;
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const request = await client.query<{ patient_id: string; encounter_id: string | null; request_number: string; service_name: string }>(`
      SELECT sr.patient_id,sr.encounter_id,sr.request_number,sr.service_name
      FROM hms.service_requests sr JOIN hms.facilities f ON f.id=sr.facility_id
      WHERE sr.id=$1 AND f.organization_id=$2 AND sr.request_type='imaging'
        AND sr.status NOT IN ('cancelled','completed')
    `, [data.serviceRequestId, organizationId]);
    const serviceRequest = request.rows[0];
    if (!serviceRequest) throw new NotFoundError('An active Imaging service request was not found in this organization.');
    try {
      const inserted = await client.query<OrderRow>(`
        INSERT INTO hms.imaging_orders (organization_id,service_request_id,patient_id,encounter_id,modality,body_site,status)
        VALUES ($1,$2,$3,$4,$5,$6,'ordered') RETURNING *
      `, [organizationId, data.serviceRequestId, serviceRequest.patient_id, serviceRequest.encounter_id, data.modality ?? null, data.bodySite ?? null]);
      const order = inserted.rows[0];
      await writeAuditEvent(client, { organizationId, authUserId, action: 'RADIOLOGY_ORDER_CREATED', entityType: 'imaging_orders', entityId: order.id, patientId: order.patient_id, encounterId: order.encounter_id ?? undefined, newValues: { serviceRequestId: order.service_request_id, status: order.status, modality: order.modality, bodySite: order.body_site } });
      return orderDto({ ...order, request_number: serviceRequest.request_number, service_name: serviceRequest.service_name });
    } catch (error) {
      conflictForUnique(error, 'This Imaging service request already has an order.');
      throw error;
    }
  });
}

export async function updateImagingOrder(organizationId: string, authUserId: string, orderId: string, input: unknown) {
  const id = parse(idSchema, orderId, 'Invalid Imaging order identifier.');
  const data = parse(updateOrderSchema, input, 'Invalid Imaging order update.') as UpdateOrderInput;
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const old = await getOrderForUpdate(client, organizationId, id);
    if (!['ordered','scheduled'].includes(old.status)) throw new ConflictError('Order details cannot change after performance begins.');
    const updated = await client.query<OrderRow>(`
      UPDATE hms.imaging_orders SET
        modality=CASE WHEN $3::boolean THEN $4::text ELSE modality END,
        body_site=CASE WHEN $5::boolean THEN $6::text ELSE body_site END
      WHERE id=$1 AND organization_id=$2 RETURNING *
    `, [id, organizationId, data.modality !== undefined, data.modality ?? null, data.bodySite !== undefined, data.bodySite ?? null]);
    const row = updated.rows[0];
    await writeAuditEvent(client, { organizationId, authUserId, action: 'RADIOLOGY_ORDER_UPDATED', entityType: 'imaging_orders', entityId: id, patientId: old.patient_id, encounterId: old.encounter_id ?? undefined, oldValues: { modality: old.modality, bodySite: old.body_site }, newValues: { modality: row.modality, bodySite: row.body_site } });
    return orderDto(row);
  });
}

export async function scheduleImagingOrder(organizationId: string, authUserId: string, orderId: string, input: unknown) {
  const id = parse(idSchema, orderId, 'Invalid Imaging order identifier.');
  const data = parse(scheduleOrderSchema, input, 'A valid scheduled time is required.') as ScheduleOrderInput;
  if (new Date(data.scheduledAt).getTime() <= Date.now()) throw new ValidationError('Scheduling time must be in the future.');
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const old = await getOrderForUpdate(client, organizationId, id);
    if (!canTransitionOrder(old.status, 'scheduled')) throw new ConflictError(`An order in ${old.status} state cannot be scheduled.`);
    const row = (await client.query<OrderRow>(`
      UPDATE hms.imaging_orders SET status='scheduled',scheduled_at=$3::timestamptz
      WHERE id=$1 AND organization_id=$2 RETURNING *
    `, [id, organizationId, data.scheduledAt])).rows[0];
    await writeAuditEvent(client, { organizationId, authUserId, action: 'RADIOLOGY_ORDER_SCHEDULED', entityType: 'imaging_orders', entityId: id, patientId: old.patient_id, encounterId: old.encounter_id ?? undefined, oldValues: { status: old.status, scheduledAt: date(old.scheduled_at) }, newValues: { status: row.status, scheduledAt: date(row.scheduled_at) } });
    return orderDto(row);
  });
}

export async function startImagingOrder(organizationId: string, authUserId: string, orderId: string) {
  const id = parse(idSchema, orderId, 'Invalid Imaging order identifier.');
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const old = await getOrderForUpdate(client, organizationId, id);
    if (!canTransitionOrder(old.status, 'in_progress')) throw new ConflictError(`An order in ${old.status} state cannot start.`);
    const row = (await client.query<OrderRow>(`UPDATE hms.imaging_orders SET status='in_progress' WHERE id=$1 AND organization_id=$2 RETURNING *`, [id, organizationId])).rows[0];
    await writeAuditEvent(client, { organizationId, authUserId, action: 'RADIOLOGY_ORDER_STARTED', entityType: 'imaging_orders', entityId: id, patientId: old.patient_id, encounterId: old.encounter_id ?? undefined, oldValues: { status: old.status }, newValues: { status: row.status } });
    return orderDto(row);
  });
}

export async function performImagingOrder(organizationId: string, authUserId: string, orderId: string) {
  const id = parse(idSchema, orderId, 'Invalid Imaging order identifier.');
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const old = await getOrderForUpdate(client, organizationId, id);
    if (!canTransitionOrder(old.status, 'performed')) throw new ConflictError(`An order in ${old.status} state cannot be marked performed.`);
    const row = (await client.query<OrderRow>(`UPDATE hms.imaging_orders SET status='performed',performed_at=now() WHERE id=$1 AND organization_id=$2 RETURNING *`, [id, organizationId])).rows[0];
    const legacyStudies = await client.query<{ id: string }>(`UPDATE hms.imaging_studies SET status='received' WHERE imaging_order_id=$1 AND organization_id=$2 AND status='legacy_unclassified' RETURNING id`, [id, organizationId]);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'RADIOLOGY_ORDER_PERFORMED', entityType: 'imaging_orders', entityId: id, patientId: old.patient_id, encounterId: old.encounter_id ?? undefined, oldValues: { status: old.status }, newValues: { status: row.status, performedAt: date(row.performed_at), legacyStudiesClassified: legacyStudies.rowCount ?? 0 } });
    return orderDto(row);
  });
}

export async function cancelImagingOrder(organizationId: string, authUserId: string, orderId: string, input: unknown = {}) {
  const id = parse(idSchema, orderId, 'Invalid Imaging order identifier.');
  const data = parse(cancelOrderSchema, input, 'Invalid order cancellation data.');
  const cancellationReason = data.reason?.trim() || 'Cancelled by authorized staff.';
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const old = await getOrderForUpdate(client, organizationId, id);
    const study = await client.query<{ exists: boolean }>(`SELECT EXISTS(SELECT 1 FROM hms.imaging_studies WHERE imaging_order_id=$1) AS exists`, [id]);
    if (!canCancelOrder(old.status, study.rows[0].exists)) throw new ConflictError('Only unperformed orders without a recorded study may be cancelled.');
    const row = (await client.query<OrderRow>(`UPDATE hms.imaging_orders SET status='cancelled' WHERE id=$1 AND organization_id=$2 RETURNING *`, [id, organizationId])).rows[0];
    await writeAuditEvent(client, { organizationId, authUserId, action: 'RADIOLOGY_ORDER_CANCELLED', entityType: 'imaging_orders', entityId: id, patientId: old.patient_id, encounterId: old.encounter_id ?? undefined, oldValues: { status: old.status }, newValues: { status: row.status }, reason: cancellationReason });
    return orderDto(row);
  });
}

export async function searchImagingStudies(organizationId: string, input: unknown) {
  const data = parse(searchSchema, input, 'Invalid Imaging study search parameters.') as ImagingSearchInput;
  const conditions = ['ims.organization_id=$1'];
  const params: Array<string | number> = [organizationId];
  if (data.status) { params.push(data.status); conditions.push(`ims.status=$${params.length}`); }
  if (data.patientId) { params.push(data.patientId); conditions.push(`ims.patient_id=$${params.length}`); }
  if (data.imagingOrderId) { params.push(data.imagingOrderId); conditions.push(`ims.imaging_order_id=$${params.length}`); }
  if (data.q) { params.push(`%${data.q}%`); const p=`$${params.length}`; conditions.push(`(COALESCE(ims.accession_number,'') ILIKE ${p} OR COALESCE(ims.study_instance_uid,'') ILIKE ${p} OR COALESCE(ims.modality,'') ILIKE ${p} OR ${patientSearchSql('p', p)})`); }
  const where=conditions.join(' AND ');
  const count=await query<{total:number}>(`SELECT count(*)::int total FROM hms.imaging_studies ims JOIN hms.patients p ON p.id=ims.patient_id AND p.organization_id=ims.organization_id WHERE ${where}`,params);
  const rows=await query<StudyRow>(`${studySelect} WHERE ${where} ORDER BY ims.study_date DESC NULLS LAST,ims.id DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,[...params,data.limit,data.offset]);
  return {items:rows.rows.map(studyDto),total:count.rows[0]?.total??0,limit:data.limit,offset:data.offset};
}

export async function getImagingStudy(organizationId: string, studyId: string) {
  const id=parse(idSchema,studyId,'Invalid Imaging study identifier.');
  const result=await query<StudyRow>(`${studySelect} WHERE ims.id=$1 AND ims.organization_id=$2 LIMIT 1`,[id,organizationId]);
  if(!result.rows[0]) throw new NotFoundError('Imaging study was not found in this organization.');
  return studyDto(result.rows[0]);
}

export async function createImagingStudy(organizationId: string, authUserId: string, input: unknown) {
  const data=parse(createStudySchema,input,'Invalid Imaging study data.') as CreateStudyInput;
  return transaction(async(client)=>{
    await requireActor(client,organizationId,authUserId);
    const order=(await client.query<OrderRow>(`SELECT * FROM hms.imaging_orders WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[data.imagingOrderId,organizationId])).rows[0];
    if(!order) throw new NotFoundError('Imaging order was not found in this organization.');
    if(order.status!=='performed') throw new ConflictError('A study can be registered only for a performed order.');
    try {
      const inserted=await client.query<StudyRow>(`INSERT INTO hms.imaging_studies
        (organization_id,imaging_order_id,patient_id,status,accession_number,study_instance_uid,modality,study_date,external_pacs_url,storage_reference,metadata)
        VALUES($1,$2,$3,'received',$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING *`,
      [organizationId,order.id,order.patient_id,data.accessionNumber??null,data.studyInstanceUid??null,data.modality??order.modality,data.studyDate??null,data.externalPacsUrl??null,data.storageReference??null,JSON.stringify(data.metadata??{})]);
      const row=inserted.rows[0];
      await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_STUDY_CREATED',entityType:'imaging_studies',entityId:row.id,patientId:row.patient_id,encounterId:order.encounter_id??undefined,newValues:{imagingOrderId:row.imaging_order_id,status:row.status,accessionNumber:row.accession_number,modality:row.modality}});
      return studyDto(row);
    } catch(error) { conflictForUnique(error,'Accession number, Study Instance UID, or study report mapping already exists.'); throw error; }
  });
}

export async function updateImagingStudy(organizationId: string, authUserId: string, studyId: string, input: unknown) {
  const id=parse(idSchema,studyId,'Invalid Imaging study identifier.');
  const data=parse(updateStudySchema,input,'Invalid Imaging study update.') as UpdateStudyInput;
  return transaction(async(client)=>{
    await requireActor(client,organizationId,authUserId);
    const old=(await client.query<StudyRow>(`SELECT * FROM hms.imaging_studies WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[id,organizationId])).rows[0];
    if(!old) throw new NotFoundError('Imaging study was not found in this organization.');
    if(!['legacy_unclassified','received','in_reporting'].includes(old.status)) throw new ConflictError('Reported or cancelled studies cannot be edited.');
    try {
      const row=(await client.query<StudyRow>(`UPDATE hms.imaging_studies SET
        accession_number=CASE WHEN $3::boolean THEN $4::text ELSE accession_number END,
        study_instance_uid=CASE WHEN $5::boolean THEN $6::text ELSE study_instance_uid END,
        modality=CASE WHEN $7::boolean THEN $8::text ELSE modality END,
        study_date=CASE WHEN $9::boolean THEN $10::timestamptz ELSE study_date END,
        external_pacs_url=CASE WHEN $11::boolean THEN $12::text ELSE external_pacs_url END,
        storage_reference=CASE WHEN $13::boolean THEN $14::text ELSE storage_reference END,
        metadata=CASE WHEN $15::boolean THEN $16::jsonb ELSE metadata END
        WHERE id=$1 AND organization_id=$2 RETURNING *`,
      [id,organizationId,data.accessionNumber!==undefined,data.accessionNumber??null,data.studyInstanceUid!==undefined,data.studyInstanceUid??null,data.modality!==undefined,data.modality??null,data.studyDate!==undefined,data.studyDate??null,data.externalPacsUrl!==undefined,data.externalPacsUrl??null,data.storageReference!==undefined,data.storageReference??null,data.metadata!==undefined,JSON.stringify(data.metadata??{})])).rows[0];
      await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_STUDY_UPDATED',entityType:'imaging_studies',entityId:id,patientId:old.patient_id,oldValues:{status:old.status,accessionNumber:old.accession_number,modality:old.modality},newValues:{status:row.status,accessionNumber:row.accession_number,modality:row.modality}});
      return studyDto(row);
    } catch(error) { conflictForUnique(error,'Accession number or Study Instance UID already exists in this organization.'); throw error; }
  });
}

export async function searchImagingReports(organizationId: string, input: unknown) {
  const data=parse(searchSchema,input,'Invalid Imaging report search parameters.') as ImagingSearchInput;
  const conditions=['ir.organization_id=$1'];const params:Array<string|number>=[organizationId];
  if(data.status){params.push(data.status);conditions.push(`ir.status=$${params.length}`);}
  if(data.patientId){params.push(data.patientId);conditions.push(`ir.patient_id=$${params.length}`);}
  if(data.imagingStudyId){params.push(data.imagingStudyId);conditions.push(`ir.imaging_study_id=$${params.length}`);}
  if(data.imagingOrderId){params.push(data.imagingOrderId);conditions.push(`ir.imaging_order_id=$${params.length}`);}
  if(data.q){params.push(`%${data.q}%`);const p=`$${params.length}`;conditions.push(`(COALESCE(ims.accession_number,'') ILIKE ${p} OR COALESCE(ims.modality,'') ILIKE ${p} OR ${patientSearchSql('p', p)})`);}
  const where=conditions.join(' AND ');
  const count=await query<{total:number}>(`SELECT count(*)::int total FROM hms.imaging_reports ir JOIN hms.patients p ON p.id=ir.patient_id AND p.organization_id=ir.organization_id JOIN hms.imaging_studies ims ON ims.id=ir.imaging_study_id AND ims.organization_id=ir.organization_id WHERE ${where}`,params);
  const rows=await query<ReportRow>(`${reportSelect} WHERE ${where} ORDER BY ir.issued_at DESC NULLS LAST,ir.id DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,[...params,data.limit,data.offset]);
  return {items:rows.rows.map(reportDto),total:count.rows[0]?.total??0,limit:data.limit,offset:data.offset};
}

export async function getImagingReport(organizationId: string, reportId: string) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const result=await query<ReportRow>(`${reportSelect} WHERE ir.id=$1 AND ir.organization_id=$2 LIMIT 1`,[id,organizationId]);
  if(!result.rows[0]) throw new NotFoundError('Imaging report was not found in this organization.');
  return reportDto(result.rows[0]);
}

export async function createImagingReport(organizationId: string, authUserId: string, input: unknown) {
  const data=parse(createReportSchema,input,'Invalid Imaging report data.') as CreateReportInput;
  return transaction(async(client)=>{
    await requireActor(client,organizationId,authUserId);
    const study=(await client.query<StudyRow>(`SELECT ims.* FROM hms.imaging_studies ims WHERE ims.id=$1 AND ims.organization_id=$2 FOR UPDATE`,[data.imagingStudyId,organizationId])).rows[0];
    if(!study) throw new NotFoundError('Imaging study was not found in this organization.');
    const order=(await client.query<OrderRow>(`SELECT * FROM hms.imaging_orders WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[study.imaging_order_id,organizationId])).rows[0];
    if(!order || order.patient_id!==study.patient_id) throw new ValidationError('Study/order/patient relationship is inconsistent.');
    if(order.status!=='performed' || !['legacy_unclassified','received','in_reporting'].includes(study.status)) throw new ConflictError('A report can be created only for a performed order and an active study.');
    if(data.radiologistStaffId){const staff=await client.query(`SELECT 1 FROM hms.staff WHERE id=$1 AND organization_id=$2 AND employment_status='active'`,[data.radiologistStaffId,organizationId]);if(!staff.rows.length)throw new NotFoundError('Radiologist staff member was not found in this organization.');}
    try {
      const row=(await client.query<ReportRow>(`INSERT INTO hms.imaging_reports
        (organization_id,imaging_order_id,imaging_study_id,patient_id,encounter_id,radiologist_staff_id,findings,impression,status,issued_at,metadata)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'draft',NULL,$9::jsonb) RETURNING *`,
      [organizationId,order.id,study.id,order.patient_id,order.encounter_id,data.radiologistStaffId??null,data.findings??null,data.impression??null,JSON.stringify(data.metadata??{})])).rows[0];
      if(study.status==='received'||study.status==='legacy_unclassified') await client.query(`UPDATE hms.imaging_studies SET status='in_reporting' WHERE id=$1 AND organization_id=$2`,[study.id,organizationId]);
      await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_REPORT_CREATED',entityType:'imaging_reports',entityId:row.id,patientId:row.patient_id,encounterId:row.encounter_id??undefined,newValues:{imagingOrderId:row.imaging_order_id,imagingStudyId:row.imaging_study_id,status:row.status}});
      return reportDto(row);
    } catch(error) { conflictForUnique(error,'This study already has a report.'); throw error; }
  });
}

export async function updateImagingReport(organizationId: string, authUserId: string, reportId: string, input: unknown) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const data=parse(updateReportSchema,input,'Invalid Imaging report update.') as UpdateReportInput;
  return transaction(async(client)=>{
    await requireActor(client,organizationId,authUserId);
    const old=await getReportForUpdate(client,organizationId,id);
    if(!['draft','preliminary'].includes(old.status)) throw new ConflictError('Finalized reports require the correction workflow; only drafts and preliminary reports can be edited.');
    if(data.radiologistStaffId){const staff=await client.query(`SELECT 1 FROM hms.staff WHERE id=$1 AND organization_id=$2 AND employment_status='active'`,[data.radiologistStaffId,organizationId]);if(!staff.rows.length)throw new NotFoundError('Radiologist staff member was not found in this organization.');}
    const row=(await client.query<ReportRow>(`UPDATE hms.imaging_reports SET
      findings=CASE WHEN $3::boolean THEN $4::text ELSE findings END,
      impression=CASE WHEN $5::boolean THEN $6::text ELSE impression END,
      radiologist_staff_id=CASE WHEN $7::boolean THEN $8::uuid ELSE radiologist_staff_id END,
      metadata=CASE WHEN $9::boolean THEN $10::jsonb ELSE metadata END
      WHERE id=$1 AND organization_id=$2 RETURNING *`,
    [id,organizationId,data.findings!==undefined,data.findings??null,data.impression!==undefined,data.impression??null,data.radiologistStaffId!==undefined,data.radiologistStaffId??null,data.metadata!==undefined,JSON.stringify(data.metadata??{})])).rows[0];
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_REPORT_UPDATED',entityType:'imaging_reports',entityId:id,patientId:old.patient_id,encounterId:old.encounter_id??undefined,oldValues:{status:old.status,currentVersion:old.current_version},newValues:{status:row.status,currentVersion:row.current_version}});
    return reportDto(row);
  });
}

export async function markReportPreliminary(organizationId: string, authUserId: string, reportId: string) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  return transaction(async(client)=>{
    await requireActor(client,organizationId,authUserId);
    const old=await getReportForUpdate(client,organizationId,id);
    if(!canTransitionReport(old.status,'preliminary')) throw new ConflictError(`A report in ${old.status} state cannot be marked preliminary.`);
    const row=(await client.query<ReportRow>(`UPDATE hms.imaging_reports SET status='preliminary',issued_at=COALESCE(issued_at,now()) WHERE id=$1 AND organization_id=$2 RETURNING *`,[id,organizationId])).rows[0];
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_REPORT_PRELIMINARY',entityType:'imaging_reports',entityId:id,patientId:old.patient_id,encounterId:old.encounter_id??undefined,oldValues:{status:old.status},newValues:{status:row.status}});
    return reportDto(row);
  });
}

export async function verifyImagingReport(organizationId: string, authUserId: string, reportId: string) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  return transaction(async(client)=>{
    await requireActor(client,organizationId,authUserId);
    const old=await getReportForUpdate(client,organizationId,id);
    const order=(await client.query<OrderRow>(`SELECT * FROM hms.imaging_orders WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[old.imaging_order_id,organizationId])).rows[0];
    if(!order) throw new NotFoundError('Imaging order was not found in this organization.');
    const notification=await client.query<{exists:boolean}>(`SELECT EXISTS(SELECT 1 FROM hms.imaging_critical_events WHERE imaging_report_id=$1 AND organization_id=$2 AND event_type='notification_documented') AS exists`,[id,organizationId]);
    if(!canVerifyReport({status:old.status,orderStatus:order.status,findings:old.findings,impression:old.impression,isCritical:old.is_critical,notificationDocumented:notification.rows[0].exists})) {
      throw new ConflictError(old.is_critical&&!notification.rows[0].exists?'Document the critical finding notification before verification.':'Report verification requires a preliminary/amended report, a performed order, and both findings and impression.');
    }
    const row=(await client.query<ReportRow>(`UPDATE hms.imaging_reports SET status='verified',verified_at=now() WHERE id=$1 AND organization_id=$2 RETURNING *`,[id,organizationId])).rows[0];
    await client.query(`UPDATE hms.imaging_studies SET status='reported' WHERE id=$1 AND organization_id=$2 AND status IN ('legacy_unclassified','received','in_reporting')`,[old.imaging_study_id,organizationId]);
    const pending=(await client.query<{count:number}>(`SELECT count(*)::int count FROM hms.imaging_studies s
      WHERE s.imaging_order_id=$1 AND s.organization_id=$2 AND NOT EXISTS(
        SELECT 1 FROM hms.imaging_reports ir WHERE ir.imaging_study_id=s.id AND ir.organization_id=s.organization_id AND ir.status='verified')`,[old.imaging_order_id,organizationId])).rows[0]?.count??0;
    let orderCompleted=false;
    if(pending===0&&order.status==='performed'){
      await client.query(`UPDATE hms.imaging_orders SET status='completed' WHERE id=$1 AND organization_id=$2`,[order.id,organizationId]);
      orderCompleted=true;
      await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_ORDER_COMPLETED',entityType:'imaging_orders',entityId:order.id,patientId:order.patient_id,encounterId:order.encounter_id??undefined,oldValues:{status:order.status},newValues:{status:'completed'}});
    }
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_REPORT_VERIFIED',entityType:'imaging_reports',entityId:id,patientId:old.patient_id,encounterId:old.encounter_id??undefined,oldValues:{status:old.status,currentVersion:old.current_version},newValues:{status:row.status,verifiedAt:date(row.verified_at),currentVersion:row.current_version}});
    return {...reportDto(row),orderCompleted};
  });
}

export async function correctImagingReport(organizationId: string, authUserId: string, reportId: string, input: unknown) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const data=parse(correctionSchema,input,'A correction reason and revised report field are required.') as CorrectionInput;
  return transaction(async(client)=>{
    const appUserId=await requireActor(client,organizationId,authUserId);
    const old=await getReportForUpdate(client,organizationId,id);
    if(!canAmendReport(old.status)) throw new ConflictError('Only finalized reports can be corrected or amended.');
    if(data.radiologistStaffId){const staff=await client.query(`SELECT 1 FROM hms.staff WHERE id=$1 AND organization_id=$2 AND employment_status='active'`,[data.radiologistStaffId,organizationId]);if(!staff.rows.length)throw new NotFoundError('Radiologist staff member was not found in this organization.');}
    const nextFindings=data.findings===undefined?old.findings:data.findings;
    const nextImpression=data.impression===undefined?old.impression:data.impression;
    const nextMetadata=data.metadata===undefined?old.metadata:data.metadata;
    const nextRadiologist=data.radiologistStaffId===undefined?old.radiologist_staff_id:data.radiologistStaffId;
    if(nextFindings===old.findings&&nextImpression===old.impression&&JSON.stringify(nextMetadata)===JSON.stringify(old.metadata)&&nextRadiologist===old.radiologist_staff_id) throw new ValidationError('Correction content must differ from the current finalized report.');
    await client.query(`INSERT INTO hms.imaging_report_versions
      (organization_id,imaging_report_id,version_number,status,imaging_order_id,imaging_study_id,patient_id,encounter_id,radiologist_staff_id,findings,impression,issued_at,verified_at,is_critical,metadata,changed_by_user_id,correction_reason)
      SELECT ir.organization_id,ir.id,ir.current_version,ir.status,ir.imaging_order_id,ir.imaging_study_id,ir.patient_id,ir.encounter_id,ir.radiologist_staff_id,ir.findings,ir.impression,ir.issued_at,ir.verified_at,ir.is_critical,ir.metadata,$3,$4
      FROM hms.imaging_reports ir WHERE ir.id=$1 AND ir.organization_id=$2`,
    [id,organizationId,appUserId,data.reason]);
    const row=(await client.query<ReportRow>(`UPDATE hms.imaging_reports SET
      findings=CASE WHEN $3::boolean THEN $4::text ELSE findings END,
      impression=CASE WHEN $5::boolean THEN $6::text ELSE impression END,
      radiologist_staff_id=CASE WHEN $7::boolean THEN $8::uuid ELSE radiologist_staff_id END,
      metadata=CASE WHEN $9::boolean THEN $10::jsonb ELSE metadata END,
      status='amended',verified_at=NULL,issued_at=now(),current_version=current_version+1
      WHERE id=$1 AND organization_id=$2 RETURNING *`,
    [id,organizationId,data.findings!==undefined,data.findings??null,data.impression!==undefined,data.impression??null,data.radiologistStaffId!==undefined,data.radiologistStaffId??null,data.metadata!==undefined,JSON.stringify(data.metadata??{})])).rows[0];
    if(old.is_critical){
      const followUp=(await client.query(`SELECT id,follow_up_status,assigned_to_staff_id,due_at,resolved_at FROM hms.imaging_critical_followups WHERE imaging_report_id=$1 AND organization_id=$2 FOR UPDATE`,[id,organizationId])).rows[0];
      if(followUp&&(followUp.follow_up_status!=='required'||followUp.resolved_at)){
        await client.query(`UPDATE hms.imaging_critical_followups SET follow_up_status='required',assigned_to_staff_id=NULL,due_at=NULL,completed_at=NULL,completed_by_user_id=NULL,completion_note=NULL,resolved_at=NULL,resolved_by_user_id=NULL,resolution_note=NULL,updated_by_user_id=$3 WHERE id=$1 AND organization_id=$2`,[followUp.id,organizationId,appUserId]);
        await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_CRITICAL_FOLLOW_UP_REOPENED',entityType:'imaging_reports',entityId:id,patientId:old.patient_id,encounterId:old.encounter_id??undefined,oldValues:{status:followUp.follow_up_status,assignedToStaffId:followUp.assigned_to_staff_id,dueAt:date(followUp.due_at),resolvedAt:date(followUp.resolved_at)},newValues:{status:'required',reason:'critical report amended'}});
      }
    }
    await client.query(`UPDATE hms.imaging_studies SET status='in_reporting' WHERE id=$1 AND organization_id=$2 AND status='reported'`,[old.imaging_study_id,organizationId]);
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_REPORT_AMENDED',entityType:'imaging_reports',entityId:id,patientId:old.patient_id,encounterId:old.encounter_id??undefined,oldValues:{status:old.status,currentVersion:old.current_version},newValues:{status:row.status,currentVersion:row.current_version},reason:data.reason});
    return reportDto(row);
  });
}

export async function markImagingReportCritical(organizationId: string, authUserId: string, reportId: string) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  return transaction(async(client)=>{
    const appUserId=await requireActor(client,organizationId,authUserId);
    const old=await getReportForUpdate(client,organizationId,id);
    if(!['draft','preliminary','amended'].includes(old.status)) throw new ConflictError('A finalized report must be amended before a critical designation can change.');
    if(old.is_critical) throw new ConflictError('This report is already marked critical.');
    const row=(await client.query<ReportRow>(`UPDATE hms.imaging_reports SET is_critical=true WHERE id=$1 AND organization_id=$2 RETURNING *`,[id,organizationId])).rows[0];
    await client.query(`INSERT INTO hms.imaging_critical_followups (organization_id,imaging_report_id,follow_up_status,created_by_user_id,updated_by_user_id)
      VALUES($1,$2,'required',$3,$3) ON CONFLICT (organization_id,imaging_report_id) DO NOTHING`,[organizationId,id,appUserId]);
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_CRITICAL_FINDING_MARKED',entityType:'imaging_reports',entityId:id,patientId:old.patient_id,encounterId:old.encounter_id??undefined,oldValues:{isCritical:false},newValues:{isCritical:true,status:row.status}});
    return reportDto(row);
  });
}

export async function documentCriticalNotification(organizationId: string, authUserId: string, reportId: string, input: unknown) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const data=parse(criticalNotificationSchema,input,'Invalid critical notification documentation.') as CriticalNotificationInput;
  return transaction(async(client)=>{
    const appUserId=await requireActor(client,organizationId,authUserId);
    const report=await getReportForUpdate(client,organizationId,id);
    if(!report.is_critical||report.status==='cancelled') throw new ConflictError('Only an active critical report can receive notification documentation.');
    const event=(await client.query<CriticalEventRow>(`INSERT INTO hms.imaging_critical_events
      (organization_id,imaging_report_id,event_type,recipient,contact_method,event_note,recorded_by_user_id)
      VALUES($1,$2,'notification_documented',$3,$4,$5,$6) RETURNING *`,[organizationId,id,data.recipient,data.contactMethod,data.note??null,appUserId])).rows[0];
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_CRITICAL_NOTIFICATION_DOCUMENTED',entityType:'imaging_reports',entityId:id,patientId:report.patient_id,encounterId:report.encounter_id??undefined,newValues:{eventType:event.event_type,contactMethod:event.contact_method,recordedAt:date(event.occurred_at)}});
    return {id:event.id,eventType:event.event_type,recipient:event.recipient,contactMethod:event.contact_method,note:event.event_note,occurredAt:date(event.occurred_at),delivery:'manually documented; no external message was sent by the application'};
  });
}

export async function recordCriticalAcknowledgement(organizationId: string, authUserId: string, reportId: string, input: unknown) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const data=parse(criticalAcknowledgementSchema,input,'Invalid critical finding acknowledgement.') as CriticalAcknowledgementInput;
  return transaction(async(client)=>{
    const appUserId=await requireActor(client,organizationId,authUserId);
    const report=await getReportForUpdate(client,organizationId,id);
    if(!report.is_critical) throw new ConflictError('Only a report marked critical can record an acknowledgement.');
    const notification=(await client.query<{id:string}>(`SELECT id FROM hms.imaging_critical_events WHERE id=$1 AND imaging_report_id=$2 AND organization_id=$3 AND event_type='notification_documented'`,[data.notificationEventId,id,organizationId])).rows[0];
    if(!notification) throw new ConflictError('Select a notification documented for this critical report before recording acknowledgement.');
    const selectExisting=()=>client.query<CriticalEventRow>(`SELECT * FROM hms.imaging_critical_events WHERE notification_event_id=$1 AND organization_id=$2 AND imaging_report_id=$3 AND event_type='acknowledgement_recorded' AND lower(btrim(recipient))=lower(btrim($4)) LIMIT 1`,[notification.id,organizationId,id,data.recipient]);
    const prior=(await selectExisting()).rows[0];
    if(prior) return {id:prior.id,eventType:prior.event_type,notificationEventId:notification.id,recipient:prior.recipient,note:prior.event_note,occurredAt:date(prior.occurred_at),duplicate:true};
    const inserted=await client.query<CriticalEventRow>(`INSERT INTO hms.imaging_critical_events
        (organization_id,imaging_report_id,event_type,notification_event_id,recipient,event_note,recorded_by_user_id)
        VALUES($1,$2,'acknowledgement_recorded',$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING *`,[organizationId,id,notification.id,data.recipient,data.note??null,appUserId]);
    const event=inserted.rows[0];
    if(!event) {
      const duplicate=(await selectExisting()).rows[0];
      if(!duplicate) throw new ConflictError('This acknowledgement already exists for the selected notification.');
      return {id:duplicate.id,eventType:duplicate.event_type,notificationEventId:notification.id,recipient:duplicate.recipient,note:duplicate.event_note,occurredAt:date(duplicate.occurred_at),duplicate:true};
    }
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_CRITICAL_ACKNOWLEDGEMENT_RECORDED',entityType:'imaging_reports',entityId:id,patientId:report.patient_id,encounterId:report.encounter_id??undefined,newValues:{eventType:event.event_type,notificationEventId:notification.id,recipient:event.recipient,recordedByUserId:appUserId,recordedAt:date(event.occurred_at)}});
    return {id:event.id,eventType:event.event_type,notificationEventId:notification.id,recipient:event.recipient,note:event.event_note,occurredAt:date(event.occurred_at),duplicate:false};
  });
}

async function lockCriticalFollowUp(client: PoolClient, organizationId: string, reportId: string, appUserId: string) {
  await client.query(`INSERT INTO hms.imaging_critical_followups
    (organization_id,imaging_report_id,follow_up_status,created_by_user_id,updated_by_user_id)
    VALUES($1,$2,'required',$3,$3) ON CONFLICT (organization_id,imaging_report_id) DO NOTHING`,[organizationId,reportId,appUserId]);
  const result=await client.query(`SELECT cf.* FROM hms.imaging_critical_followups cf
    JOIN hms.imaging_reports ir ON ir.id=cf.imaging_report_id AND ir.organization_id=cf.organization_id
    WHERE cf.imaging_report_id=$1 AND cf.organization_id=$2 AND ir.is_critical=true AND ir.status<>'cancelled' FOR UPDATE OF cf`,[reportId,organizationId]);
  if(!result.rows[0]) throw new ConflictError('Critical follow-up is not available for this report.');
  return result.rows[0] as {id:string;follow_up_status:string;assigned_to_staff_id:string|null;due_at:Date|string|null;completed_at:Date|string|null;resolved_at:Date|string|null};
}

export async function assignCriticalFollowUpToSelf(organizationId: string, authUserId: string, reportId: string, input: unknown) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const data=parse(criticalFollowUpAssignmentSchema,input,'Enter a valid follow-up due date.') as CriticalFollowUpAssignmentInput;
  return transaction(async(client)=>{
    const appUserId=await requireActor(client,organizationId,authUserId);
    const report=await getReportForUpdate(client,organizationId,id);
    const prior=await lockCriticalFollowUp(client,organizationId,id,appUserId);
    if(prior.follow_up_status==='completed') throw new ConflictError('Completed critical follow-up cannot be reassigned.');
    const assignee=(await client.query<{id:string}>(`SELECT id FROM hms.staff WHERE user_id=$1 AND organization_id=$2 AND employment_status='active' LIMIT 1`,[appUserId,organizationId])).rows[0];
    if(!assignee) throw new NotFoundError('An active staff profile is required to take follow-up responsibility.');
    const row=(await client.query(`UPDATE hms.imaging_critical_followups SET follow_up_status='assigned',assigned_to_staff_id=$3,due_at=$4,updated_by_user_id=$5 WHERE id=$1 AND organization_id=$2 RETURNING *`,[prior.id,organizationId,assignee.id,data.dueAt??null,appUserId])).rows[0];
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_CRITICAL_FOLLOW_UP_ASSIGNED',entityType:'imaging_reports',entityId:id,patientId:report.patient_id,encounterId:report.encounter_id??undefined,oldValues:{status:prior.follow_up_status,assignedToStaffId:prior.assigned_to_staff_id},newValues:{status:row.follow_up_status,assignedToStaffId:row.assigned_to_staff_id,dueAt:date(row.due_at)}});
    return {status:row.follow_up_status,assignedToStaffId:row.assigned_to_staff_id,dueAt:date(row.due_at),completedAt:date(row.completed_at),resolvedAt:date(row.resolved_at)};
  });
}

export async function completeCriticalFollowUp(organizationId: string, authUserId: string, reportId: string, input: unknown) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const data=parse(criticalFollowUpCompletionSchema,input,'Add a note before completing critical follow-up.') as CriticalFollowUpCompletionInput;
  return transaction(async(client)=>{
    const appUserId=await requireActor(client,organizationId,authUserId);
    const report=await getReportForUpdate(client,organizationId,id);
    const prior=await lockCriticalFollowUp(client,organizationId,id,appUserId);
    if(prior.follow_up_status==='completed') throw new ConflictError('Critical follow-up is already recorded as completed.');
    const row=(await client.query(`UPDATE hms.imaging_critical_followups SET follow_up_status='completed',completed_at=now(),completed_by_user_id=$3,completion_note=$4,updated_by_user_id=$3 WHERE id=$1 AND organization_id=$2 RETURNING *`,[prior.id,organizationId,appUserId,data.note])).rows[0];
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_CRITICAL_FOLLOW_UP_COMPLETED',entityType:'imaging_reports',entityId:id,patientId:report.patient_id,encounterId:report.encounter_id??undefined,oldValues:{status:prior.follow_up_status},newValues:{status:row.follow_up_status,completedAt:date(row.completed_at),completionNote:row.completion_note}});
    return {status:row.follow_up_status,completedAt:date(row.completed_at),resolvedAt:date(row.resolved_at)};
  });
}

export async function documentCriticalFindingResolution(organizationId: string, authUserId: string, reportId: string, input: unknown) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  const data=parse(criticalFindingResolutionSchema,input,'Add a note to document finding resolution.') as CriticalFindingResolutionInput;
  return transaction(async(client)=>{
    const appUserId=await requireActor(client,organizationId,authUserId);
    const report=await getReportForUpdate(client,organizationId,id);
    const prior=await lockCriticalFollowUp(client,organizationId,id,appUserId);
    if(prior.follow_up_status!=='completed') throw new ConflictError('Complete and document follow-up before recording finding resolution.');
    if(prior.resolved_at) throw new ConflictError('Finding resolution has already been documented.');
    const row=(await client.query(`UPDATE hms.imaging_critical_followups SET resolved_at=now(),resolved_by_user_id=$3,resolution_note=$4,updated_by_user_id=$3 WHERE id=$1 AND organization_id=$2 RETURNING *`,[prior.id,organizationId,appUserId,data.note])).rows[0];
    await writeAuditEvent(client,{organizationId,authUserId,action:'RADIOLOGY_CRITICAL_FINDING_RESOLVED',entityType:'imaging_reports',entityId:id,patientId:report.patient_id,encounterId:report.encounter_id??undefined,oldValues:{resolvedAt:null},newValues:{resolvedAt:date(row.resolved_at),resolutionNote:row.resolution_note}});
    return {status:row.follow_up_status,resolvedAt:date(row.resolved_at)};
  });
}

export async function getImagingReportHistory(organizationId: string, reportId: string) {
  const id=parse(idSchema,reportId,'Invalid Imaging report identifier.');
  await getImagingReport(organizationId,id);
  const [versions,events]=await Promise.all([
    query<HistoryRow>(`SELECT v.id,v.version_number,v.status,v.findings,v.impression,v.issued_at,v.verified_at,v.is_critical,v.metadata,v.correction_reason,v.changed_at,
      COALESCE(NULLIF(BTRIM(s.display_name),''),NULLIF(BTRIM(CONCAT_WS(' ',s.first_name,s.last_name)),'')) AS changed_by_name
      FROM hms.imaging_report_versions v LEFT JOIN hms.app_users u ON u.id=v.changed_by_user_id
      LEFT JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=v.organization_id
      WHERE v.imaging_report_id=$1 AND v.organization_id=$2 ORDER BY v.version_number`,[id,organizationId]),
    query<CriticalEventRow>(`SELECT ce.id,ce.event_type,ce.notification_event_id,ce.recipient,ce.contact_method,ce.event_note,ce.occurred_at,
      COALESCE(NULLIF(BTRIM(s.display_name),''),NULLIF(BTRIM(CONCAT_WS(' ',s.first_name,s.last_name)),'')) AS recorded_by_name
      FROM hms.imaging_critical_events ce JOIN hms.app_users u ON u.id=ce.recorded_by_user_id
      JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=ce.organization_id
      WHERE ce.imaging_report_id=$1 AND ce.organization_id=$2 ORDER BY ce.occurred_at,ce.id`,[id,organizationId]),
  ]);
  return {
    versions:versions.rows.map((row)=>({id:row.id,version:row.version_number,status:row.status,findings:row.findings,impression:row.impression,issuedAt:date(row.issued_at),verifiedAt:date(row.verified_at),isCritical:row.is_critical,metadata:row.metadata,correctionReason:row.correction_reason,changedAt:date(row.changed_at),changedBy:row.changed_by_name??'Staff member'})),
    criticalEvents:events.rows.map((row)=>({id:row.id,eventType:row.event_type,notificationEventId:row.notification_event_id??null,recipient:row.recipient,contactMethod:row.contact_method,note:row.event_note,occurredAt:date(row.occurred_at),recordedBy:row.recorded_by_name??'Staff member'})),
  };
}
