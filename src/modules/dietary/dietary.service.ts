import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  canonicalRequestJson,
  isDietaryReviewCurrent,
  isDietaryServiceTransitionAllowed,
} from './dietary.rules.mjs';
import {
  dietaryCatalogInput,
  dietaryCatalogUpdateInput,
  dietaryConfigurationInput,
  dietaryDiscontinueInput,
  dietaryEligibleWardInput,
  dietaryHoldInput,
  dietaryHoldReleaseInput,
  dietaryIdempotencyInput,
  dietaryMealTargetInput,
  dietaryMealWindowInput,
  dietaryMealWindowUpdateInput,
  dietaryOrderChangeInput,
  dietaryOrderInput,
  dietaryServiceActionInput,
  dietaryServiceAcknowledgmentInput,
  dietaryServiceCorrectionInput,
  dietaryServiceResumeInput,
  dietaryServiceReviewInput,
  dietaryEligibleWardUpdateInput,
} from './dietary.validation';

type Actor = { userId: string; staffId: string };
type Meta = { idempotencyKey: string; requestId?: string };
type AdmissionScope = {
  id: string; patient_id: string; encounter_id: string; facility_id: string; department_id: string | null;
  ward_id: string | null; patient_name: string; medical_record_number: string; date_of_birth: string | null;
  ward_type: string | null; adult_minimum_years: number | null; in_icu: boolean; deceased: boolean;
};

function parse<T>(schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: { issues: unknown } } }, input: unknown, label: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(`Invalid ${label}.`, result.error.issues);
  return result.data;
}

function sha256(value: string) { return createHash('sha256').update(value).digest('hex'); }
function pgDateValue(value: unknown) {
  if (value instanceof Date) {
    const year=String(value.getFullYear()).padStart(4,'0');
    const month=String(value.getMonth()+1).padStart(2,'0');
    const day=String(value.getDate()).padStart(2,'0');
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0,10);
}
function withoutKeys<T extends Record<string, unknown>>(row: T, ...keys: string[]) {
  const value = { ...row };
  for (const key of keys) delete value[key];
  return value;
}

async function actorFor(client: PoolClient, organizationId: string, authUserId: string): Promise<Actor> {
  const result = await client.query<{ user_id: string; staff_id: string }>(`
    SELECT u.id AS user_id, s.id AS staff_id
    FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.auth_user_id = $1 AND u.status='active' AND s.employment_status='active'
      AND (s.termination_date IS NULL OR s.termination_date > current_date)
    ORDER BY s.updated_at DESC, s.id LIMIT 1
  `, [authUserId, organizationId]);
  if (!result.rows[0]) throw new ForbiddenError('Your account must be linked to staff in this organization.');
  return { userId: result.rows[0].user_id, staffId: result.rows[0].staff_id };
}

async function startIdempotentAction(client: PoolClient, organizationId: string, facilityId: string, actor: Actor, operation: string, meta: Meta, input: unknown) {
  const key = parse(dietaryIdempotencyInput, meta.idempotencyKey, 'Idempotency-Key');
  const hash = sha256(canonicalRequestJson(input));
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.dietary_action_requests (organization_id, facility_id, actor_user_id, actor_staff_id, operation, idempotency_key, request_hash)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (organization_id,actor_user_id,operation,idempotency_key) DO NOTHING RETURNING id
  `, [organizationId, facilityId, actor.userId, actor.staffId, operation, key, hash]);
  if (inserted.rows[0]) return { id: inserted.rows[0].id, replay: false as const, result: null };
  const previous = await client.query<{ id: string; request_hash: string; status: string; result_json: unknown }>(`
    SELECT id, request_hash, status, result_json FROM hms.dietary_action_requests
    WHERE organization_id=$1 AND actor_user_id=$2 AND operation=$3 AND idempotency_key=$4 FOR UPDATE
  `, [organizationId, actor.userId, operation, key]);
  const row = previous.rows[0];
  if (!row) throw new ConflictError('The action request is being processed; retry with the same Idempotency-Key.');
  if (row.request_hash !== hash) throw new ConflictError('Idempotency-Key was already used for a different request.');
  if (row.status !== 'completed') throw new ConflictError('The action request is still pending; retry with the same Idempotency-Key.');
  return { id: row.id, replay: true as const, result: row.result_json };
}

async function finishIdempotentAction(client: PoolClient, requestId: string, result: unknown) {
  await client.query(`UPDATE hms.dietary_action_requests SET status='completed', result_json=$2::jsonb, completed_at=now() WHERE id=$1 AND status='pending'`, [requestId, JSON.stringify(result)]);
}

async function audit(client: PoolClient, organizationId: string, authUserId: string, action: string, entityType: string, entityId: string, context: { patientId?: string; encounterId?: string; oldValues?: unknown; newValues?: unknown; reason?: string; requestId?: string }) {
  await writeAuditEvent(client, { organizationId, authUserId, action, entityType, entityId, ...context });
}

async function lockAdmission(client: PoolClient, organizationId: string, admissionId: string): Promise<AdmissionScope> {
  const result = await client.query<AdmissionScope>(`
    SELECT a.id, a.patient_id, a.encounter_id, e.facility_id, e.department_id,
      current_bed.ward_id, current_bed.ward_type,
      concat_ws(' ', p.first_name, p.middle_name, p.last_name) AS patient_name,
      p.medical_record_number, p.date_of_birth, p.deceased,
      cfg.adult_minimum_years,
      EXISTS (SELECT 1 FROM hms.icu_stays icu WHERE icu.admission_id=a.id AND icu.status='active' AND icu.discharge_datetime IS NULL) AS in_icu
    FROM hms.admissions a
    JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=$1
    JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
    LEFT JOIN hms.dietary_configurations cfg ON cfg.organization_id=$1 AND cfg.facility_id=e.facility_id
    LEFT JOIN LATERAL (
      SELECT w.id AS ward_id, w.ward_type FROM hms.bed_assignments ba
      JOIN hms.beds b ON b.id=ba.bed_id
      JOIN hms.wards w ON w.id=b.ward_id
      WHERE ba.admission_id=a.id AND ba.patient_id=a.patient_id AND ba.status='active' AND ba.ends_at IS NULL
      ORDER BY ba.starts_at DESC, ba.id DESC LIMIT 1
    ) current_bed ON true
    WHERE a.id=$2 AND a.status='admitted' AND a.discharged_at IS NULL
    FOR UPDATE OF a
  `, [organizationId, admissionId]);
  if (!result.rows[0]) throw new NotFoundError('The active admission was not found in this organization.');
  return result.rows[0];
}

async function assertEligibleAdmission(client: PoolClient, organizationId: string, admission: AdmissionScope, facilityId: string) {
  if (admission.facility_id !== facilityId) throw new NotFoundError('The active admission was not found in this facility.');
  if (admission.deceased) throw new ConflictError('Dietary service is not available for a deceased patient.');
  if (admission.in_icu) throw new ConflictError('Automatic Dietary fulfillment is not enabled for an active ICU stay.');
  if (String(admission.ward_type ?? '').trim().toLowerCase() === 'icu') throw new ConflictError('Automatic Dietary fulfillment is not enabled for an ICU ward.');
  const age = admission.adult_minimum_years ? await client.query<{ eligible: boolean }>(
    `SELECT $1::date IS NOT NULL AND date_part('year', age(CURRENT_DATE, $1::date)) >= $2::int AS eligible`,
    [admission.date_of_birth, admission.adult_minimum_years],
  ) : null;
  if (!age?.rows[0]?.eligible) {
    throw new ConflictError('The admission does not meet the locally configured adult eligibility boundary.');
  }
  if (!admission.ward_id) throw new ConflictError('A current ward assignment is required for Dietary eligibility.');
  const ward = await client.query(`
    SELECT 1 FROM hms.dietary_eligible_wards ew
    WHERE ew.organization_id=$1 AND ew.facility_id=$2 AND ew.ward_id=$3 AND ew.active
  `, [organizationId, facilityId, admission.ward_id]);
  if (!ward.rowCount) throw new ConflictError('The current ward is not enabled for Dietary V1.');
}

async function getCurrentOrder(client: PoolClient, organizationId: string, admissionId: string, lock = false) {
  const result = await client.query<Record<string, unknown>>(`
    SELECT s.*, v.id AS order_version_id, v.version_number AS order_version,
      v.diet_catalog_id, c.code AS diet_code, c.label AS diet_label, c.description AS diet_description,
      v.effective_from, v.effective_to, v.texture_code, v.restrictions_and_instructions,
      v.clinical_instructions, v.authorized_orderer_user_id, v.authorized_orderer_staff_id,
      v.action AS order_action, v.created_at AS order_created_at, v.change_reason
    FROM hms.dietary_order_series s
    JOIN LATERAL (
      SELECT ov.* FROM hms.dietary_order_versions ov
      WHERE ov.series_id=s.id AND ov.effective_from <= now()
        AND (ov.effective_to IS NULL OR ov.effective_to > now())
      ORDER BY ov.effective_from DESC, ov.version_number DESC LIMIT 1
    ) v ON true
    JOIN hms.dietary_catalog_items c ON c.id=v.diet_catalog_id AND c.organization_id=s.organization_id
    WHERE s.organization_id=$1 AND s.admission_id=$2 AND s.lifecycle='active'
  ` + (lock ? ' FOR UPDATE OF s' : ''), [organizationId, admissionId]);
  return result.rows[0] ?? null;
}

async function assertCurrentOrder(client: PoolClient, organizationId: string, admission: AdmissionScope, expectedVersion: number) {
  const current = await getCurrentOrder(client, organizationId, admission.id, true) as Record<string, unknown> | null;
  if (!current) throw new ConflictError('No active authorized diet order is effective for this admission; no diet may be inferred.');
  if (Number(current.order_version) !== expectedVersion) throw new ConflictError('The diet order changed. Refresh and revalidate the current order before service.');
  return current;
}

async function assertNoActiveHold(client: PoolClient, organizationId: string, admissionId: string, mealWindowId: string) {
  const result = await client.query(`
    SELECT 1 FROM hms.dietary_clinical_holds
    WHERE organization_id=$1 AND admission_id=$2 AND starts_at <= now() AND released_at IS NULL
      AND (scope='all_meals' OR (scope='meal_window' AND meal_window_id=$3)) LIMIT 1
  `, [organizationId, admissionId, mealWindowId]);
  if (result.rowCount) throw new ConflictError('An active clinical Dietary hold blocks meal service. Only an authorized clinical workflow can release it.');
}

async function lockedAllergyContext(client: PoolClient, organizationId: string, patientId: string) {
  const patient = await client.query(`SELECT id FROM hms.patients WHERE id=$1 AND organization_id=$2 FOR UPDATE`, [patientId, organizationId]);
  if (!patient.rowCount) throw new NotFoundError('The inpatient chart was not found in this organization.');
  const result = await client.query<Record<string, unknown>>(`
    SELECT substance_name,allergy_type,clinical_status,verification_status,reaction_summary
    FROM hms.allergies WHERE patient_id=$1 ORDER BY lower(substance_name),id FOR SHARE
  `, [patientId]);
  const items = result.rows.map((row) => ({
    substance: row.substance_name, type: row.allergy_type, status: row.clinical_status,
    verification: row.verification_status, reaction: row.reaction_summary,
  }));
  return { items, fingerprint: sha256(canonicalRequestJson(items)) };
}

async function currentReview(client: PoolClient, organizationId: string, admissionId: string, serviceDate: string, mealWindowId: string, currentOrderVersionId: string, fingerprint: string, allergyItems: unknown) {
  const result = await client.query<Record<string, unknown>>(`
    SELECT * FROM hms.dietary_service_reviews
    WHERE organization_id=$1 AND admission_id=$2 AND service_date=$3::date AND meal_window_id=$4 AND order_version_id=$5
    ORDER BY version DESC LIMIT 1
  `, [organizationId, admissionId, serviceDate, mealWindowId, currentOrderVersionId]);
  const review = result.rows[0] ?? null;
  const sameSnapshot = Boolean(review) && canonicalRequestJson(review?.allergy_context_snapshot) === canonicalRequestJson(allergyItems);
  return { review, clarified: isDietaryReviewCurrent(review, fingerprint, currentOrderVersionId) && sameSnapshot };
}

async function assertMealWindow(client: PoolClient, organizationId: string, facilityId: string, mealWindowId: string) {
  const result = await client.query<Record<string, unknown>>(`
    SELECT * FROM hms.dietary_meal_windows WHERE id=$1 AND organization_id=$2 AND facility_id=$3 AND active
  `, [mealWindowId, organizationId, facilityId]);
  if (!result.rows[0]) throw new NotFoundError('The active meal window was not found in this facility.');
  return result.rows[0];
}

async function assertConfiguredTexture(client:PoolClient,organizationId:string,facilityId:string,textureCode:string|null|undefined){
  if(!textureCode)return;
  const result=await client.query(`SELECT 1 FROM hms.dietary_configurations WHERE organization_id=$1 AND facility_id=$2 AND texture_vocabulary ? $3`,[organizationId,facilityId,textureCode]);
  if(!result.rowCount)throw new ValidationError('The selected texture value is not in the locally configured vocabulary.');
}

function actionMeta(meta: Meta) {
  const value = parse(dietaryIdempotencyInput, meta.idempotencyKey, 'Idempotency-Key');
  return meta.requestId ?? value;
}

export async function listDietaryQueue(organizationId: string, params: { facilityId: string; mealWindowId: string; serviceDate: string; page?: number; limit?: number; search?: string; departmentId?: string; state?: string; holdsOnly?: boolean; clarificationOnly?: boolean }) {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(params.limit ?? 25)));
  const offset = (page - 1) * limit;
  const window = await query(`SELECT 1 FROM hms.dietary_meal_windows WHERE id=$1 AND organization_id=$2 AND facility_id=$3 AND active`, [params.mealWindowId, organizationId, params.facilityId]);
  if (!window.rowCount) throw new NotFoundError('The active meal window was not found in this facility.');
  const result = await query<Record<string, unknown>>(`
    WITH eligible AS (
      SELECT a.id AS admission_id, a.patient_id, a.encounter_id, e.facility_id, e.department_id,
        p.medical_record_number, p.first_name, p.middle_name, p.last_name, p.date_of_birth,
        w.id AS ward_id, w.name AS ward_name, w.ward_type, d.name AS department_name,
        s.id AS series_id, s.version AS series_version, s.lifecycle,
        ov.id AS order_version_id, ov.version_number AS order_version, ov.effective_from, ov.effective_to,
        ov.diet_catalog_id, ov.texture_code, ov.restrictions_and_instructions, ov.clinical_instructions,
        c.code AS diet_code, c.label AS diet_label,
        coalesce(allergy.data, '[]'::jsonb) AS allergy_context,
        EXISTS (SELECT 1 FROM hms.dietary_clinical_holds h WHERE h.organization_id=$1 AND h.admission_id=a.id
          AND h.starts_at<=now() AND h.released_at IS NULL AND (h.scope='all_meals' OR h.meal_window_id=$3)) AS active_hold,
        svc.id AS service_id, svc.service_state, svc.version AS service_version, svc.destination, svc.receiver_name,
        svc.acknowledgment_note, mw.acknowledgment_required,
        review.result AS review_result, review.allergy_context_snapshot AS review_context_snapshot,
        EXISTS (SELECT 1 FROM hms.icu_stays icu WHERE icu.admission_id=a.id AND icu.status='active' AND icu.discharge_datetime IS NULL) AS in_icu
      FROM hms.admissions a
      JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=$1
      JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
      JOIN hms.dietary_configurations cfg ON cfg.organization_id=$1 AND cfg.facility_id=e.facility_id
      JOIN LATERAL (
        SELECT w0.id,w0.name,w0.department_id,w0.ward_type FROM hms.bed_assignments ba
        JOIN hms.beds b ON b.id=ba.bed_id JOIN hms.wards w0 ON w0.id=b.ward_id
        WHERE ba.admission_id=a.id AND ba.patient_id=a.patient_id AND ba.status='active' AND ba.ends_at IS NULL
        ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1
      ) w ON true
      JOIN hms.dietary_eligible_wards ew ON ew.organization_id=$1 AND ew.facility_id=e.facility_id AND ew.ward_id=w.id AND ew.active
      LEFT JOIN hms.departments d ON d.id=coalesce(w.department_id,e.department_id) AND d.facility_id=e.facility_id
      JOIN hms.dietary_order_series s ON s.organization_id=$1 AND s.admission_id=a.id AND s.lifecycle='active'
      JOIN LATERAL (
        SELECT ov0.* FROM hms.dietary_order_versions ov0 WHERE ov0.series_id=s.id
          AND ov0.effective_from<=now() AND (ov0.effective_to IS NULL OR ov0.effective_to>now())
        ORDER BY ov0.effective_from DESC,ov0.version_number DESC LIMIT 1
      ) ov ON true
      JOIN hms.dietary_catalog_items c ON c.id=ov.diet_catalog_id AND c.organization_id=$1
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('substance',a0.substance_name,'type',a0.allergy_type,'status',a0.clinical_status,
          'verification',a0.verification_status,'reaction',a0.reaction_summary) ORDER BY lower(a0.substance_name),a0.id) AS data
        FROM hms.allergies a0 WHERE a0.patient_id=p.id
      ) allergy ON true
      LEFT JOIN hms.dietary_meal_services svc ON svc.organization_id=$1 AND svc.admission_id=a.id AND svc.service_date=$4::date AND svc.meal_window_id=$3
      LEFT JOIN hms.dietary_meal_windows mw ON mw.id=$3 AND mw.organization_id=$1 AND mw.facility_id=e.facility_id
      LEFT JOIN LATERAL (
        SELECT r.result,r.allergy_context_snapshot FROM hms.dietary_service_reviews r
        WHERE r.organization_id=$1 AND r.admission_id=a.id AND r.service_date=$4::date AND r.meal_window_id=$3 AND r.order_version_id=ov.id
        ORDER BY r.version DESC LIMIT 1
      ) review ON true
      WHERE a.status='admitted' AND a.discharged_at IS NULL AND p.deceased=false AND e.facility_id=$2
        AND cfg.adult_minimum_years IS NOT NULL
        AND p.date_of_birth <= (CURRENT_DATE - make_interval(years => cfg.adult_minimum_years))::date
        AND lower(coalesce(w.ward_type,'')) <> 'icu'
        AND NOT EXISTS (SELECT 1 FROM hms.icu_stays icu WHERE icu.admission_id=a.id AND icu.status='active' AND icu.discharge_datetime IS NULL)
        AND s.id IS NOT NULL
        AND ($5::text IS NULL OR concat_ws(' ',p.first_name,p.middle_name,p.last_name,p.medical_record_number) ILIKE '%'||$5||'%')
        AND ($6::uuid IS NULL OR coalesce(w.department_id,e.department_id)=$6)
    ), current_rows AS (
      SELECT *, coalesce(review_result='clarified' AND review_context_snapshot=allergy_context,false) AS review_current,
        CASE WHEN active_hold OR review_result='hold' THEN 'held'
          WHEN review_result IS DISTINCT FROM 'clarified' OR review_context_snapshot IS DISTINCT FROM allergy_context THEN 'clarification'
          ELSE coalesce(service_state,'due') END AS queue_state
      FROM eligible
    )
    SELECT *, count(*) OVER()::int AS total
    FROM current_rows
    WHERE ($7::text IS NULL OR queue_state=$7)
      AND (NOT $8::boolean OR active_hold)
      AND (NOT $9::boolean OR NOT review_current)
    ORDER BY ward_name, last_name NULLS LAST, first_name, admission_id
    LIMIT $10 OFFSET $11
  `, [organizationId, params.facilityId, params.mealWindowId, params.serviceDate, params.search || null, params.departmentId || null,
    params.state || null, Boolean(params.holdsOnly), Boolean(params.clarificationOnly), limit, offset]);
  const items = result.rows.map((row) => withoutKeys(row,'total','review_context_snapshot'));
  return { items, total: Number(result.rows[0]?.total ?? 0), page, limit, totalPages: Math.ceil(Number(result.rows[0]?.total ?? 0) / limit) };
}

export async function listDietaryOptions(organizationId: string, facilityId: string, departmentId?: string) {
  const result = await query<Record<string, unknown>>(`
    SELECT c.id,c.facility_id,c.code,c.label,c.description,c.active,c.version
    FROM hms.dietary_catalog_items c WHERE c.organization_id=$1 AND (c.facility_id IS NULL OR c.facility_id=$2)
    ORDER BY c.active DESC,c.label,c.version DESC
  `, [organizationId, facilityId]);
  const windows = await query<Record<string, unknown>>(`
    SELECT id,code,label,starts_at_local,ends_at_local,acknowledgment_required,active,version
    FROM hms.dietary_meal_windows WHERE organization_id=$1 AND facility_id=$2 ORDER BY active DESC,starts_at_local
  `, [organizationId, facilityId]);
  const wards = await query<Record<string, unknown>>(`
    SELECT w.id,w.code,w.name,ew.active,ew.version FROM hms.wards w JOIN hms.dietary_eligible_wards ew
      ON ew.ward_id=w.id AND ew.facility_id=w.facility_id
    WHERE ew.organization_id=$1 AND ew.facility_id=$2 AND lower(coalesce(w.ward_type,'')) <> 'icu'
      AND ($3::uuid IS NULL OR w.department_id=$3) ORDER BY w.name
  `, [organizationId, facilityId, departmentId ?? null]);
  const availableWards = await query<Record<string, unknown>>(`
    SELECT w.id,w.code,w.name,w.department_id FROM hms.wards w
    WHERE w.facility_id=$1 AND w.active AND lower(coalesce(w.ward_type,'')) <> 'icu'
      AND ($2::uuid IS NULL OR w.department_id=$2)
    ORDER BY w.name
  `, [facilityId, departmentId ?? null]);
  const config = await query<Record<string, unknown>>(`
    SELECT adult_minimum_years,texture_vocabulary,delivery_acknowledgment_default,version
    FROM hms.dietary_configurations WHERE organization_id=$1 AND facility_id=$2
  `, [organizationId, facilityId]);
  return { catalog: result.rows, mealWindows: windows.rows, eligibleWards: wards.rows, availableWards: availableWards.rows, configuration: config.rows[0] ?? null };
}

export async function listDietaryAccessScopes(organizationId:string,authUserId:string){
  const result=await query<Record<string,unknown>>(`
    SELECT DISTINCT f.id AS facility_id,f.code AS facility_code,f.name AS facility_name,
      ur.department_id,d.name AS department_name
    FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$1
      AND s.employment_status='active' AND (s.termination_date IS NULL OR s.termination_date>current_date)
    JOIN hms.user_roles ur ON ur.user_id=u.id AND ur.active
    JOIN hms.roles r ON r.id=ur.role_id AND r.active
    JOIN hms.role_permissions rp ON rp.role_id=r.id
    JOIN hms.permissions perm ON perm.id=rp.permission_id AND perm.module='Dietary'
    JOIN hms.facilities f ON f.organization_id=$1 AND f.active
    LEFT JOIN hms.departments d ON d.id=ur.department_id AND d.facility_id=f.id AND d.active
    WHERE u.auth_user_id=$2 AND u.status='active'
      AND (r.organization_id=$1 OR r.organization_id IS NULL)
      AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now())
      AND (ur.facility_id IS NULL OR ur.facility_id=f.id)
      AND (ur.department_id IS NULL OR d.id IS NOT NULL)
    ORDER BY f.name,d.name NULLS FIRST
  `,[organizationId,authUserId]);
  return {items:result.rows};
}

export async function getDietaryAdmissionScope(organizationId:string,admissionId:string){
  const result=await query<{facility_id:string;department_id:string|null}>(`
    SELECT e.facility_id,coalesce(current_bed.department_id,e.department_id) AS department_id
    FROM hms.admissions a JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=$1
    JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
    LEFT JOIN LATERAL (SELECT w.department_id FROM hms.bed_assignments ba JOIN hms.beds b ON b.id=ba.bed_id JOIN hms.wards w ON w.id=b.ward_id WHERE ba.admission_id=a.id AND ba.patient_id=a.patient_id AND w.facility_id=e.facility_id AND ba.status='active' AND ba.ends_at IS NULL ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1) current_bed ON true
    WHERE a.id=$2 AND a.status='admitted' AND a.discharged_at IS NULL
  `,[organizationId,admissionId]);
  if(!result.rows[0])throw new NotFoundError('The active admission was not found in this organization.');return result.rows[0];
}

export async function getDietaryResourceScope(organizationId:string,kind:'order'|'service'|'hold'|'catalog'|'meal-window'|'eligible-ward',id:string){
  if(kind==='catalog'||kind==='meal-window'||kind==='eligible-ward'){
    const table={catalog:'dietary_catalog_items','meal-window':'dietary_meal_windows','eligible-ward':'dietary_eligible_wards'}[kind];
    const result=await query<{facility_id:string|null}>(`SELECT facility_id FROM hms.${table} WHERE id=$1 AND organization_id=$2`,[id,organizationId]);
    if(!result.rows[0])throw new NotFoundError('The Dietary record was not found.');return {facilityId:result.rows[0].facility_id,departmentId:null};
  }
  const table={order:'dietary_order_series',service:'dietary_meal_services',hold:'dietary_clinical_holds'}[kind];
  const result=await query<{facility_id:string;department_id:string|null}>(`
    SELECT r.facility_id,coalesce(current_bed.department_id,e.department_id) AS department_id
    FROM hms.${table} r JOIN hms.admissions a ON a.id=r.admission_id
    JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=$2
    JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
    LEFT JOIN LATERAL (
      SELECT w.department_id FROM hms.bed_assignments ba JOIN hms.beds b ON b.id=ba.bed_id JOIN hms.wards w ON w.id=b.ward_id
      WHERE ba.admission_id=a.id AND ba.patient_id=a.patient_id AND w.facility_id=e.facility_id AND ba.status='active' AND ba.ends_at IS NULL ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1
    ) current_bed ON true
    WHERE r.id=$1 AND r.organization_id=$2
  `,[id,organizationId]);
  if(!result.rows[0])throw new NotFoundError('The Dietary record was not found.');return {facilityId:result.rows[0].facility_id,departmentId:result.rows[0].department_id};
}

export async function listDietaryAdmissionCandidates(organizationId:string,facilityId:string,params:{page?:number;limit?:number;search?:string;departmentId?:string}){
  const page=Math.max(1,Math.floor(params.page??1)),limit=Math.min(100,Math.max(1,Math.floor(params.limit??25))),offset=(page-1)*limit;
  const result=await query<Record<string,unknown>>(`
    SELECT a.id AS admission_id,a.patient_id,a.encounter_id,e.facility_id,coalesce(w.department_id,e.department_id) AS department_id,
      w.id AS ward_id,w.name AS ward_name,d.name AS department_name,p.medical_record_number,p.first_name,p.middle_name,p.last_name,
      s.id AS series_id,s.version AS series_version,ov.id AS order_version_id,ov.version_number AS order_version,
      c.id AS diet_catalog_id,c.code AS diet_code,c.label AS diet_label,ov.texture_code,ov.restrictions_and_instructions,ov.clinical_instructions,
      coalesce(allergy.data,'[]'::jsonb) AS allergy_context,count(*) OVER()::int AS total
    FROM hms.admissions a JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=$1
    JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
    JOIN hms.dietary_configurations cfg ON cfg.organization_id=$1 AND cfg.facility_id=e.facility_id
    JOIN LATERAL (SELECT w0.id,w0.name,w0.department_id,w0.ward_type FROM hms.bed_assignments ba JOIN hms.beds b ON b.id=ba.bed_id JOIN hms.wards w0 ON w0.id=b.ward_id WHERE ba.admission_id=a.id AND ba.patient_id=a.patient_id AND ba.status='active' AND ba.ends_at IS NULL ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1) w ON true
    JOIN hms.dietary_eligible_wards ew ON ew.organization_id=$1 AND ew.facility_id=e.facility_id AND ew.ward_id=w.id AND ew.active
    LEFT JOIN hms.departments d ON d.id=coalesce(w.department_id,e.department_id) AND d.facility_id=e.facility_id
    LEFT JOIN hms.dietary_order_series s ON s.organization_id=$1 AND s.admission_id=a.id AND s.lifecycle='active'
    LEFT JOIN LATERAL (SELECT v.* FROM hms.dietary_order_versions v WHERE v.series_id=s.id AND v.effective_from<=now() AND (v.effective_to IS NULL OR v.effective_to>now()) ORDER BY v.effective_from DESC,v.version_number DESC LIMIT 1) ov ON true
    LEFT JOIN hms.dietary_catalog_items c ON c.id=ov.diet_catalog_id AND c.organization_id=$1
    LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('substance',a0.substance_name,'type',a0.allergy_type,'status',a0.clinical_status,
      'verification',a0.verification_status,'reaction',a0.reaction_summary) ORDER BY lower(a0.substance_name),a0.id) AS data
      FROM hms.allergies a0 WHERE a0.patient_id=p.id) allergy ON true
    WHERE a.status='admitted' AND a.discharged_at IS NULL AND p.deceased=false AND e.facility_id=$2
      AND cfg.adult_minimum_years IS NOT NULL AND p.date_of_birth <= (CURRENT_DATE - make_interval(years => cfg.adult_minimum_years))::date
      AND lower(coalesce(w.ward_type,'')) <> 'icu'
      AND NOT EXISTS (SELECT 1 FROM hms.icu_stays icu WHERE icu.admission_id=a.id AND icu.status='active' AND icu.discharge_datetime IS NULL)
      AND ($3::text IS NULL OR concat_ws(' ',p.first_name,p.middle_name,p.last_name,p.medical_record_number) ILIKE '%'||$3||'%')
      AND ($4::uuid IS NULL OR coalesce(w.department_id,e.department_id)=$4)
    ORDER BY w.name,p.last_name NULLS LAST,p.first_name,a.id LIMIT $5 OFFSET $6
  `,[organizationId,facilityId,params.search||null,params.departmentId||null,limit,offset]);
  const items=result.rows.map((row)=>withoutKeys(row,'total'));return {items,total:Number(result.rows[0]?.total??0),page,limit};
}

export async function listDietaryOrders(organizationId: string, facilityId: string, page = 1, limitInput = 25, departmentId?: string) {
  const limit = Math.min(100, Math.max(1, Math.floor(limitInput)));
  const offset = (Math.max(1, Math.floor(page)) - 1) * limit;
  const result = await query<Record<string, unknown>>(`
    SELECT s.id AS series_id,s.version AS series_version,s.lifecycle,s.discontinued_at,
      a.id AS admission_id,a.patient_id,a.encounter_id,p.medical_record_number,p.first_name,p.middle_name,p.last_name,
      ov.id AS order_version_id,ov.version_number AS order_version,ov.action,ov.effective_from,ov.effective_to,
      ov.texture_code,ov.restrictions_and_instructions,ov.clinical_instructions,ov.change_reason,c.code AS diet_code,c.label AS diet_label,
      count(*) OVER()::int AS total
    FROM hms.dietary_order_series s JOIN hms.admissions a ON a.id=s.admission_id
    JOIN hms.patients p ON p.id=s.patient_id AND p.organization_id=$1
    JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
    LEFT JOIN LATERAL (SELECT w.department_id FROM hms.bed_assignments ba JOIN hms.beds b ON b.id=ba.bed_id JOIN hms.wards w ON w.id=b.ward_id WHERE ba.admission_id=a.id AND ba.patient_id=a.patient_id AND w.facility_id=e.facility_id AND ba.status='active' AND ba.ends_at IS NULL ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1) current_bed ON true
    JOIN LATERAL (SELECT v.* FROM hms.dietary_order_versions v WHERE v.series_id=s.id ORDER BY version_number DESC LIMIT 1) ov ON true
    JOIN hms.dietary_catalog_items c ON c.id=ov.diet_catalog_id AND c.organization_id=$1
    WHERE s.organization_id=$1 AND s.facility_id=$2 AND ($3::uuid IS NULL OR coalesce(current_bed.department_id,e.department_id)=$3)
    ORDER BY s.updated_at DESC,s.id LIMIT $4 OFFSET $5
  `, [organizationId, facilityId, departmentId ?? null, limit, offset]);
  return { items: result.rows.map((row)=>withoutKeys(row,'total')), total: Number(result.rows[0]?.total ?? 0), page, limit };
}

export async function getDietaryOrderHistory(organizationId: string, seriesId: string) {
  const result = await query<Record<string, unknown>>(`
    SELECT s.id AS series_id,s.version AS series_version,s.lifecycle,
      v.id,v.version_number,v.action,v.diet_catalog_id,c.code AS diet_code,c.label AS diet_label,
      v.effective_from,v.effective_to,v.texture_code,v.restrictions_and_instructions,v.clinical_instructions,
      v.authorized_orderer_user_id,v.authorized_orderer_staff_id,v.source_actor_user_id,v.source_actor_staff_id,v.change_reason,v.created_at
    FROM hms.dietary_order_series s JOIN hms.dietary_order_versions v ON v.series_id=s.id
    JOIN hms.dietary_catalog_items c ON c.id=v.diet_catalog_id AND c.organization_id=s.organization_id
    WHERE s.id=$1 AND s.organization_id=$2 ORDER BY v.version_number DESC
  `, [seriesId, organizationId]);
  if (!result.rows.length) throw new NotFoundError('Diet order history was not found.');
  return { items: result.rows };
}

export async function createDietaryOrder(organizationId: string, authUserId: string, input: unknown, meta: Meta) {
  const data = parse(dietaryOrderInput, input, 'diet order');
  return transaction(async (client) => {
    const actor = await actorFor(client, organizationId, authUserId);
    const idem = await startIdempotentAction(client, organizationId, data.facilityId, actor, 'order.create', meta, data);
    if (idem.replay) return idem.result;
    const admission = await lockAdmission(client, organizationId, data.admissionId);
    await assertEligibleAdmission(client, organizationId, admission, data.facilityId);
    if (admission.patient_id !== data.patientId || admission.encounter_id !== data.encounterId) throw new ValidationError('Patient, encounter, and admission must be the same active inpatient episode.');
    const existing = await client.query(`SELECT 1 FROM hms.dietary_order_series WHERE organization_id=$1 AND admission_id=$2 AND lifecycle='active'`, [organizationId, data.admissionId]);
    if (existing.rowCount) throw new ConflictError('An active diet order already exists. Change or discontinue its current series.');
    const catalog = await client.query(`SELECT id FROM hms.dietary_catalog_items WHERE id=$1 AND organization_id=$2 AND active AND (facility_id IS NULL OR facility_id=$3)`, [data.dietCatalogId, organizationId, data.facilityId]);
    if (!catalog.rowCount) throw new ValidationError('The selected diet catalog item is inactive or out of scope.');
    await assertConfiguredTexture(client,organizationId,data.facilityId,data.textureCode??null);
    const created = await client.query<{ id: string }>(`
      INSERT INTO hms.dietary_order_series (organization_id,facility_id,patient_id,encounter_id,admission_id,current_order_version_id,version,lifecycle,created_by_user_id,created_by_staff_id,updated_by_user_id,updated_by_staff_id)
      VALUES ($1,$2,$3,$4,$5,NULL,1,'active',$6,$7,$6,$7) RETURNING id
    `, [organizationId, data.facilityId, data.patientId, data.encounterId, data.admissionId, actor.userId, actor.staffId]);
    const seriesId = created.rows[0].id;
    const version = await client.query<{ id: string }>(`
      INSERT INTO hms.dietary_order_versions (series_id,organization_id,facility_id,patient_id,encounter_id,admission_id,diet_catalog_id,version_number,action,effective_from,effective_to,texture_code,restrictions_and_instructions,clinical_instructions,authorized_orderer_user_id,authorized_orderer_staff_id,source_actor_user_id,source_actor_staff_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,1,'created',$8,$9,$10,$11,$12,$13,$14,$13,$14) RETURNING id
    `, [seriesId, organizationId, data.facilityId, data.patientId, data.encounterId, data.admissionId, data.dietCatalogId,
      data.effectiveFrom, data.effectiveTo ?? null, data.textureCode ?? null, data.restrictionsAndInstructions ?? null,
      data.clinicalInstructions ?? null, actor.userId, actor.staffId]);
    await client.query(`UPDATE hms.dietary_order_series SET current_order_version_id=$2,updated_by_user_id=$3,updated_by_staff_id=$4,updated_at=now() WHERE id=$1`, [seriesId, version.rows[0].id, actor.userId, actor.staffId]);
    await audit(client, organizationId, authUserId, 'DIETARY_ORDER_CREATED', 'dietary_order_series', seriesId, { patientId: data.patientId, encounterId: data.encounterId, newValues: { version: 1, catalogId: data.dietCatalogId }, requestId: actionMeta(meta) });
    const value = { seriesId, orderVersionId: version.rows[0].id, version: 1 };
    await finishIdempotentAction(client, idem.id, value);
    return value;
  });
}

async function appendOrderVersion(client: PoolClient, organizationId: string, authUserId: string, actor: Actor, series: Record<string, unknown>, data: Record<string, unknown>, action: 'changed' | 'corrected' | 'discontinued', meta: Meta) {
  const expectedVersion = Number(data.expectedVersion);
  if (Number(series.version) !== expectedVersion) throw new ConflictError('The diet order changed. Refresh and apply the change to the current version.');
  if (series.lifecycle !== 'active') throw new ConflictError('A discontinued diet-order series cannot be changed.');
  const previous = await client.query<Record<string, unknown>>(`SELECT * FROM hms.dietary_order_versions WHERE id=$1 AND series_id=$2`, [series.current_order_version_id, series.id]);
  if (!previous.rows[0]) throw new ConflictError('The current diet-order version is unavailable.');
  const old = previous.rows[0];
  const catalogId = action === 'discontinued' ? old.diet_catalog_id : data.dietCatalogId;
  if (action !== 'discontinued') {
    const catalog = await client.query(`SELECT 1 FROM hms.dietary_catalog_items WHERE id=$1 AND organization_id=$2 AND active AND (facility_id IS NULL OR facility_id=$3)`, [catalogId, organizationId, series.facility_id]);
    if (!catalog.rowCount) throw new ValidationError('The selected diet catalog item is inactive or out of scope.');
    await assertConfiguredTexture(client,organizationId,String(series.facility_id),data.textureCode as string|null|undefined);
  }
  const versionNumber = expectedVersion + 1;
  const effectiveFrom = action === 'discontinued' ? new Date().toISOString() : data.effectiveFrom;
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.dietary_order_versions (series_id,organization_id,facility_id,patient_id,encounter_id,admission_id,diet_catalog_id,version_number,action,effective_from,effective_to,texture_code,restrictions_and_instructions,clinical_instructions,authorized_orderer_user_id,authorized_orderer_staff_id,source_actor_user_id,source_actor_staff_id,change_reason,previous_version_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$15,$16,$17,$18) RETURNING id
  `, [series.id, organizationId, series.facility_id, series.patient_id, series.encounter_id, series.admission_id,
    catalogId, versionNumber, action, effectiveFrom, action === 'discontinued' ? effectiveFrom : (data.effectiveTo ?? null),
    action === 'discontinued' ? old.texture_code : (data.textureCode ?? null),
    action === 'discontinued' ? old.restrictions_and_instructions : (data.restrictionsAndInstructions ?? null),
    action === 'discontinued' ? old.clinical_instructions : (data.clinicalInstructions ?? null),
    actor.userId, actor.staffId, action === 'discontinued' ? data.reason : data.reason, old.id]);
  if (action === 'discontinued') {
    await client.query(`UPDATE hms.dietary_order_series SET current_order_version_id=$2,version=$3,lifecycle='discontinued',discontinued_at=$4,updated_by_user_id=$5,updated_by_staff_id=$6,updated_at=now() WHERE id=$1 AND version=$7`,
      [series.id, inserted.rows[0].id, versionNumber, effectiveFrom, actor.userId, actor.staffId, expectedVersion]);
  } else {
    await client.query(`UPDATE hms.dietary_order_series SET current_order_version_id=$2,version=$3,updated_by_user_id=$4,updated_by_staff_id=$5,updated_at=now() WHERE id=$1 AND version=$6`,
      [series.id, inserted.rows[0].id, versionNumber, actor.userId, actor.staffId, expectedVersion]);
  }
  await audit(client, organizationId, authUserId, `DIETARY_ORDER_${action.toUpperCase()}`, 'dietary_order_series', String(series.id), {
    patientId: String(series.patient_id), encounterId: String(series.encounter_id), oldValues: { version: expectedVersion, orderVersionId: old.id },
    newValues: { version: versionNumber, orderVersionId: inserted.rows[0].id, catalogId }, reason: String(data.reason), requestId: actionMeta(meta),
  });
  return { seriesId: series.id, orderVersionId: inserted.rows[0].id, version: versionNumber };
}

async function changeDietaryOrder(organizationId: string, authUserId: string, seriesId: string, input: unknown, meta: Meta, action: 'changed' | 'corrected') {
  const data = parse(dietaryOrderChangeInput, input, 'diet order change');
  return transaction(async (client) => {
    const actor = await actorFor(client, organizationId, authUserId);
    const lookup = await client.query<{ facility_id: string; admission_id: string }>(`SELECT facility_id,admission_id FROM hms.dietary_order_series WHERE id=$1 AND organization_id=$2`, [seriesId, organizationId]);
    if (!lookup.rows[0]) throw new NotFoundError('Diet order was not found.');
    const idem = await startIdempotentAction(client, organizationId, lookup.rows[0].facility_id, actor, `order.${action}`, meta, { seriesId, ...data });
    if (idem.replay) return idem.result;
    const admission = await lockAdmission(client, organizationId, lookup.rows[0].admission_id);
    await assertEligibleAdmission(client, organizationId, admission, lookup.rows[0].facility_id);
    const seriesResult = await client.query<Record<string, unknown>>(`SELECT * FROM hms.dietary_order_series WHERE id=$1 AND organization_id=$2 FOR UPDATE`, [seriesId, organizationId]);
    const series = seriesResult.rows[0];
    if (!series) throw new NotFoundError('Diet order was not found.');
    const value = await appendOrderVersion(client, organizationId, authUserId, actor, series, data, action, meta);
    await finishIdempotentAction(client, idem.id, value);
    return value;
  });
}

export async function changeDietaryOrderVersion(organizationId: string, authUserId: string, seriesId: string, input: unknown, meta: Meta) {
  return changeDietaryOrder(organizationId, authUserId, seriesId, input, meta, 'changed');
}
export async function correctDietaryOrder(organizationId: string, authUserId: string, seriesId: string, input: unknown, meta: Meta) {
  return changeDietaryOrder(organizationId, authUserId, seriesId, input, meta, 'corrected');
}

export async function discontinueDietaryOrder(organizationId: string, authUserId: string, seriesId: string, input: unknown, meta: Meta) {
  const data = parse(dietaryDiscontinueInput, input, 'diet order discontinuation');
  return transaction(async (client) => {
    const actor = await actorFor(client, organizationId, authUserId);
    const lookup = await client.query<{ facility_id: string; admission_id: string }>(`SELECT facility_id,admission_id FROM hms.dietary_order_series WHERE id=$1 AND organization_id=$2`, [seriesId, organizationId]);
    if (!lookup.rows[0]) throw new NotFoundError('Diet order was not found.');
    const idem = await startIdempotentAction(client, organizationId, lookup.rows[0].facility_id, actor, 'order.discontinue', meta, { seriesId, ...data });
    if (idem.replay) return idem.result;
    const admission = await lockAdmission(client, organizationId, lookup.rows[0].admission_id);
    await assertEligibleAdmission(client, organizationId, admission, lookup.rows[0].facility_id);
    const locked = await client.query<Record<string, unknown>>(`SELECT * FROM hms.dietary_order_series WHERE id=$1 AND organization_id=$2 FOR UPDATE`, [seriesId, organizationId]);
    const series = locked.rows[0];
    if (!series) throw new NotFoundError('Diet order was not found.');
    const value = await appendOrderVersion(client, organizationId, authUserId, actor, series, data, 'discontinued', meta);
    await finishIdempotentAction(client, idem.id, value);
    return value;
  });
}

export async function createDietaryClinicalHold(organizationId: string, authUserId: string, input: unknown, meta: Meta) {
  const data = parse(dietaryHoldInput, input, 'clinical Dietary hold');
  return transaction(async (client) => {
    const actor = await actorFor(client, organizationId, authUserId);
    const idem = await startIdempotentAction(client, organizationId, data.facilityId, actor, 'hold.create', meta, data);
    if (idem.replay) return idem.result;
    const admission = await lockAdmission(client, organizationId, data.admissionId);
    if (admission.patient_id !== data.patientId || admission.encounter_id !== data.encounterId || admission.facility_id !== data.facilityId) throw new ValidationError('Patient, encounter, facility, and admission must match.');
    if (data.scope === 'meal_window') await assertMealWindow(client, organizationId, data.facilityId, data.mealWindowId!);
    const created = await client.query<{ id: string }>(`
      INSERT INTO hms.dietary_clinical_holds (organization_id,facility_id,patient_id,encounter_id,admission_id,scope,meal_window_id,reason,source_reference,starts_at,planned_end_at,created_by_user_id,created_by_staff_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10::timestamptz,now()),$11,$12,$13) RETURNING id
    `, [organizationId,data.facilityId,data.patientId,data.encounterId,data.admissionId,data.scope,data.mealWindowId??null,data.reason,data.sourceReference??null,data.startsAt??null,data.plannedEndAt??null,actor.userId,actor.staffId]);
    await audit(client, organizationId, authUserId, 'DIETARY_CLINICAL_HOLD_CREATED', 'dietary_clinical_holds', created.rows[0].id, { patientId:data.patientId,encounterId:data.encounterId,newValues:{scope:data.scope,mealWindowId:data.mealWindowId??null},reason:data.reason,requestId:actionMeta(meta) });
    const value={holdId:created.rows[0].id,version:1}; await finishIdempotentAction(client,idem.id,value); return value;
  });
}

export async function releaseDietaryClinicalHold(organizationId: string, authUserId: string, holdId: string, input: unknown, meta: Meta) {
  const data = parse(dietaryHoldReleaseInput,input,'clinical hold release');
  return transaction(async(client)=>{
    const actor=await actorFor(client,organizationId,authUserId);
    const lookup=await client.query<{facility_id:string}>(`SELECT facility_id FROM hms.dietary_clinical_holds WHERE id=$1 AND organization_id=$2`,[holdId,organizationId]);
    if(!lookup.rows[0])throw new NotFoundError('Dietary hold was not found.');
    const idem=await startIdempotentAction(client,organizationId,lookup.rows[0].facility_id,actor,'hold.release',meta,{holdId,...data});if(idem.replay)return idem.result;
    const locked=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_clinical_holds WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[holdId,organizationId]);
    const hold=locked.rows[0];if(!hold)throw new NotFoundError('Dietary hold was not found.');
    await lockAdmission(client,organizationId,String(hold.admission_id));
    if(Number(hold.version)!==data.expectedVersion)throw new ConflictError('The hold changed; refresh before releasing it.');
    if(hold.released_at)throw new ConflictError('This clinical hold has already been explicitly released.');
    await client.query(`UPDATE hms.dietary_clinical_holds SET released_at=now(),released_by_user_id=$2,released_by_staff_id=$3,release_reason=$4,version=version+1 WHERE id=$1 AND version=$5`,[holdId,actor.userId,actor.staffId,data.reason,data.expectedVersion]);
    await audit(client,organizationId,authUserId,'DIETARY_CLINICAL_HOLD_RELEASED','dietary_clinical_holds',holdId,{patientId:String(hold.patient_id),encounterId:String(hold.encounter_id),oldValues:{version:data.expectedVersion},newValues:{version:data.expectedVersion+1},reason:data.reason,requestId:actionMeta(meta)});
    const value={holdId,version:data.expectedVersion+1};await finishIdempotentAction(client,idem.id,value);return value;
  });
}

export async function listDietaryHolds(organizationId: string, facilityId: string, admissionId?: string, departmentId?: string) {
  const result=await query<Record<string,unknown>>(`
    SELECT h.id,h.patient_id,h.encounter_id,h.admission_id,p.first_name,p.middle_name,p.last_name,p.medical_record_number,
      h.scope,h.meal_window_id,h.reason,h.source_reference,h.starts_at,h.planned_end_at,h.released_at,h.released_by_user_id,h.release_reason,h.version,h.created_by_user_id,h.created_by_staff_id,h.created_at
    FROM hms.dietary_clinical_holds h JOIN hms.encounters e ON e.id=h.encounter_id AND e.patient_id=h.patient_id
    JOIN hms.patients p ON p.id=h.patient_id AND p.organization_id=h.organization_id
    LEFT JOIN LATERAL (SELECT w.department_id FROM hms.bed_assignments ba JOIN hms.beds b ON b.id=ba.bed_id JOIN hms.wards w ON w.id=b.ward_id WHERE ba.admission_id=h.admission_id AND ba.patient_id=h.patient_id AND w.facility_id=e.facility_id AND ba.status='active' AND ba.ends_at IS NULL ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1) current_bed ON true
    WHERE h.organization_id=$1 AND h.facility_id=$2 AND ($3::uuid IS NULL OR h.admission_id=$3)
      AND ($4::uuid IS NULL OR coalesce(current_bed.department_id,e.department_id)=$4)
    ORDER BY h.released_at NULLS FIRST,h.starts_at DESC,h.id
  `,[organizationId,facilityId,admissionId??null,departmentId??null]);return {items:result.rows};
}

export async function clarifyDietaryService(organizationId: string, authUserId: string, input: unknown, meta: Meta) {
  const data=parse(dietaryServiceReviewInput,input,'meal-service clarification');
  return transaction(async(client)=>{
    const actor=await actorFor(client,organizationId,authUserId);
    const idem=await startIdempotentAction(client,organizationId,data.facilityId,actor,'service.clarify',meta,data);if(idem.replay)return idem.result;
    const admission=await lockAdmission(client,organizationId,data.admissionId);await assertEligibleAdmission(client,organizationId,admission,data.facilityId);
    const order=await assertCurrentOrder(client,organizationId,admission,data.orderVersion);
    await assertMealWindow(client,organizationId,data.facilityId,data.mealWindowId);
    const service=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_meal_services WHERE organization_id=$1 AND admission_id=$2 AND service_date=$3::date AND meal_window_id=$4 FOR UPDATE`,[organizationId,data.admissionId,data.serviceDate,data.mealWindowId]);
    const context=await lockedAllergyContext(client,organizationId,admission.patient_id);
    const version=await client.query<{next_version:number}>(`SELECT coalesce(max(version),0)+1 AS next_version FROM hms.dietary_service_reviews WHERE organization_id=$1 AND admission_id=$2 AND service_date=$3::date AND meal_window_id=$4 AND order_version_id=$5`,[organizationId,data.admissionId,data.serviceDate,data.mealWindowId,order.order_version_id]);
    const inserted=await client.query<{id:string}>(`
      INSERT INTO hms.dietary_service_reviews (organization_id,facility_id,patient_id,encounter_id,admission_id,series_id,order_version_id,meal_window_id,service_date,allergy_fingerprint,allergy_context_snapshot,result,reason,reviewed_by_user_id,reviewed_by_staff_id,version)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16) RETURNING id
    `,[organizationId,data.facilityId,admission.patient_id,admission.encounter_id,data.admissionId,order.id,order.order_version_id,data.mealWindowId,data.serviceDate,context.fingerprint,JSON.stringify(context.items),data.result,data.reason,actor.userId,actor.staffId,version.rows[0].next_version]);
    if(service.rows[0]&&data.result==='hold'&&service.rows[0].service_state!=='held'){
      const old=service.rows[0];
      if(!isDietaryServiceTransitionAllowed(String(old.service_state),'held'))throw new ConflictError('The meal service cannot be placed on hold from its current state.');
      await client.query(`UPDATE hms.dietary_meal_services SET service_state='held',version=version+1,updated_by_user_id=$2,updated_by_staff_id=$3 WHERE id=$1 AND version=$4`,[old.id,actor.userId,actor.staffId,old.version]);
      await insertServiceEvent(client,organizationId,actor,old,'held',String(old.service_state),'held',data.reason,{reviewId:inserted.rows[0].id});
    }
    await audit(client,organizationId,authUserId,'DIETARY_SERVICE_CLARIFIED','dietary_service_reviews',inserted.rows[0].id,{patientId:admission.patient_id,encounterId:admission.encounter_id,newValues:{result:data.result,orderVersion:Number(order.order_version),allergyFingerprint:context.fingerprint},reason:data.reason,requestId:actionMeta(meta)});
    const value={reviewId:inserted.rows[0].id,result:data.result,orderVersion:Number(order.order_version)};await finishIdempotentAction(client,idem.id,value);return value;
  });
}

async function insertServiceEvent(client:PoolClient,organizationId:string,actor:Actor,service:Record<string,unknown>,eventType:string,fromState:string|null,toState:string,reason:string|undefined,eventData:unknown={}){
  await client.query(`INSERT INTO hms.dietary_meal_service_events (service_id,organization_id,facility_id,admission_id,series_id,patient_id,encounter_id,event_type,from_state,to_state,order_version_id,actor_user_id,actor_staff_id,reason,event_data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)`,[service.id,organizationId,service.facility_id,service.admission_id,service.series_id,service.patient_id,service.encounter_id,eventType,fromState,toState,service.order_version_id,actor.userId,actor.staffId,reason??null,JSON.stringify(eventData??{})]);
}

async function loadCurrentServiceContext(client:PoolClient,organizationId:string,authUserId:string,serviceId:string){
  const lookup=await client.query<{admission_id:string}>(`SELECT admission_id FROM hms.dietary_meal_services WHERE id=$1 AND organization_id=$2`,[serviceId,organizationId]);
  if(!lookup.rows[0])throw new NotFoundError('Meal-service record was not found.');
  const admission=await lockAdmission(client,organizationId,lookup.rows[0].admission_id);
  await getCurrentOrder(client,organizationId,admission.id,true);
  const result=await client.query<Record<string,unknown>>(`SELECT s.*,ov.version_number AS order_version FROM hms.dietary_meal_services s JOIN hms.dietary_order_versions ov ON ov.id=s.order_version_id WHERE s.id=$1 AND s.organization_id=$2 FOR UPDATE OF s`,[serviceId,organizationId]);
  const service=result.rows[0];if(!service)throw new NotFoundError('Meal-service record was not found.');
  return {service,admission};
}

async function ensureServiceSafety(client:PoolClient,organizationId:string,admission:AdmissionScope,service:Record<string,unknown>,expectedOrderVersion:number){
  await assertEligibleAdmission(client,organizationId,admission,String(service.facility_id));
  await assertNoActiveHold(client,organizationId,admission.id,String(service.meal_window_id));
  const current=await getCurrentOrder(client,organizationId,admission.id,true) as Record<string,unknown>|null;
  if(!current||String(current.order_version_id)!==String(service.order_version_id)||Number(current.order_version)!==expectedOrderVersion)throw new ConflictError('The meal references a stale diet order. Revalidate and correct the service against the current order before continuing.');
  const context=await lockedAllergyContext(client,organizationId,admission.patient_id);
  const review=await currentReview(client,organizationId,admission.id,pgDateValue(service.service_date),String(service.meal_window_id),String(current.order_version_id),context.fingerprint,context.items);
  if(!review.clarified)throw new ConflictError('Human allergy/restriction clarification is required for this meal. No safety has been inferred from missing data or chart labels.');
  return {current,context,review};
}

async function createInitialService(client:PoolClient,organizationId:string,authUserId:string,actor:Actor,input:Record<string,unknown>,meta:Meta,initialState:'held'|'not_served'){
  const admission=await lockAdmission(client,organizationId,String(input.admissionId));await assertEligibleAdmission(client,organizationId,admission,String(input.facilityId));
  const order=await assertCurrentOrder(client,organizationId,admission,Number(input.orderVersion));
  await assertMealWindow(client,organizationId,String(input.facilityId),String(input.mealWindowId));
  const created=await client.query<{id:string}>(`
    INSERT INTO hms.dietary_meal_services (organization_id,facility_id,patient_id,encounter_id,admission_id,series_id,order_version_id,meal_window_id,service_date,service_state,destination,created_by_user_id,created_by_staff_id,updated_by_user_id,updated_by_staff_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'due',$10,$11,$12,$11,$12)
    ON CONFLICT (admission_id,service_date,meal_window_id) DO NOTHING RETURNING id
  `,[organizationId,input.facilityId,admission.patient_id,admission.encounter_id,admission.id,order.id,order.order_version_id,input.mealWindowId,input.serviceDate,input.destination??null,actor.userId,actor.staffId]);
  if(!created.rows[0])throw new ConflictError('A meal-service record already exists for this admission, date, and meal window. Refresh its current state.');
  const serviceResult=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_meal_services WHERE id=$1`,[created.rows[0].id]);const service=serviceResult.rows[0];
  await client.query(`UPDATE hms.dietary_meal_services SET service_state=$2,version=version+1 WHERE id=$1`,[service.id,initialState]);
  await insertServiceEvent(client,organizationId,actor,service,'due',null,'due',undefined,{});
  await insertServiceEvent(client,organizationId,actor,service,initialState,'due',initialState,String(input.reason),{});
  await audit(client,organizationId,authUserId,initialState==='held'?'DIETARY_MEAL_HELD':'DIETARY_MEAL_NOT_SERVED','dietary_meal_services',String(service.id),{patientId:admission.patient_id,encounterId:admission.encounter_id,newValues:{state:initialState,orderVersion:Number(order.order_version)},reason:String(input.reason),requestId:actionMeta(meta)});
  return {serviceId:service.id,state:initialState,version:2};
}

export async function holdOrNotServeDueMeal(organizationId:string,authUserId:string,input:unknown,meta:Meta,state:'held'|'not_served'){
  const data=parse(dietaryMealTargetInput,input,'meal-service outcome');if(!data.reason)throw new ValidationError('A reason is required for a meal-service outcome.');
  return transaction(async(client)=>{
    const actor=await actorFor(client,organizationId,authUserId);const idem=await startIdempotentAction(client,organizationId,data.facilityId,actor,`service.${state}`,meta,data);if(idem.replay)return idem.result;
    const value=await createInitialService(client,organizationId,authUserId,actor,data,meta,state);await finishIdempotentAction(client,idem.id,value);return value;
  });
}

export async function prepareDietaryMeal(organizationId:string,authUserId:string,input:unknown,meta:Meta){
  const data=parse(dietaryMealTargetInput,input,'meal preparation');
  return transaction(async(client)=>{
    const actor=await actorFor(client,organizationId,authUserId);const idem=await startIdempotentAction(client,organizationId,data.facilityId,actor,'service.prepare',meta,data);if(idem.replay)return idem.result;
    const admission=await lockAdmission(client,organizationId,data.admissionId);await assertEligibleAdmission(client,organizationId,admission,data.facilityId);
    const order=await assertCurrentOrder(client,organizationId,admission,data.orderVersion);await assertMealWindow(client,organizationId,data.facilityId,data.mealWindowId);await assertNoActiveHold(client,organizationId,admission.id,data.mealWindowId);
    const allergies=await lockedAllergyContext(client,organizationId,admission.patient_id);const review=await currentReview(client,organizationId,admission.id,data.serviceDate,data.mealWindowId,String(order.order_version_id),allergies.fingerprint,allergies.items);
    if(!review.clarified)throw new ConflictError('Human allergy/restriction clarification is required before preparation.');
    const inserted=await client.query<{id:string}>(`
      INSERT INTO hms.dietary_meal_services (organization_id,facility_id,patient_id,encounter_id,admission_id,series_id,order_version_id,meal_window_id,service_date,service_state,destination,created_by_user_id,created_by_staff_id,updated_by_user_id,updated_by_staff_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'due',$10,$11,$12,$11,$12)
      ON CONFLICT (admission_id,service_date,meal_window_id) DO NOTHING RETURNING id
    `,[organizationId,data.facilityId,admission.patient_id,admission.encounter_id,admission.id,order.id,order.order_version_id,data.mealWindowId,data.serviceDate,data.destination??null,actor.userId,actor.staffId]);
    if(!inserted.rows[0])throw new ConflictError('A service record already exists. Refresh the queue before preparing.');
    const serviceResult=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_meal_services WHERE id=$1`,[inserted.rows[0].id]);const service=serviceResult.rows[0];
    await client.query(`UPDATE hms.dietary_meal_services SET service_state='prepared',version=version+1 WHERE id=$1`,[service.id]);
    await insertServiceEvent(client,organizationId,actor,service,'due',null,'due',undefined,{});await insertServiceEvent(client,organizationId,actor,service,'prepared','due','prepared',undefined,{orderVersion:Number(order.order_version)});
    await audit(client,organizationId,authUserId,'DIETARY_MEAL_PREPARED','dietary_meal_services',String(service.id),{patientId:admission.patient_id,encounterId:admission.encounter_id,newValues:{state:'prepared',orderVersion:Number(order.order_version)},requestId:actionMeta(meta)});
    const value={serviceId:service.id,state:'prepared',version:2};await finishIdempotentAction(client,idem.id,value);return value;
  });
}

export async function transitionDietaryMealService(organizationId:string,authUserId:string,serviceId:string,action:'dispatch'|'deliver'|'hold'|'not-served'|'refused'|'absent'|'correct'|'acknowledge'|'resume',input:unknown,meta:Meta){
  const data:{expectedVersion:number;orderVersion:number;reason?:string;destination?:string|null;receiverName?:string;acknowledgmentNote?:string|null}=action==='correct'
    ?parse(dietaryServiceCorrectionInput,input,'meal-service correction')
    :action==='resume'
      ?parse(dietaryServiceResumeInput,input,'meal-service resume')
      :action==='acknowledge'
        ?parse(dietaryServiceAcknowledgmentInput,input,'meal-service acknowledgment')
        :parse(dietaryServiceActionInput,input,'meal-service action');
  let target: string=({dispatch:'dispatched',deliver:'delivered',hold:'held','not-served':'not_served',refused:'refused',absent:'absent',correct:'corrected',acknowledge:'delivered',resume:'due'} as const)[action];
  return transaction(async(client)=>{
    const actor=await actorFor(client,organizationId,authUserId);
    const lookup=await client.query<{facility_id:string}>(`SELECT facility_id FROM hms.dietary_meal_services WHERE id=$1 AND organization_id=$2`,[serviceId,organizationId]);if(!lookup.rows[0])throw new NotFoundError('Meal-service record was not found.');
    const idem=await startIdempotentAction(client,organizationId,lookup.rows[0].facility_id,actor,`service.${action}`,meta,{serviceId,...data});if(idem.replay)return idem.result;
    const {service,admission}=await loadCurrentServiceContext(client,organizationId,authUserId,serviceId);
    if(Number(service.version)!==data.expectedVersion)throw new ConflictError('The meal-service record changed. Refresh before continuing.');
    if(Number(service.order_version)!==Number(data.orderVersion))throw new ConflictError('The service references a different diet-order version. Refresh and revalidate.');
    if(action==='acknowledge'){
      if(service.service_state!=='delivered')throw new ConflictError('A handoff can be acknowledged only after delivery has been recorded.');
      const window=await client.query<{acknowledgment_required:boolean}>(`SELECT acknowledgment_required FROM hms.dietary_meal_windows WHERE id=$1 AND organization_id=$2 AND facility_id=$3`,[service.meal_window_id,organizationId,service.facility_id]);
      if(!window.rows[0]?.acknowledgment_required)throw new ConflictError('This meal window does not require a Nursing handoff acknowledgment.');
      if(service.receiver_name)throw new ConflictError('This handoff already has a receiver acknowledgment.');
      if(service.receiver_name)throw new ConflictError('This handoff already has a receiver acknowledgment.');
      await client.query(`UPDATE hms.dietary_meal_services SET receiver_name=$2,acknowledgment_note=$3,version=version+1,updated_by_user_id=$4,updated_by_staff_id=$5 WHERE id=$1 AND version=$6`,[serviceId,data.receiverName??null,data.acknowledgmentNote??null,actor.userId,actor.staffId,data.expectedVersion]);
      await insertServiceEvent(client,organizationId,actor,service,'acknowledged','delivered','delivered',undefined,{receiverRecorded:true});
      await audit(client,organizationId,authUserId,'DIETARY_HANDOFF_ACKNOWLEDGED','dietary_meal_services',serviceId,{patientId:admission.patient_id,encounterId:admission.encounter_id,oldValues:{version:data.expectedVersion},newValues:{version:data.expectedVersion+1,state:'delivered',acknowledged:true},reason:data.reason,requestId:actionMeta(meta)});
      const value={serviceId,state:'delivered',acknowledged:true,version:data.expectedVersion+1};await finishIdempotentAction(client,idem.id,value);return value;
    }
    if(action==='resume'){
      if(service.service_state!=='held')throw new ConflictError('Only a held meal service can be explicitly resumed.');
      const safety=await ensureServiceSafety(client,organizationId,admission,service,Number(data.orderVersion));
      if(!safety.current)throw new ConflictError('The current order could not be verified.');
      const previousEvent=await client.query<{from_state:string|null}>(`SELECT from_state FROM hms.dietary_meal_service_events WHERE service_id=$1 AND event_type='held' ORDER BY occurred_at DESC,id DESC LIMIT 1`,[serviceId]);
      const previousState=previousEvent.rows[0]?.from_state;
      target=['due','prepared','dispatched'].includes(String(previousState))?String(previousState):'due';
      if(!isDietaryServiceTransitionAllowed('held',target))throw new ConflictError('The held meal cannot resume into its previous state.');
    }
    if(!isDietaryServiceTransitionAllowed(String(service.service_state),target))throw new ConflictError(`A meal cannot move from ${String(service.service_state)} to ${target}.`);
    let currentOrder:Record<string,unknown>|null=null;
    if(action==='dispatch'||action==='deliver'||action==='resume')currentOrder=(await ensureServiceSafety(client,organizationId,admission,service,Number(data.orderVersion))).current;
    if((action==='deliver'||action==='dispatch'||action==='resume')&&!currentOrder)throw new ConflictError('The current order could not be verified.');
    if(action==='deliver'&&!String(data.destination??service.destination??'').trim())throw new ValidationError('A delivery destination is required.');
    if((action==='hold'||action==='not-served'||action==='refused'||action==='absent'||action==='correct'||action==='resume')&&!data.reason)throw new ValidationError('A reason is required for this meal-service action.');
    const previous={state:service.service_state,orderVersionId:service.order_version_id,destination:service.destination,receiverName:service.receiver_name};
    await client.query(`UPDATE hms.dietary_meal_services SET service_state=$2,destination=coalesce($3,destination),version=version+1,updated_by_user_id=$4,updated_by_staff_id=$5 WHERE id=$1 AND version=$6`,[serviceId,target,data.destination??null,actor.userId,actor.staffId,data.expectedVersion]);
    await insertServiceEvent(client,organizationId,actor,service,action==='resume'?'hold_released':target,String(service.service_state),target,data.reason,{previous,orderVersion:Number(service.order_version),currentOrderRevalidated:Boolean(currentOrder)});
    await audit(client,organizationId,authUserId,action==='resume'?'DIETARY_MEAL_HOLD_RELEASED':`DIETARY_MEAL_${action.replace('-','_').toUpperCase()}`,'dietary_meal_services',serviceId,{patientId:admission.patient_id,encounterId:admission.encounter_id,oldValues:{version:data.expectedVersion,state:service.service_state},newValues:{version:data.expectedVersion+1,state:target,orderVersion:Number(service.order_version)},reason:data.reason,requestId:actionMeta(meta)});
    const value={serviceId,state:target,version:data.expectedVersion+1};await finishIdempotentAction(client,idem.id,value);return value;
  });
}

export async function listDietaryServices(organizationId:string,facilityId:string,admissionId?:string,departmentId?:string,page=1,limitInput=25){
  const limit=Math.min(100,Math.max(1,Math.floor(limitInput))),offset=(Math.max(1,Math.floor(page))-1)*limit;
  const result=await query<Record<string,unknown>>(`SELECT s.*,p.first_name,p.middle_name,p.last_name,p.medical_record_number,c.code AS diet_code,c.label AS diet_label,
    ov.version_number AS order_version,w.label AS meal_window_label,w.acknowledgment_required,e.department_id,count(*) OVER()::int AS total
    FROM hms.dietary_meal_services s JOIN hms.patients p ON p.id=s.patient_id AND p.organization_id=s.organization_id
    JOIN hms.dietary_order_versions ov ON ov.id=s.order_version_id JOIN hms.dietary_catalog_items c ON c.id=ov.diet_catalog_id
    JOIN hms.dietary_meal_windows w ON w.id=s.meal_window_id JOIN hms.encounters e ON e.id=s.encounter_id
    LEFT JOIN LATERAL (SELECT w0.department_id FROM hms.bed_assignments ba JOIN hms.beds b ON b.id=ba.bed_id JOIN hms.wards w0 ON w0.id=b.ward_id WHERE ba.admission_id=s.admission_id AND ba.patient_id=s.patient_id AND w0.facility_id=e.facility_id AND ba.status='active' AND ba.ends_at IS NULL ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1) current_bed ON true
    WHERE s.organization_id=$1 AND s.facility_id=$2 AND ($3::uuid IS NULL OR s.admission_id=$3) AND ($4::uuid IS NULL OR coalesce(current_bed.department_id,e.department_id)=$4)
    ORDER BY s.service_date DESC,s.created_at DESC LIMIT $5 OFFSET $6`,[organizationId,facilityId,admissionId??null,departmentId??null,limit,offset]);
  return {items:result.rows.map((row)=>withoutKeys(row,'total')),total:Number(result.rows[0]?.total??0),page,limit};
}

export async function getDietaryServiceHistory(organizationId:string,serviceId:string){
  const service=await query<Record<string,unknown>>(`SELECT * FROM hms.dietary_meal_services WHERE id=$1 AND organization_id=$2`,[serviceId,organizationId]);if(!service.rows[0])throw new NotFoundError('Meal-service record was not found.');
  const events=await query<Record<string,unknown>>(`SELECT id,event_type,from_state,to_state,order_version_id,actor_user_id,actor_staff_id,reason,event_data,occurred_at FROM hms.dietary_meal_service_events WHERE service_id=$1 AND organization_id=$2 ORDER BY occurred_at,id`,[serviceId,organizationId]);return {service:service.rows[0],events:events.rows};
}

export async function getDietaryResourceFacility(organizationId:string,kind:'order'|'service'|'hold'|'catalog',id:string){
  const table={order:'dietary_order_series',service:'dietary_meal_services',hold:'dietary_clinical_holds',catalog:'dietary_catalog_items'}[kind];
  const result=await query<{facility_id:string|null}>(`SELECT facility_id FROM hms.${table} WHERE id=$1 AND organization_id=$2`,[id,organizationId]);
  if(!result.rows[0])throw new NotFoundError('The Dietary record was not found.');
  return result.rows[0].facility_id;
}

export async function createDietaryCatalogItem(organizationId:string,authUserId:string,input:unknown,meta:Meta){
  const data=parse(dietaryCatalogInput,input,'Dietary catalog item');const facilityId=data.facilityId??null;
  if(!facilityId)throw new ValidationError('Select a facility for this catalog item. Organization-wide catalog entries can be configured by the database/RBAC administrator.');
  return transaction(async(client)=>{const actor=await actorFor(client,organizationId,authUserId);const idem=await startIdempotentAction(client,organizationId,facilityId,actor,'catalog.create',meta,data);if(idem.replay)return idem.result;
    const row=await client.query<{id:string}>(`INSERT INTO hms.dietary_catalog_items (organization_id,facility_id,code,label,description,created_by_user_id,created_by_staff_id,updated_by_user_id,updated_by_staff_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$6,$7) RETURNING id`,[organizationId,facilityId,data.code,data.label,data.description??null,actor.userId,actor.staffId]);
    await audit(client,organizationId,authUserId,'DIETARY_CATALOG_CREATED','dietary_catalog_items',row.rows[0].id,{newValues:{code:data.code,label:data.label},requestId:actionMeta(meta)});const value={catalogId:row.rows[0].id,version:1};await finishIdempotentAction(client,idem.id,value);return value;});
}

export async function updateDietaryCatalogItem(organizationId:string,authUserId:string,catalogId:string,input:unknown,meta:Meta){
  const data=parse(dietaryCatalogUpdateInput,input,'Dietary catalog update');return transaction(async(client)=>{const actor=await actorFor(client,organizationId,authUserId);const lookup=await client.query<{facility_id:string|null}>(`SELECT facility_id FROM hms.dietary_catalog_items WHERE id=$1 AND organization_id=$2`,[catalogId,organizationId]);if(!lookup.rows[0])throw new NotFoundError('Dietary catalog item was not found.');
    const facilityId=lookup.rows[0].facility_id??(await client.query<{id:string}>(`SELECT id FROM hms.facilities WHERE organization_id=$1 ORDER BY id LIMIT 1`,[organizationId])).rows[0]?.id;if(!facilityId)throw new NotFoundError('The catalog facility was not found.');
    const idem=await startIdempotentAction(client,organizationId,facilityId,actor,'catalog.update',meta,{catalogId,...data});if(idem.replay)return idem.result;
    const old=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_catalog_items WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[catalogId,organizationId]);if(!old.rows[0])throw new NotFoundError('Dietary catalog item was not found.');if(Number(old.rows[0].version)!==data.expectedVersion)throw new ConflictError('The catalog entry changed; refresh before updating.');
    await client.query(`UPDATE hms.dietary_catalog_items SET label=$2,description=$3,active=$4,version=version+1,updated_by_user_id=$5,updated_by_staff_id=$6 WHERE id=$1 AND version=$7`,[catalogId,data.label,data.description??null,data.active,actor.userId,actor.staffId,data.expectedVersion]);
    await audit(client,organizationId,authUserId,'DIETARY_CATALOG_UPDATED','dietary_catalog_items',catalogId,{oldValues:{label:old.rows[0].label,active:old.rows[0].active,version:data.expectedVersion},newValues:{label:data.label,active:data.active,version:data.expectedVersion+1},requestId:actionMeta(meta)});const value={catalogId,version:data.expectedVersion+1};await finishIdempotentAction(client,idem.id,value);return value;});
}

export async function saveDietaryConfiguration(organizationId:string,authUserId:string,input:unknown,meta:Meta){
  const data=parse(dietaryConfigurationInput,input,'Dietary configuration');return transaction(async(client)=>{const actor=await actorFor(client,organizationId,authUserId);const idem=await startIdempotentAction(client,organizationId,data.facilityId,actor,'config.save',meta,data);if(idem.replay)return idem.result;
    const old=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_configurations WHERE organization_id=$1 AND facility_id=$2 FOR UPDATE`,[organizationId,data.facilityId]);let version:number;
    if(!old.rows[0]){if(data.expectedVersion)throw new ConflictError('Dietary configuration was not found at the expected version.');const ins=await client.query<{version:number}>(`INSERT INTO hms.dietary_configurations (organization_id,facility_id,adult_minimum_years,texture_vocabulary,delivery_acknowledgment_default,created_by_user_id,created_by_staff_id,updated_by_user_id,updated_by_staff_id) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$6,$7) RETURNING version`,[organizationId,data.facilityId,data.adultMinimumYears,JSON.stringify(data.textureVocabulary),data.deliveryAcknowledgmentDefault,actor.userId,actor.staffId]);version=ins.rows[0].version;
    }else{if(Number(old.rows[0].version)!==data.expectedVersion)throw new ConflictError('Dietary configuration changed; refresh before updating.');const next=Number(data.expectedVersion)+1;await client.query(`UPDATE hms.dietary_configurations SET adult_minimum_years=$3,texture_vocabulary=$4::jsonb,delivery_acknowledgment_default=$5,version=$6,updated_by_user_id=$7,updated_by_staff_id=$8 WHERE organization_id=$1 AND facility_id=$2`,[organizationId,data.facilityId,data.adultMinimumYears,JSON.stringify(data.textureVocabulary),data.deliveryAcknowledgmentDefault,next,actor.userId,actor.staffId]);version=next;}
    await audit(client,organizationId,authUserId,'DIETARY_CONFIGURATION_SAVED','dietary_configurations',data.facilityId,{oldValues:old.rows[0]?{version:old.rows[0].version}:undefined,newValues:{version,adultMinimumYears:data.adultMinimumYears,textureValues:data.textureVocabulary.length},requestId:actionMeta(meta)});const value={facilityId:data.facilityId,version};await finishIdempotentAction(client,idem.id,value);return value;});
}

export async function createDietaryMealWindow(organizationId:string,authUserId:string,input:unknown,meta:Meta){
  const data=parse(dietaryMealWindowInput,input,'meal window');return transaction(async(client)=>{const actor=await actorFor(client,organizationId,authUserId);const idem=await startIdempotentAction(client,organizationId,data.facilityId,actor,'meal-window.create',meta,data);if(idem.replay)return idem.result;
    const config=await client.query(`SELECT 1 FROM hms.dietary_configurations WHERE organization_id=$1 AND facility_id=$2`,[organizationId,data.facilityId]);if(!config.rowCount)throw new ConflictError('Create the facility Dietary configuration before adding meal windows.');
    const row=await client.query<{id:string}>(`INSERT INTO hms.dietary_meal_windows (organization_id,facility_id,code,label,starts_at_local,ends_at_local,acknowledgment_required,created_by_user_id,created_by_staff_id,updated_by_user_id,updated_by_staff_id) VALUES ($1,$2,$3,$4,$5::time,$6::time,$7,$8,$9,$8,$9) RETURNING id`,[organizationId,data.facilityId,data.code,data.label,data.startsAtLocal,data.endsAtLocal,data.acknowledgmentRequired,actor.userId,actor.staffId]);
    await audit(client,organizationId,authUserId,'DIETARY_MEAL_WINDOW_CREATED','dietary_meal_windows',row.rows[0].id,{newValues:{code:data.code,label:data.label,acknowledgmentRequired:data.acknowledgmentRequired},requestId:actionMeta(meta)});const value={mealWindowId:row.rows[0].id,version:1};await finishIdempotentAction(client,idem.id,value);return value;});
}

export async function updateDietaryMealWindow(organizationId:string,authUserId:string,mealWindowId:string,input:unknown,meta:Meta){
  const data=parse(dietaryMealWindowUpdateInput,input,'meal-window update');return transaction(async(client)=>{const actor=await actorFor(client,organizationId,authUserId);const lookup=await client.query<{facility_id:string}>(`SELECT facility_id FROM hms.dietary_meal_windows WHERE id=$1 AND organization_id=$2`,[mealWindowId,organizationId]);if(!lookup.rows[0])throw new NotFoundError('Meal window was not found.');
    const idem=await startIdempotentAction(client,organizationId,lookup.rows[0].facility_id,actor,'meal-window.update',meta,{mealWindowId,...data});if(idem.replay)return idem.result;
    const old=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_meal_windows WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[mealWindowId,organizationId]);if(!old.rows[0])throw new NotFoundError('Meal window was not found.');if(Number(old.rows[0].version)!==data.expectedVersion)throw new ConflictError('Meal-window configuration changed; refresh before updating.');
    await client.query(`UPDATE hms.dietary_meal_windows SET label=$2,starts_at_local=$3::time,ends_at_local=$4::time,acknowledgment_required=$5,active=$6,version=version+1,updated_by_user_id=$7,updated_by_staff_id=$8 WHERE id=$1 AND version=$9`,[mealWindowId,data.label,data.startsAtLocal,data.endsAtLocal,data.acknowledgmentRequired,data.active,actor.userId,actor.staffId,data.expectedVersion]);
    await audit(client,organizationId,authUserId,'DIETARY_MEAL_WINDOW_UPDATED','dietary_meal_windows',mealWindowId,{oldValues:{label:old.rows[0].label,active:old.rows[0].active,acknowledgmentRequired:old.rows[0].acknowledgment_required,version:data.expectedVersion},newValues:{label:data.label,active:data.active,acknowledgmentRequired:data.acknowledgmentRequired,version:data.expectedVersion+1},requestId:actionMeta(meta)});const value={mealWindowId,version:data.expectedVersion+1};await finishIdempotentAction(client,idem.id,value);return value;});
}

export async function addDietaryEligibleWard(organizationId:string,authUserId:string,input:unknown,meta:Meta){
  const data=parse(dietaryEligibleWardInput,input,'eligible ward');return transaction(async(client)=>{const actor=await actorFor(client,organizationId,authUserId);const idem=await startIdempotentAction(client,organizationId,data.facilityId,actor,'eligible-ward.add',meta,data);if(idem.replay)return idem.result;
    const ward=await client.query(`SELECT 1 FROM hms.wards WHERE id=$1 AND facility_id=$2 AND active AND lower(coalesce(ward_type,'')) <> 'icu'`,[data.wardId,data.facilityId]);if(!ward.rowCount)throw new ValidationError('Only an active non-ICU ward in this facility can be enabled for Dietary V1.');
    const row=await client.query<{id:string}>(`INSERT INTO hms.dietary_eligible_wards (organization_id,facility_id,ward_id,created_by_user_id,created_by_staff_id,updated_by_user_id,updated_by_staff_id) VALUES ($1,$2,$3,$4,$5,$4,$5) RETURNING id`,[organizationId,data.facilityId,data.wardId,actor.userId,actor.staffId]);await audit(client,organizationId,authUserId,'DIETARY_WARD_ENABLED','dietary_eligible_wards',row.rows[0].id,{newValues:{facilityId:data.facilityId,wardId:data.wardId},requestId:actionMeta(meta)});const value={eligibleWardId:row.rows[0].id,version:1};await finishIdempotentAction(client,idem.id,value);return value;});
}

export async function updateDietaryEligibleWard(organizationId:string,authUserId:string,eligibleWardId:string,input:unknown,meta:Meta){
  const data=parse(dietaryEligibleWardUpdateInput,input,'eligible-ward update');return transaction(async(client)=>{const actor=await actorFor(client,organizationId,authUserId);const lookup=await client.query<{facility_id:string}>(`SELECT facility_id FROM hms.dietary_eligible_wards WHERE id=$1 AND organization_id=$2`,[eligibleWardId,organizationId]);if(!lookup.rows[0])throw new NotFoundError('Eligible ward configuration was not found.');
    const idem=await startIdempotentAction(client,organizationId,lookup.rows[0].facility_id,actor,'eligible-ward.update',meta,{eligibleWardId,...data});if(idem.replay)return idem.result;
    const old=await client.query<Record<string,unknown>>(`SELECT * FROM hms.dietary_eligible_wards WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[eligibleWardId,organizationId]);if(!old.rows[0])throw new NotFoundError('Eligible ward configuration was not found.');if(Number(old.rows[0].version)!==data.expectedVersion)throw new ConflictError('Eligible-ward configuration changed; refresh before updating.');
    await client.query(`UPDATE hms.dietary_eligible_wards SET active=$2,version=version+1,updated_by_user_id=$3,updated_by_staff_id=$4 WHERE id=$1 AND version=$5`,[eligibleWardId,data.active,actor.userId,actor.staffId,data.expectedVersion]);
    await audit(client,organizationId,authUserId,'DIETARY_WARD_CONFIGURATION_UPDATED','dietary_eligible_wards',eligibleWardId,{oldValues:{active:old.rows[0].active,version:data.expectedVersion},newValues:{active:data.active,version:data.expectedVersion+1},requestId:actionMeta(meta)});const value={eligibleWardId,version:data.expectedVersion+1};await finishIdempotentAction(client,idem.id,value);return value;});
}
