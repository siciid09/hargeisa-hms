import type { PoolClient } from 'pg';
import type { AuthContext } from '@/lib/auth';
import { transaction } from '@/lib/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  assertAllowedFields,
  effectivePolicyStatus,
  pageValues,
  parseAmount,
  parseIsoDate,
  parsePercent,
} from './insurance-rules.mjs';

type Input = Record<string, unknown>;
type Page = ReturnType<typeof pageValues>;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const policyStatuses = new Set(['active', 'inactive', 'expired', 'cancelled']);
const eligibilityStatuses = new Set(['unknown', 'pending', 'eligible', 'ineligible', 'expired']);

function fail(message: string): never { throw new ValidationError(message); }
function allowed(input: Input, fields: string[]) {
  try { assertAllowedFields(input, fields); }
  catch (error) { fail(error instanceof Error ? error.message : 'Request fields are invalid.'); }
}
function parsePage(params: URLSearchParams): Page {
  try { return pageValues(params); }
  catch (error) { fail(error instanceof Error ? error.message : 'Pagination values are invalid.'); }
}
function text(value: unknown, label: string, required = true, max = 240): string | null {
  if (typeof value !== 'string') {
    if (!required && (value === undefined || value === null)) return null;
    return fail(`${label} must be text.`);
  }
  const normalized = value.trim();
  if ((!normalized && required) || normalized.length > max) return fail(`${label} is required and must be at most ${max} characters.`);
  return normalized || null;
}
function uuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) return fail(`${label} must be a valid identifier.`);
  return value;
}
function amount(value: unknown, label: string, optional = false): string | null {
  try {
    const parsed = parseAmount(value, label, optional);
    if (!optional && parsed === null) return fail(`${label} is required.`);
    return parsed;
  } catch (error) { return fail(error instanceof Error ? error.message : `${label} is invalid.`); }
}
function percent(value: unknown, label: string, optional = true): string | null {
  try { return parsePercent(value, label, optional); }
  catch (error) { return fail(error instanceof Error ? error.message : `${label} is invalid.`); }
}
function date(value: unknown, label: string, optional = true): string | null {
  try { return parseIsoDate(value, label, optional); }
  catch (error) { return fail(error instanceof Error ? error.message : `${label} is invalid.`); }
}
function cents(value: unknown): bigint {
  const normalized=String(value);
  const [whole,fraction='']=normalized.split('.');
  return BigInt(whole||'0')*BigInt(100)+BigInt((fraction+'00').slice(0,2));
}
function dbDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}
function assertDateRange(from: string | null, to: string | null) {
  if (from && to && from > to) fail('The policy start date must be on or before its end date.');
}
function dbError(error: unknown): never {
  if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof ConflictError || error instanceof ForbiddenError) throw error;
  const code = (error as { code?: string })?.code;
  if (code === '23505' || code === '23P01' || code === '40001' || code === '40P01') throw new ConflictError('The Insurance change conflicts with existing records. Refresh and try again.');
  if (code === '23503' || code === '23514' || code === '23502' || code === '22P02' || code === '22003') throw new ValidationError('The Insurance request does not satisfy its relationship or value constraints.');
  throw error;
}
async function run<T>(auth: AuthContext, work: (client: PoolClient, actorId: string) => Promise<T>): Promise<T> {
  try {
    return await transaction(async (client) => {
      const actor = await client.query<{ id: string }>(`
        SELECT u.id FROM hms.app_users u
        JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2
        WHERE u.auth_user_id=$1 AND u.status='active'
        ORDER BY s.updated_at DESC,s.id LIMIT 1
      `, [auth.userId, auth.organizationId]);
      if (!actor.rows[0]) throw new ForbiddenError('The authenticated user has no active staff record in this organization.');
      return work(client, actor.rows[0].id);
    });
  } catch (error) { return dbError(error); }
}
async function audit(client: PoolClient, auth: AuthContext, action: string, entityType: string, entityId: string, input: { patientId?: string; encounterId?: string; oldValues?: unknown; newValues?: unknown; reason?: string } = {}) {
  await writeAuditEvent(client, {
    organizationId: auth.organizationId,
    authUserId: auth.userId,
    action,
    entityType,
    entityId,
    patientId: input.patientId,
    encounterId: input.encounterId,
    oldValues: input.oldValues,
    newValues: input.newValues,
    reason: input.reason,
  });
}
async function actorInternalId(client: PoolClient, auth: AuthContext) {
  const result = await client.query<{ id: string }>(`SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2 WHERE u.auth_user_id=$1 AND u.status='active' LIMIT 1`, [auth.userId, auth.organizationId]);
  if (!result.rows[0]) throw new ForbiddenError('The authenticated user has no active staff record in this organization.');
  return result.rows[0].id;
}
async function record(client: PoolClient, auth: AuthContext, action: string, entityType: string, entityId: string, input: { patientId?: string; encounterId?: string; oldValues?: unknown; newValues?: unknown; reason?: string } = {}) {
  await audit(client, auth, action, entityType, entityId, input);
}
function boundedPage<T extends { limit: number; offset: number }>(data: T) { return data; }

export async function overview(auth: AuthContext, canReadClaims = false) {
  return run(auth, async (client) => {
    const result = await client.query(`
      SELECT
        (SELECT count(*)::int FROM hms.payers WHERE organization_id=$1 AND active) AS active_providers,
        (SELECT count(*)::int FROM hms.patient_coverages WHERE organization_id=$1 AND status='active' AND (valid_from IS NULL OR valid_from<=CURRENT_DATE) AND (valid_to IS NULL OR valid_to>=CURRENT_DATE)) AS active_policies,
        (SELECT count(*)::int FROM hms.patient_coverages WHERE organization_id=$1 AND status='active' AND valid_to BETWEEN CURRENT_DATE AND CURRENT_DATE+30) AS expiring_policies,
        (SELECT count(*)::int FROM (
          SELECT DISTINCT ON (coverage_id) coverage_id,status FROM hms.insurance_eligibility_checks
          WHERE organization_id=$1 ORDER BY coverage_id,checked_at DESC,id DESC
        ) latest WHERE status IN ('ineligible','expired')) AS eligibility_issues,
        CASE WHEN $2 THEN (SELECT count(*)::int FROM hms.claims WHERE organization_id=$1 AND status='draft') END AS draft_claims,
        CASE WHEN $2 THEN (SELECT count(*)::int FROM hms.claims WHERE organization_id=$1 AND status IN ('submitted','accepted')) END AS submitted_claims,
        CASE WHEN $2 THEN (SELECT count(*)::int FROM hms.claims WHERE organization_id=$1 AND status='rejected') END AS rejected_claims,
        CASE WHEN $2 THEN (SELECT count(*)::int FROM hms.claims WHERE organization_id=$1 AND status IN ('approved','partially_approved')) END AS approved_claims
    `, [auth.organizationId,canReadClaims]);
    return result.rows[0];
  });
}

export async function listPatients(auth: AuthContext, params: URLSearchParams) {
  const page = boundedPage(parsePage(params));
  return run(auth, async (client) => {
    const values: unknown[] = [auth.organizationId];
    let where = 'p.organization_id=$1';
    if (page.search) { values.push('%' + page.search + '%'); where += ` AND (p.medical_record_number ILIKE $${values.length} OR concat_ws(' ',p.first_name,p.middle_name,p.last_name) ILIKE $${values.length})`; }
    const total = await client.query(`SELECT count(*)::int AS total FROM hms.patients p WHERE ${where}`, values);
    values.push(page.limit, page.offset);
    const rows = await client.query(`SELECT p.id AS patient_id,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name FROM hms.patients p WHERE ${where} ORDER BY p.last_name NULLS LAST,p.first_name,p.id LIMIT $${values.length-1} OFFSET $${values.length}`, values);
    return { items: rows.rows, total: total.rows[0].total, limit: page.limit, offset: page.offset };
  });
}

export async function listProviders(auth: AuthContext, params: URLSearchParams) {
  const page = boundedPage(parsePage(params));
  return run(auth, async (client) => {
    const values: unknown[] = [auth.organizationId];
    let where = 'py.organization_id=$1';
    if (page.search) { values.push('%' + page.search + '%'); where += ` AND (py.name ILIKE $${values.length} OR coalesce(py.provider_code,'') ILIKE $${values.length} OR coalesce(py.payer_identifier,'') ILIKE $${values.length})`; }
    const state = params.get('status');
    if (state === 'active' || state === 'inactive') { values.push(state === 'active'); where += ` AND py.active=$${values.length}`; }
    const total = await client.query(`SELECT count(*)::int AS total FROM hms.payers py WHERE ${where}`, values);
    values.push(page.limit,page.offset);
    const rows = await client.query(`
      SELECT py.id,py.organization_id,py.provider_code,py.name,py.payer_identifier,py.payer_type,py.contact_person,py.phone,py.email,py.address,py.active,py.updated_at,
        (SELECT count(*)::int FROM hms.patient_coverages pc WHERE pc.organization_id=py.organization_id AND pc.payer_id=py.id) AS policy_count,
        (SELECT count(*)::int FROM hms.claims cl JOIN hms.patient_coverages pc ON pc.id=cl.coverage_id AND pc.organization_id=cl.organization_id WHERE cl.organization_id=py.organization_id AND pc.payer_id=py.id) AS claim_count
      FROM hms.payers py WHERE ${where} ORDER BY py.active DESC,py.name,py.id LIMIT $${values.length-1} OFFSET $${values.length}
    `, values);
    return { items: rows.rows, total: total.rows[0].total, limit: page.limit, offset: page.offset };
  });
}

export async function getProvider(auth: AuthContext, providerInput: string) {
  const providerId = uuid(providerInput,'Provider identifier');
  return run(auth, async (client) => {
    const result = await client.query(`SELECT py.*,(SELECT count(*)::int FROM hms.patient_coverages pc WHERE pc.organization_id=py.organization_id AND pc.payer_id=py.id) AS policy_count,(SELECT count(*)::int FROM hms.claims cl JOIN hms.patient_coverages pc ON pc.id=cl.coverage_id AND pc.organization_id=cl.organization_id WHERE cl.organization_id=py.organization_id AND pc.payer_id=py.id) AS claim_count FROM hms.payers py WHERE py.organization_id=$1 AND py.id=$2`,[auth.organizationId,providerId]);
    if (!result.rows[0]) throw new NotFoundError('Insurance provider was not found.');
    const events = await client.query(`SELECT action,occurred_at,reason FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='insurance_provider' AND entity_id=$2 ORDER BY occurred_at DESC LIMIT 20`,[auth.organizationId,providerId]);
    return { provider: result.rows[0], history: events.rows };
  });
}

export async function createProvider(auth: AuthContext,input: Input) {
  allowed(input,['providerCode','name','payerIdentifier','payerType','contactPerson','phone','email','address']);
  const code = text(input.providerCode,'Provider code',true,32)!.toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,31}$/.test(code)) fail('Provider code may contain letters, numbers, period, underscore, and hyphen.');
  const name = text(input.name,'Provider name',true,180)!;
  const payerIdentifier = text(input.payerIdentifier,'Payer identifier',false,80);
  const payerType = text(input.payerType,'Provider type',false,80);
  const contact = text(input.contactPerson,'Contact person',false,180);
  const phone = text(input.phone,'Phone',false,60);
  const email = text(input.email,'Email',false,180);
  const address = text(input.address,'Address',false,500);
  return run(auth,async(client,actorId)=>{
    const result=await client.query(`INSERT INTO hms.payers(organization_id,provider_code,name,payer_identifier,payer_type,contact_person,phone,email,address,active,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10,$10) RETURNING *`,[auth.organizationId,code,name,payerIdentifier,payerType,contact,phone,email,address,actorId]);
    await record(client,auth,'insurance_provider.created','insurance_provider',result.rows[0].id,{newValues:{providerCode:code,name,active:true}});
    return result.rows[0];
  });
}

export async function updateProvider(auth: AuthContext,providerInput: string,input: Input) {
  const providerId=uuid(providerInput,'Provider identifier');
  allowed(input,['providerCode','name','payerIdentifier','payerType','contactPerson','phone','email','address']);
  if (!Object.keys(input).length) fail('Provide at least one provider field to update.');
  return run(auth,async(client,actorId)=>{
    const current=await client.query(`SELECT * FROM hms.payers WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,providerId]);
    if(!current.rows[0])throw new NotFoundError('Insurance provider was not found.');
    const old=current.rows[0];
    const code=input.providerCode===undefined?old.provider_code:text(input.providerCode,'Provider code',true,32)!.toUpperCase();
    if(!/^[A-Z0-9][A-Z0-9._-]{1,31}$/.test(code))fail('Provider code may contain letters, numbers, period, underscore, and hyphen.');
    const name=input.name===undefined?old.name:text(input.name,'Provider name',true,180);
    const payerIdentifier=input.payerIdentifier===undefined?old.payer_identifier:text(input.payerIdentifier,'Payer identifier',false,80);
    const payerType=input.payerType===undefined?old.payer_type:text(input.payerType,'Provider type',false,80);
    const contact=input.contactPerson===undefined?old.contact_person:text(input.contactPerson,'Contact person',false,180);
    const phone=input.phone===undefined?old.phone:text(input.phone,'Phone',false,60);
    const email=input.email===undefined?old.email:text(input.email,'Email',false,180);
    const address=input.address===undefined?old.address:text(input.address,'Address',false,500);
    await client.query("SELECT set_config('hms.insurance_workflow','provider_update',true)");
    const updated=await client.query(`UPDATE hms.payers SET provider_code=$3,name=$4,payer_identifier=$5,payer_type=$6,contact_person=$7,phone=$8,email=$9,address=$10,updated_by_user_id=$11 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,providerId,code,name,payerIdentifier,payerType,contact,phone,email,address,actorId]);
    await record(client,auth,'insurance_provider.updated','insurance_provider',providerId,{oldValues:{providerCode:old.provider_code,name:old.name},newValues:{providerCode:code,name}});
    return updated.rows[0];
  });
}

export async function providerAction(auth: AuthContext,providerInput: string,action: 'activate'|'deactivate') {
  const providerId=uuid(providerInput,'Provider identifier');
  return run(auth,async(client,actorId)=>{
    const current=await client.query(`SELECT id,name,active FROM hms.payers WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,providerId]);
    if(!current.rows[0])throw new NotFoundError('Insurance provider was not found.');
    const active=action==='activate';
    if(current.rows[0].active===active)throw new ConflictError(`Provider is already ${active?'active':'inactive'}.`);
    await client.query("SELECT set_config('hms.insurance_workflow',$1,true)",[active?'provider_activate':'provider_deactivate']);
    const updated=await client.query(`UPDATE hms.payers SET active=$3,updated_by_user_id=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,providerId,active,actorId]);
    await record(client,auth,`insurance_provider.${active?'activated':'deactivated'}`,'insurance_provider',providerId,{oldValues:{active:current.rows[0].active},newValues:{active}});
    return updated.rows[0];
  });
}

export async function listPolicies(auth: AuthContext,params: URLSearchParams) {
  const page=boundedPage(parsePage(params));
  return run(auth,async(client)=>{
    const values:unknown[]=[auth.organizationId]; let where='pc.organization_id=$1';
    const patientFilter=params.get('patientId');if(patientFilter){values.push(uuid(patientFilter,'Patient identifier'));where+=` AND pc.patient_id=$${values.length}`;}
    if(page.search){values.push('%'+page.search+'%');where+=` AND (p.medical_record_number ILIKE $${values.length} OR concat_ws(' ',p.first_name,p.middle_name,p.last_name) ILIKE $${values.length} OR py.name ILIKE $${values.length} OR coalesce(pc.policy_number,'') ILIKE $${values.length} OR coalesce(pc.member_number,'') ILIKE $${values.length})`;}
    const status=params.get('status');if(status&&policyStatuses.has(status)){values.push(status);where+=` AND pc.status=$${values.length}`;}
    const total=await client.query(`SELECT count(*)::int AS total FROM hms.patient_coverages pc JOIN hms.patients p ON p.id=pc.patient_id AND p.organization_id=pc.organization_id JOIN hms.payers py ON py.id=pc.payer_id AND py.organization_id=pc.organization_id WHERE ${where}`,values);
    values.push(page.limit,page.offset);
    const rows=await client.query(`
      SELECT pc.id,pc.organization_id,pc.patient_id,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,
        pc.payer_id,py.name AS provider_name,py.provider_code,pc.policy_number,pc.member_number,pc.group_number,pc.plan_name,
        pc.subscriber_name,pc.subscriber_relationship,pc.priority,pc.coverage_type,pc.coverage_percent,pc.copay_amount::text,pc.deductible_amount::text,
        pc.coinsurance_percent,pc.annual_limit::text,pc.valid_from,pc.valid_to,pc.status,
        CASE WHEN pc.status='cancelled' THEN 'cancelled' WHEN pc.status='inactive' THEN 'inactive' WHEN pc.valid_to<CURRENT_DATE THEN 'expired' WHEN pc.valid_from>CURRENT_DATE THEN 'pending' ELSE pc.status END AS effective_status,
        latest.status AS latest_eligibility_status,latest.checked_at AS latest_eligibility_checked_at,pc.updated_at
      FROM hms.patient_coverages pc JOIN hms.patients p ON p.id=pc.patient_id AND p.organization_id=pc.organization_id
      JOIN hms.payers py ON py.id=pc.payer_id AND py.organization_id=pc.organization_id
      LEFT JOIN LATERAL (SELECT status,checked_at FROM hms.insurance_eligibility_checks ec WHERE ec.organization_id=pc.organization_id AND ec.coverage_id=pc.id ORDER BY checked_at DESC,id DESC LIMIT 1) latest ON true
      WHERE ${where} ORDER BY pc.valid_from DESC NULLS LAST,pc.created_at DESC,pc.id LIMIT $${values.length-1} OFFSET $${values.length}
    `,values);
    return{items:rows.rows,total:total.rows[0].total,limit:page.limit,offset:page.offset};
  });
}

export async function getPolicy(auth: AuthContext,policyInput: string) {
  const policyId=uuid(policyInput,'Policy identifier');
  return run(auth,async(client)=>{
    const result=await client.query(`SELECT pc.*,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,py.name AS provider_name,py.provider_code,CASE WHEN pc.status='cancelled' THEN 'cancelled' WHEN pc.status='inactive' THEN 'inactive' WHEN pc.valid_to<CURRENT_DATE THEN 'expired' WHEN pc.valid_from>CURRENT_DATE THEN 'pending' ELSE pc.status END AS effective_status FROM hms.patient_coverages pc JOIN hms.patients p ON p.id=pc.patient_id AND p.organization_id=pc.organization_id JOIN hms.payers py ON py.id=pc.payer_id AND py.organization_id=pc.organization_id WHERE pc.organization_id=$1 AND pc.id=$2`,[auth.organizationId,policyId]);
    if(!result.rows[0])throw new NotFoundError('Insurance policy was not found.');
    const eligibility=await client.query(`SELECT id,checked_at,status,source,reference_number,notes,effective_from,effective_to,created_at FROM hms.insurance_eligibility_checks WHERE organization_id=$1 AND coverage_id=$2 ORDER BY checked_at DESC,id DESC LIMIT 20`,[auth.organizationId,policyId]);
    return{policy:result.rows[0],eligibilityHistory:eligibility.rows};
  });
}

function policyValues(input: Input) {
  const from=date(input.effectiveFrom,'Effective from',false) as string;
  const to=date(input.effectiveTo,'Effective to',true);
  assertDateRange(from,to);
  const coveragePercent=percent(input.coveragePercent,'Coverage percent');
  const coinsurancePercent=percent(input.coinsurancePercent,'Coinsurance percent');
  const copay=amount(input.copayAmount,'Copay',true);
  const deductible=amount(input.deductibleAmount,'Deductible',true);
  const annualLimit=amount(input.annualLimit,'Annual limit',true);
  const priority=input.priority===undefined?'primary':text(input.priority,'Policy priority',true,16);
  if(!['primary','secondary','tertiary'].includes(priority!))fail('Policy priority must be primary, secondary, or tertiary.');
  return{
    policyNumber:text(input.policyNumber,'Policy number',true,120),memberNumber:text(input.memberId??input.memberNumber,'Member ID',false,120),groupNumber:text(input.groupNumber,'Group number',false,120),
    planName:text(input.planName,'Plan name',false,180),subscriberName:text(input.subscriberName,'Subscriber name',false,180),subscriberRelationship:text(input.subscriberRelationship,'Subscriber relationship',false,80),
    validFrom:from,validTo:to,priority,coverageType:text(input.coverageType,'Coverage type',false,80),coveragePercent,copay,deductible,coinsurancePercent,annualLimit,
  };
}
const policyFieldKeys=['policyNumber','memberId','memberNumber','groupNumber','planName','subscriberName','subscriberRelationship','effectiveFrom','effectiveTo','priority','coverageType','coveragePercent','copayAmount','deductibleAmount','coinsurancePercent','annualLimit'];

export async function createPolicy(auth: AuthContext,input: Input) {
  allowed(input,['patientId','providerId',...policyFieldKeys]);
  const patientId=uuid(input.patientId,'Patient identifier');const providerId=uuid(input.providerId,'Provider identifier');const v=policyValues(input);
  return run(auth,async(client,actorId)=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${auth.organizationId}:${patientId}:${providerId}:${v.policyNumber}`]);
    const patient=await client.query(`SELECT id FROM hms.patients WHERE id=$1 AND organization_id=$2 FOR KEY SHARE`,[patientId,auth.organizationId]);
    if(!patient.rows[0])throw new NotFoundError('Patient was not found in this organization.');
    const provider=await client.query(`SELECT id FROM hms.payers WHERE id=$1 AND organization_id=$2 AND active FOR KEY SHARE`,[providerId,auth.organizationId]);
    if(!provider.rows[0])throw new ValidationError('An active Insurance provider in this organization is required.');
    const duplicate=await client.query(`SELECT id FROM hms.patient_coverages WHERE organization_id=$1 AND patient_id=$2 AND payer_id=$3 AND lower(policy_number)=lower($4) AND status='active' AND valid_from<=coalesce($6::date,'infinity'::date) AND coalesce(valid_to,'infinity'::date)>=$5::date LIMIT 1`,[auth.organizationId,patientId,providerId,v.policyNumber,v.validFrom,v.validTo]);
    if(duplicate.rows[0])throw new ConflictError('This patient already has an overlapping active policy with this provider and policy number.');
    const result=await client.query(`INSERT INTO hms.patient_coverages(organization_id,patient_id,payer_id,policy_number,member_number,group_number,plan_name,subscriber_name,subscriber_relationship,priority,coverage_type,valid_from,valid_to,coverage_percent,copay_amount,deductible_amount,coinsurance_percent,annual_limit,status,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'active',$19,$19) RETURNING *`,[auth.organizationId,patientId,providerId,v.policyNumber,v.memberNumber,v.groupNumber,v.planName,v.subscriberName,v.subscriberRelationship,v.priority,v.coverageType,v.validFrom,v.validTo,v.coveragePercent,v.copay,v.deductible,v.coinsurancePercent,v.annualLimit,actorId]);
    await record(client,auth,'insurance_policy.created','insurance_policy',result.rows[0].id,{patientId,newValues:{providerId,status:'active',priority:v.priority}});
    return result.rows[0];
  });
}

export async function updatePolicy(auth: AuthContext,policyInput: string,input: Input) {
  const policyId=uuid(policyInput,'Policy identifier');allowed(input,policyFieldKeys);
  if(!Object.keys(input).length)fail('Provide at least one policy field to update.');
  return run(auth,async(client,actorId)=>{
    const current=await client.query(`SELECT * FROM hms.patient_coverages WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,policyId]);
    if(!current.rows[0])throw new NotFoundError('Insurance policy was not found.');
    const row=current.rows[0];if(row.status==='cancelled'||row.status==='expired')throw new ConflictError('Cancelled or expired policies are historical and cannot be edited.');
    const used=await client.query(`SELECT 1 FROM hms.claims WHERE organization_id=$1 AND coverage_id=$2 LIMIT 1`,[auth.organizationId,policyId]);
    if(used.rows[0])throw new ConflictError('A policy referenced by a claim is historical and cannot be edited.');
    const merged:Input={
      policyNumber:input.policyNumber!==undefined?input.policyNumber:row.policy_number,memberNumber:input.memberId!==undefined?input.memberId:input.memberNumber!==undefined?input.memberNumber:row.member_number,groupNumber:input.groupNumber!==undefined?input.groupNumber:row.group_number,
      planName:input.planName!==undefined?input.planName:row.plan_name,subscriberName:input.subscriberName!==undefined?input.subscriberName:row.subscriber_name,subscriberRelationship:input.subscriberRelationship!==undefined?input.subscriberRelationship:row.subscriber_relationship,
      effectiveFrom:input.effectiveFrom!==undefined?input.effectiveFrom:dbDate(row.valid_from),effectiveTo:input.effectiveTo!==undefined?input.effectiveTo:dbDate(row.valid_to),
      priority:input.priority!==undefined?input.priority:row.priority,coverageType:input.coverageType!==undefined?input.coverageType:row.coverage_type,coveragePercent:input.coveragePercent!==undefined?input.coveragePercent:(row.coverage_percent===null?null:String(row.coverage_percent)),
      copayAmount:input.copayAmount!==undefined?input.copayAmount:(row.copay_amount===null?null:String(row.copay_amount)),deductibleAmount:input.deductibleAmount!==undefined?input.deductibleAmount:(row.deductible_amount===null?null:String(row.deductible_amount)),
      coinsurancePercent:input.coinsurancePercent!==undefined?input.coinsurancePercent:(row.coinsurance_percent===null?null:String(row.coinsurance_percent)),annualLimit:input.annualLimit!==undefined?input.annualLimit:(row.annual_limit===null?null:String(row.annual_limit)),
    };
    const v=policyValues(merged);
    await client.query("SELECT set_config('hms.insurance_workflow','policy_update',true)");
    const updated=await client.query(`UPDATE hms.patient_coverages SET policy_number=$3,member_number=$4,group_number=$5,plan_name=$6,subscriber_name=$7,subscriber_relationship=$8,priority=$9,coverage_type=$10,valid_from=$11,valid_to=$12,coverage_percent=$13,copay_amount=$14,deductible_amount=$15,coinsurance_percent=$16,annual_limit=$17,updated_by_user_id=$18 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,policyId,v.policyNumber,v.memberNumber,v.groupNumber,v.planName,v.subscriberName,v.subscriberRelationship,v.priority,v.coverageType,v.validFrom,v.validTo,v.coveragePercent,v.copay,v.deductible,v.coinsurancePercent,v.annualLimit,actorId]);
    await record(client,auth,'insurance_policy.updated','insurance_policy',policyId,{patientId:row.patient_id,oldValues:{priority:row.priority},newValues:{priority:v.priority}});
    return updated.rows[0];
  });
}

export async function policyAction(auth: AuthContext,policyInput: string,action:'activate'|'deactivate'|'cancel') {
  const policyId=uuid(policyInput,'Policy identifier');
  return run(auth,async(client,actorId)=>{
    const current=await client.query(`SELECT pc.*,py.active AS provider_active FROM hms.patient_coverages pc JOIN hms.payers py ON py.id=pc.payer_id AND py.organization_id=pc.organization_id WHERE pc.organization_id=$1 AND pc.id=$2 FOR UPDATE OF pc`,[auth.organizationId,policyId]);
    if(!current.rows[0])throw new NotFoundError('Insurance policy was not found.');
    const row=current.rows[0];let next:string;
    const todayResult=await client.query<{today:string}>('SELECT CURRENT_DATE::text AS today');
    const today=todayResult.rows[0].today;
    if(action==='activate'){
      if(!['inactive','active'].includes(row.status))throw new ConflictError('Only an inactive policy can be activated.');
      if(!row.provider_active)throw new ConflictError('A policy cannot be activated while its provider is inactive.');
      if(dbDate(row.valid_from)&&dbDate(row.valid_from)!>today)throw new ConflictError('A future-effective policy cannot be activated before its start date.');
      if(dbDate(row.valid_to)&&dbDate(row.valid_to)!<today)throw new ConflictError('An expired policy cannot be reactivated.');
      next='active';
    } else if(action==='deactivate') {
      if(row.status!=='active')throw new ConflictError('Only an active policy can be deactivated.');next='inactive';
    } else {
      if(!['active','inactive'].includes(row.status))throw new ConflictError('Only an active or inactive policy can be cancelled.');next='cancelled';
    }
    if(row.status===next)throw new ConflictError(`Policy is already ${next}.`);
    await client.query("SELECT set_config('hms.insurance_workflow',$1,true)",[action==='activate'?'policy_activate':action==='deactivate'?'policy_deactivate':'policy_cancel']);
    const updated=await client.query(`UPDATE hms.patient_coverages SET status=$3,updated_by_user_id=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,policyId,next,actorId]);
    await record(client,auth,`insurance_policy.${action==='activate'?'activated':action==='deactivate'?'inactivated':'cancelled'}`,'insurance_policy',policyId,{patientId:row.patient_id,oldValues:{status:row.status},newValues:{status:next}});
    return updated.rows[0];
  });
}

export async function listEligibility(auth: AuthContext,params: URLSearchParams) {
  const page=boundedPage(parsePage(params));
  return run(auth,async(client)=>{
    const values:unknown[]=[auth.organizationId];let where='ec.organization_id=$1';
    const policy=params.get('policyId');if(policy){values.push(uuid(policy,'Policy identifier'));where+=` AND ec.coverage_id=$${values.length}`;}
    const status=params.get('status');if(status&&eligibilityStatuses.has(status)){values.push(status);where+=` AND ec.status=$${values.length}`;}
    const total=await client.query(`SELECT count(*)::int AS total FROM hms.insurance_eligibility_checks ec WHERE ${where}`,values);
    values.push(page.limit,page.offset);
    const rows=await client.query(`SELECT ec.id,ec.organization_id,ec.coverage_id,ec.checked_at,ec.status,ec.source,ec.reference_number,ec.notes,ec.effective_from,ec.effective_to,ec.created_at,pc.patient_id,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,py.name AS provider_name FROM hms.insurance_eligibility_checks ec JOIN hms.patient_coverages pc ON pc.id=ec.coverage_id AND pc.organization_id=ec.organization_id JOIN hms.patients p ON p.id=pc.patient_id AND p.organization_id=pc.organization_id JOIN hms.payers py ON py.id=pc.payer_id AND py.organization_id=pc.organization_id WHERE ${where} ORDER BY ec.checked_at DESC,ec.id DESC LIMIT $${values.length-1} OFFSET $${values.length}`,values);
    return{items:rows.rows,total:total.rows[0].total,limit:page.limit,offset:page.offset};
  });
}

export async function createEligibility(auth: AuthContext,input: Input) {
  allowed(input,['policyId','status','checkedAt','source','referenceNumber','notes','effectiveFrom','effectiveTo']);
  const policyId=uuid(input.policyId,'Policy identifier');
  const status=text(input.status,'Eligibility status',true,20)!;
  if(!eligibilityStatuses.has(status))fail('Eligibility status must be unknown, pending, eligible, ineligible, or expired.');
  if(input.source!==undefined&&input.source!=='manual')fail('Eligibility source must be manual; live payer verification is not available.');
  const reference=text(input.referenceNumber,'Reference number',false,120);const notes=text(input.notes,'Eligibility notes',false,1000);
  const from=date(input.effectiveFrom,'Effective from',true);const to=date(input.effectiveTo,'Effective to',true);assertDateRange(from,to);
  let checkedAt:string|undefined;
  if(input.checkedAt!==undefined){if(typeof input.checkedAt!=='string'||Number.isNaN(Date.parse(input.checkedAt)))fail('Checked-at must be a valid ISO timestamp.');checkedAt=new Date(input.checkedAt).toISOString();}
  return run(auth,async(client,actorId)=>{
    const policy=await client.query(`SELECT id,patient_id,status,valid_from,valid_to FROM hms.patient_coverages WHERE organization_id=$1 AND id=$2 FOR KEY SHARE`,[auth.organizationId,policyId]);
    if(!policy.rows[0])throw new NotFoundError('Insurance policy was not found in this organization.');
    const row=policy.rows[0];
    const todayResult=await client.query<{today:string}>('SELECT CURRENT_DATE::text AS today');
    const today=todayResult.rows[0].today;
    if(status==='eligible'&&(row.status!=='active'||(dbDate(row.valid_from)&&dbDate(row.valid_from)!>today)||(dbDate(row.valid_to)&&dbDate(row.valid_to)!<today)))throw new ConflictError('An ineligible or out-of-date policy cannot be recorded as currently eligible.');
    const result=await client.query(`INSERT INTO hms.insurance_eligibility_checks(organization_id,coverage_id,checked_at,status,source,checked_by_user_id,reference_number,notes,effective_from,effective_to) VALUES($1,$2,coalesce($3::timestamptz,now()),$4,'manual',$5,$6,$7,$8,$9) RETURNING *`,[auth.organizationId,policyId,checkedAt??null,status,actorId,reference,notes,from,to]);
    await record(client,auth,'insurance_eligibility.created','insurance_eligibility',result.rows[0].id,{patientId:row.patient_id,newValues:{coverageId:policyId,status,source:'manual'}});
    return result.rows[0];
  });
}

export async function listClaims(auth: AuthContext,params: URLSearchParams) {
  const page=boundedPage(parsePage(params));
  return run(auth,async(client)=>{
    const values:unknown[]=[auth.organizationId];let where='cl.organization_id=$1';
    if(page.search){values.push('%'+page.search+'%');where+=` AND (cl.claim_number ILIKE $${values.length} OR p.medical_record_number ILIKE $${values.length} OR i.invoice_number ILIKE $${values.length} OR py.name ILIKE $${values.length})`;}
    const status=params.get('status');if(status){values.push(status);where+=` AND cl.status=$${values.length}`;}
    const total=await client.query(`SELECT count(*)::int AS total FROM hms.claims cl JOIN hms.patients p ON p.id=cl.patient_id AND p.organization_id=cl.organization_id LEFT JOIN hms.invoices i ON i.id=cl.invoice_id AND i.organization_id=cl.organization_id LEFT JOIN hms.patient_coverages pc ON pc.id=cl.coverage_id AND pc.organization_id=cl.organization_id LEFT JOIN hms.payers py ON py.id=pc.payer_id WHERE ${where}`,values);
    values.push(page.limit,page.offset);
    const rows=await client.query(`SELECT cl.id,cl.organization_id,cl.claim_number,cl.claim_date,cl.status,cl.claimed_amount::text,cl.submitted_amount::text,cl.approved_amount::text,cl.rejected_amount::text,cl.submitted_at,cl.responded_at,cl.created_at,cl.patient_id,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,cl.coverage_id,pc.policy_number,py.name AS provider_name,cl.invoice_id,i.invoice_number,i.currency,(SELECT count(*)::int FROM hms.insurance_claim_items ci WHERE ci.organization_id=cl.organization_id AND ci.claim_id=cl.id) AS item_count FROM hms.claims cl JOIN hms.patients p ON p.id=cl.patient_id AND p.organization_id=cl.organization_id LEFT JOIN hms.invoices i ON i.id=cl.invoice_id AND i.organization_id=cl.organization_id LEFT JOIN hms.patient_coverages pc ON pc.id=cl.coverage_id AND pc.organization_id=cl.organization_id LEFT JOIN hms.payers py ON py.id=pc.payer_id WHERE ${where} ORDER BY cl.claim_date DESC,cl.created_at DESC,cl.id LIMIT $${values.length-1} OFFSET $${values.length}`,values);
    return{items:rows.rows,total:total.rows[0].total,limit:page.limit,offset:page.offset};
  });
}

export async function getClaim(auth: AuthContext,claimInput:string) {
  const claimId=uuid(claimInput,'Claim identifier');
  return run(auth,async(client)=>{
    const result=await client.query(`SELECT cl.*,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,pc.policy_number,py.name AS provider_name,i.invoice_number,i.currency,i.total_amount::text AS invoice_total,i.paid_amount::text AS invoice_paid,i.balance_amount::text AS invoice_balance,i.status AS invoice_status FROM hms.claims cl JOIN hms.patients p ON p.id=cl.patient_id AND p.organization_id=cl.organization_id LEFT JOIN hms.patient_coverages pc ON pc.id=cl.coverage_id AND pc.organization_id=cl.organization_id LEFT JOIN hms.payers py ON py.id=pc.payer_id LEFT JOIN hms.invoices i ON i.id=cl.invoice_id AND i.organization_id=cl.organization_id WHERE cl.organization_id=$1 AND cl.id=$2`,[auth.organizationId,claimId]);
    if(!result.rows[0])throw new NotFoundError('Insurance claim was not found.');
    const items=await client.query(`SELECT id,invoice_id,invoice_item_id,encounter_charge_id,service_date,description,quantity::text,billed_amount::text,submitted_amount::text,approved_amount::text,patient_responsibility_amount::text,status FROM hms.insurance_claim_items WHERE organization_id=$1 AND claim_id=$2 ORDER BY created_at,id`,[auth.organizationId,claimId]);
    const history=await client.query(`SELECT action,occurred_at,reason FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='insurance_claim' AND entity_id=$2 ORDER BY occurred_at DESC LIMIT 50`,[auth.organizationId,claimId]);
    return{claim:result.rows[0],items:items.rows,history:history.rows};
  });
}

async function claimNumber(client:PoolClient,organizationId:string) {
  const seq=await client.query<{allocated:string}>(`INSERT INTO hms.insurance_number_sequences(organization_id,document_type,next_value) VALUES($1,'claim',2) ON CONFLICT(organization_id,document_type) DO UPDATE SET next_value=hms.insurance_number_sequences.next_value+1 RETURNING (next_value-1)::text AS allocated`,[organizationId]);
  const year=await client.query<{year:string}>('SELECT EXTRACT(YEAR FROM CURRENT_DATE)::int::text AS year');
  return `CLM-${year.rows[0].year}-${seq.rows[0].allocated.padStart(8,'0')}`;
}

export async function listClaimInvoices(auth:AuthContext,params:URLSearchParams) {
  const page=boundedPage(parsePage(params));
  return run(auth,async(client)=>{
    const values:unknown[]=[auth.organizationId];let where="i.organization_id=$1 AND i.status IN ('issued','partially_paid','paid') AND i.total_amount>0";
    if(page.search){values.push('%'+page.search+'%');where+=` AND (i.invoice_number ILIKE $${values.length} OR p.medical_record_number ILIKE $${values.length} OR concat_ws(' ',p.first_name,p.middle_name,p.last_name) ILIKE $${values.length})`;}
    const total=await client.query(`SELECT count(*)::int AS total FROM hms.invoices i JOIN hms.patients p ON p.id=i.patient_id AND p.organization_id=i.organization_id WHERE ${where}`,values);
    values.push(page.limit,page.offset);
    const rows=await client.query(`SELECT i.id AS invoice_id,i.invoice_number,i.patient_id,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,i.invoice_date,i.currency,i.total_amount::text,i.paid_amount::text,i.balance_amount::text,i.status,(SELECT count(*)::int FROM hms.invoice_items ii WHERE ii.organization_id=i.organization_id AND ii.invoice_id=i.id) AS item_count FROM hms.invoices i JOIN hms.patients p ON p.id=i.patient_id AND p.organization_id=i.organization_id WHERE ${where} ORDER BY i.invoice_date DESC,i.id LIMIT $${values.length-1} OFFSET $${values.length}`,values);
    return{items:rows.rows,total:total.rows[0].total,limit:page.limit,offset:page.offset};
  });
}

export async function createClaim(auth:AuthContext,input:Input) {
  allowed(input,['policyId','invoiceId','claimDate','notes']);
  const policyId=uuid(input.policyId,'Policy identifier');const invoiceId=uuid(input.invoiceId,'Invoice identifier');
  const claimDate=date(input.claimDate,'Claim date',true);const notes=text(input.notes,'Claim notes',false,2000);
  return run(auth,async(client,actorId)=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${auth.organizationId}:${policyId}:${invoiceId}`]);
    const policy=await client.query(`SELECT pc.id,pc.patient_id,pc.payer_id,pc.status,pc.valid_from,pc.valid_to,py.active AS provider_active FROM hms.patient_coverages pc JOIN hms.payers py ON py.id=pc.payer_id AND py.organization_id=pc.organization_id WHERE pc.organization_id=$1 AND pc.id=$2 FOR KEY SHARE OF pc,py`,[auth.organizationId,policyId]);
    if(!policy.rows[0])throw new NotFoundError('Insurance policy was not found in this organization.');
    const p=policy.rows[0];const todayResult=await client.query<{today:string}>('SELECT CURRENT_DATE::text AS today');const today=todayResult.rows[0].today;const effective=effectivePolicyStatus(p.status,dbDate(p.valid_from),dbDate(p.valid_to),today);
    if(effective!=='active'||!p.provider_active)throw new ConflictError('A current active policy and provider are required to create a claim.');
    const invoice=await client.query(`SELECT id,patient_id,encounter_id,invoice_number,currency,total_amount::text,status FROM hms.invoices WHERE organization_id=$1 AND id=$2 FOR KEY SHARE`,[auth.organizationId,invoiceId]);
    if(!invoice.rows[0])throw new NotFoundError('Billing invoice was not found in this organization.');
    const i=invoice.rows[0];if(i.patient_id!==p.patient_id)throw new ValidationError('The policy and Billing invoice must belong to the same patient.');
    if(!['issued','partially_paid','paid'].includes(i.status))throw new ConflictError('Only an issued Billing invoice can be claimed.');
    const items=await client.query(`SELECT ii.id,ii.encounter_charge_id,ii.description,ii.quantity::text,ii.line_total::text,coalesce(ec.created_at::date,i.invoice_date::date) AS service_date FROM hms.invoice_items ii LEFT JOIN hms.encounter_charges ec ON ec.id=ii.encounter_charge_id AND ec.organization_id=ii.organization_id WHERE ii.organization_id=$1 AND ii.invoice_id=$2 ORDER BY ii.created_at,ii.id FOR KEY SHARE OF ii`,[auth.organizationId,invoiceId]);
    if(!items.rows.length)throw new ConflictError('An invoice must contain at least one Billing item before it can be claimed.');
    const billed=items.rows.reduce((sum,item)=>sum+cents(item.line_total),BigInt(0));
    const invoiceCents=cents(i.total_amount);
    if(billed!==invoiceCents)throw new ConflictError('Invoice line totals do not match the finalized invoice total; resolve Billing before claiming.');
    const claimNo=await claimNumber(client,auth.organizationId);
    const claim=await client.query(`INSERT INTO hms.claims(organization_id,patient_id,encounter_id,coverage_id,invoice_id,claim_number,claim_date,status,claimed_amount,submitted_amount,notes,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$4,$5,$6,coalesce($7::date,CURRENT_DATE),'draft',$8,0,$9,$10,$10) RETURNING *`,[auth.organizationId,p.patient_id,i.encounter_id,policyId,invoiceId,claimNo,claimDate,i.total_amount,notes,actorId]);
    for(const item of items.rows){
      await client.query(`INSERT INTO hms.insurance_claim_items(organization_id,claim_id,invoice_id,invoice_item_id,encounter_charge_id,service_date,description,quantity,billed_amount,submitted_amount,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,'draft')`,[auth.organizationId,claim.rows[0].id,invoiceId,item.id,item.encounter_charge_id,item.service_date,item.description,item.quantity,item.line_total]);
    }
    await record(client,auth,'insurance.claim.created','insurance_claim',claim.rows[0].id,{patientId:p.patient_id,encounterId:i.encounter_id,newValues:{claimNumber:claimNo,status:'draft',invoiceId,claimedAmount:i.total_amount}});
    return{claim:claim.rows[0],items:items.rows.length};
  });
}

export async function updateClaimDraft(auth:AuthContext,claimInput:string,input:Input) {
  const claimId=uuid(claimInput,'Claim identifier');allowed(input,['notes']);
  const notes=text(input.notes,'Claim notes',false,2000);
  return run(auth,async(client)=>{
    const current=await client.query(`SELECT id,patient_id,encounter_id,status,notes FROM hms.claims WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,claimId]);
    if(!current.rows[0])throw new NotFoundError('Insurance claim was not found.');
    if(current.rows[0].status!=='draft')throw new ConflictError('Only draft claim notes can be updated.');
    await client.query("SELECT set_config('hms.insurance_workflow','claim_update_draft',true)");
    const result=await client.query(`UPDATE hms.claims SET notes=$3,updated_by_user_id=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,claimId,notes,await actorInternalId(client,auth)]);
    await record(client,auth,'insurance.claim.updated','insurance_claim',claimId,{patientId:current.rows[0].patient_id,encounterId:current.rows[0].encounter_id,newValues:{notesUpdated:true}});
    return result.rows[0];
  });
}

export async function claimAction(auth:AuthContext,claimInput:string,action:'submit'|'accept'|'approve'|'reject'|'cancel',input:Input) {
  const claimId=uuid(claimInput,'Claim identifier');
  const fields=action==='approve'?['approvedAmount']:action==='reject'||action==='cancel'?['reason']:[];allowed(input,fields);
  const approved=action==='approve'?amount(input.approvedAmount,'Approved amount') as string:null;
  const reason=action==='reject'||action==='cancel'?text(input.reason,'Reason',true,1000):null;
  return run(auth,async(client,actorId)=>{
    const current=await client.query(`SELECT * FROM hms.claims WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,claimId]);
    if(!current.rows[0])throw new NotFoundError('Insurance claim was not found.');
    const row=current.rows[0];let next:string;
    if(action==='submit'){
      if(row.status!=='draft')throw new ConflictError('Only a draft claim can be submitted.');
      const items=await client.query(`SELECT count(*)::int AS count FROM hms.insurance_claim_items WHERE organization_id=$1 AND claim_id=$2`,[auth.organizationId,claimId]);
      if(items.rows[0].count===0)throw new ConflictError('A claim needs at least one Billing invoice item before submission.');
      next='submitted';
    }else if(action==='accept'){
      if(row.status!=='submitted')throw new ConflictError('Only a submitted claim can be accepted.');next='accepted';
    }else if(action==='approve'){
      if(!['submitted','accepted'].includes(row.status))throw new ConflictError('Only a submitted or accepted claim can be approved.');
      if(cents(approved)>cents(row.claimed_amount))fail('Approved amount cannot exceed the claimed amount.');
      next=cents(approved)===cents(row.claimed_amount)?'approved':'partially_approved';
    }else if(action==='reject'){
      if(!['submitted','accepted'].includes(row.status))throw new ConflictError('Only a submitted or accepted claim can be rejected.');next='rejected';
    }else{
      if(row.status!=='draft')throw new ConflictError('Only a draft claim can be cancelled.');next='cancelled';
    }
    await client.query("SELECT set_config('hms.insurance_workflow',$1,true)",[`claim_${action}`]);
    let updated;
    if(action==='submit'){
      updated=await client.query(`UPDATE hms.claims SET status=$3,submitted_at=now(),submitted_by_user_id=$4,submitted_amount=claimed_amount,updated_by_user_id=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,claimId,next,actorId]);
      await client.query(`UPDATE hms.insurance_claim_items SET status='submitted' WHERE organization_id=$1 AND claim_id=$2`,[auth.organizationId,claimId]);
    }else if(action==='accept'){
      updated=await client.query(`UPDATE hms.claims SET status=$3,accepted_at=now(),accepted_by_user_id=$4,responded_at=now(),updated_by_user_id=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,claimId,next,actorId]);
      await client.query(`UPDATE hms.insurance_claim_items SET status='accepted' WHERE organization_id=$1 AND claim_id=$2`,[auth.organizationId,claimId]);
    }else if(action==='approve'){
      updated=await client.query(`UPDATE hms.claims SET status=$3,approved_amount=$4,rejected_amount=claimed_amount-$4,approved_at=now(),responded_at=now(),approved_by_user_id=$5,updated_by_user_id=$5 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,claimId,next,approved,actorId]);
      await client.query(`WITH ranked AS (SELECT id,billed_amount,submitted_amount,row_number() OVER(ORDER BY id) AS rn,count(*) OVER() AS cnt,round(submitted_amount*$3::numeric/nullif($4::numeric,0),2) AS proportional FROM hms.insurance_claim_items WHERE organization_id=$1 AND claim_id=$2), allocated AS (SELECT id,CASE WHEN rn=cnt THEN $3::numeric-coalesce(sum(proportional) FILTER(WHERE rn<cnt) OVER(),0) ELSE proportional END AS approved FROM ranked) UPDATE hms.insurance_claim_items ci SET approved_amount=a.approved,patient_responsibility_amount=ci.billed_amount-a.approved,status=$5 FROM allocated a WHERE ci.id=a.id`,[auth.organizationId,claimId,approved,row.claimed_amount,next]);
    }else if(action==='reject'){
      updated=await client.query(`UPDATE hms.claims SET status='rejected',approved_amount=0,rejected_amount=claimed_amount,responded_at=now(),rejection_reason=$3,rejected_by_user_id=$4,updated_by_user_id=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,claimId,reason,actorId]);
      await client.query(`UPDATE hms.insurance_claim_items SET approved_amount=0,patient_responsibility_amount=billed_amount,status='rejected' WHERE organization_id=$1 AND claim_id=$2`,[auth.organizationId,claimId]);
    }else{
      updated=await client.query(`UPDATE hms.claims SET status='cancelled',cancelled_at=now(),cancelled_by_user_id=$3,cancelled_reason=$4,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,claimId,actorId,reason]);
      await client.query(`UPDATE hms.insurance_claim_items SET status='cancelled' WHERE organization_id=$1 AND claim_id=$2`,[auth.organizationId,claimId]);
    }
    await record(client,auth,`insurance.claim.${action==='accept'?'accepted':action==='approve'?'approved':action==='reject'?'rejected':action==='cancel'?'cancelled':'submitted'}`,'insurance_claim',claimId,{patientId:row.patient_id,encounterId:row.encounter_id,oldValues:{status:row.status},newValues:{status:updated.rows[0].status,...(action==='approve'?{approvedAmount:approved}:{}),...(reason?{reason}: {})},reason:reason??undefined});
    return{claim:updated.rows[0]};
  });
}
