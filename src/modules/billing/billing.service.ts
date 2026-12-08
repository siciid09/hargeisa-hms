import { hospitalToday } from '@/lib/dates';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { paymentReceiptNumber, refundWithinAllocatedAmount } from './billing-money.mjs';
import type { AuthContext } from '@/lib/auth';
import { patientSearchSql } from '@/lib/search-sql';

type Input = Record<string, unknown>;
type Page = { limit: number; offset: number; search?: string; status?: string };
type Actor = { userId: string; staffId: string | null };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const currencyPattern = /^[A-Z]{3}$/;

function fail(message: string): never { throw new ValidationError(message); }
function id(value: unknown, label = 'identifier'): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) fail(`A valid ${label} is required.`);
  return value;
}
function text(value: unknown, label: string, max = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(`${label} is required and must be at most ${max} characters.`);
  return value.trim();
}
function optionalText(value: unknown, max = 500): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > max) fail('Text value exceeds the allowed length.');
  return value.trim() || null;
}
function money(value: unknown, label: string, { zero = true } = {}): string {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value) || (!zero && /^0+(?:\.0{1,2})?$/.test(value))) fail(`${label} must be a decimal string with at most two fractional digits.`);
  return value;
}
function quantity(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(value) || /^0+(?:\.0{1,3})?$/.test(value)) fail('Quantity must be a positive decimal string with at most three fractional digits.');
  return value;
}
function cents(value: unknown): bigint {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) fail('Stored monetary value has an invalid decimal representation.');
  return BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? '').padEnd(2, '0'));
}
function page(query: URLSearchParams): Page {
  const parsedLimit = Number(query.get('limit') ?? 25);
  const parsedOffset = Number(query.get('offset') ?? 0);
  return {
    limit: Number.isInteger(parsedLimit) ? Math.max(1, Math.min(100, parsedLimit)) : 25,
    offset: Number.isInteger(parsedOffset) ? Math.max(0, parsedOffset) : 0,
    search: query.get('search')?.trim().slice(0, 120) || undefined,
    status: query.get('status')?.trim().slice(0, 40) || undefined,
  };
}
function idem(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8 || value.length > 120 || !/^[A-Za-z0-9._:-]+$/.test(value)) fail('A valid Idempotency-Key is required.');
  return value;
}
function isoDate(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) fail(`${label} must be an ISO date.`);
  return value;
}
function currency(value: unknown): string {
  const code = typeof value === 'string' ? value.toUpperCase() : '';
  if (!currencyPattern.test(code)) fail('Currency must be a three-letter ISO currency code.');
  return code;
}

async function actor(client: PoolClient, auth: AuthContext): Promise<Actor> {
  const result = await client.query<{ user_id: string; staff_id: string | null }>(`
    SELECT u.id AS user_id, s.id AS staff_id
    FROM hms.app_users u LEFT JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2
    WHERE u.auth_user_id=$1 AND u.status='active' LIMIT 1
  `, [auth.userId, auth.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Authenticated Billing user is unavailable.');
  return { userId: result.rows[0].user_id, staffId: result.rows[0].staff_id };
}
async function hasBillingPermission(client: PoolClient, auth: AuthContext, code: string) {
  const result = await client.query(`
    SELECT 1
    FROM hms.app_users u
    JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2
    JOIN hms.user_roles ur ON ur.user_id=u.id AND ur.active
      AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now())
    JOIN hms.roles r ON r.id=ur.role_id AND r.active
      AND (r.organization_id=s.organization_id OR r.organization_id IS NULL)
    JOIN hms.role_permissions rp ON rp.role_id=r.id
    JOIN hms.permissions p ON p.id=rp.permission_id AND p.code=$3
    WHERE u.auth_user_id=$1 AND u.status='active' LIMIT 1
  `,[auth.userId,auth.organizationId,code]);
  return Boolean(result.rowCount);
}
async function audit(client: PoolClient, auth: AuthContext, event: { action: string; entityType: string; entityId: string; patientId?: string | null; encounterId?: string | null; oldValues?: unknown; newValues?: unknown; reason?: string }) {
  await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, ...event, patientId: event.patientId ?? undefined, encounterId: event.encounterId ?? undefined });
}
async function number(client: PoolClient, organizationId: string, kind: 'account' | 'invoice' | 'payment') {
  const result = await client.query<{ allocated: string }>(`
    INSERT INTO hms.billing_number_sequences (organization_id,document_type,next_value)
    VALUES ($1,$2,2)
    ON CONFLICT (organization_id,document_type)
    DO UPDATE SET next_value=hms.billing_number_sequences.next_value+1
    RETURNING (next_value-1)::text AS allocated
  `, [organizationId, kind]);
  return `${({ account: 'BA', invoice: 'INV', payment: 'PAY' } as const)[kind]}-${new Date().getUTCFullYear()}-${result.rows[0].allocated.padStart(8, '0')}`;
}
async function accountForPatient(client: PoolClient, auth: AuthContext, patientId: string) {
  const existing = await client.query(`SELECT * FROM hms.patient_accounts WHERE organization_id=$1 AND patient_id=$2 FOR UPDATE`, [auth.organizationId, patientId]);
  if (existing.rows[0]) return existing.rows[0];
  const patient = await client.query(`SELECT id FROM hms.patients WHERE id=$1 AND organization_id=$2`, [patientId, auth.organizationId]);
  if (!patient.rowCount) throw new NotFoundError('Patient was not found in this organization.');
  const accountNumber = await number(client, auth.organizationId, 'account');
  const inserted = await client.query(`
    INSERT INTO hms.patient_accounts (organization_id,patient_id,account_number,status,currency,metadata)
    VALUES ($1,$2,$3,'active','USD','{}'::jsonb) RETURNING *
  `, [auth.organizationId, patientId, accountNumber]);
  await audit(client, auth, { action: 'billing.account.created', entityType: 'patient_account', entityId: inserted.rows[0].id, patientId, newValues: { status: 'active', currency: 'USD' } });
  return inserted.rows[0];
}
async function ensurePatientEncounter(client: PoolClient, organizationId: string, patientId: string, encounterId: string | null) {
  const result = await client.query(`
    SELECT p.id, e.id AS encounter_id, e.facility_id
    FROM hms.patients p LEFT JOIN hms.encounters e ON e.id=$3 AND e.patient_id=p.id
      AND EXISTS (SELECT 1 FROM hms.facilities f WHERE f.id=e.facility_id AND f.organization_id=$1)
    WHERE p.id=$2 AND p.organization_id=$1
  `, [organizationId, patientId, encounterId]);
  if (!result.rows[0]) throw new NotFoundError('Patient was not found in this organization.');
  if (encounterId && !result.rows[0].encounter_id) throw new ValidationError('Encounter does not belong to this patient and organization.');
  return result.rows[0] as { id: string; encounter_id: string | null; facility_id: string | null };
}
async function setWorkflow(client: PoolClient, value: string) { await client.query(`SELECT set_config('hms.billing_workflow',$1,true)`, [value]); }
/** Payment methods (owner decision 7): Zaad and eDahab are named mobile-money options. */
export const PAYMENT_METHODS = ['cash', 'zaad', 'edahab', 'card', 'bank_transfer', 'mobile_money', 'other'];
export const MOBILE_MONEY_METHODS = ['zaad', 'edahab'];
function dbError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === '23505' || code === '23P01' || code === '40001' || code === '40P01') throw new ConflictError('The Billing change conflicts with current financial data. Refresh and try again.');
  if (code === '23503' || code === '23514' || code === '22003' || code === '22P02') throw new ValidationError('The Billing request does not satisfy financial or organization constraints.');
  throw error;
}
async function run<T>(auth: AuthContext, work: (client: PoolClient, staff: Actor) => Promise<T>) {
  try { return await transaction(async (client) => work(client, await actor(client, auth))); }
  catch (error) { return dbError(error); }
}

export function parsePage(query: URLSearchParams) { return page(query); }

export async function billingOverview(auth: AuthContext) {
  return run(auth, async (client) => {
    const result = await client.query(`
      SELECT i.currency, count(*) FILTER (WHERE i.status IN ('issued','partially_paid'))::int AS outstanding_invoices,
        coalesce(sum(i.balance_amount) FILTER (WHERE i.status IN ('issued','partially_paid')),0)::text AS outstanding_balance,
        count(*) FILTER (WHERE i.status='paid')::int AS paid_invoices,
        coalesce(sum(i.total_amount) FILTER (WHERE i.status IN ('issued','partially_paid','paid')),0)::text AS invoiced_total
      FROM hms.invoices i WHERE i.organization_id=$1 AND i.status IN ('issued','partially_paid','paid')
      GROUP BY i.currency ORDER BY i.currency
    `, [auth.organizationId]);
    const recent = await client.query(`SELECT i.id,i.invoice_number,i.patient_id,i.invoice_date,i.status,i.currency,i.total_amount,i.balance_amount,NULLIF(concat_ws(' ',pn.first_name,pn.middle_name,pn.last_name),'') AS patient_name,pn.medical_record_number FROM hms.invoices i LEFT JOIN hms.patients pn ON pn.id=i.patient_id AND pn.organization_id=i.organization_id WHERE i.organization_id=$1 ORDER BY i.invoice_date DESC,i.id DESC LIMIT 8`, [auth.organizationId]);
    // Overview tiles. "Today" is the Hargeisa day.
    const tiles = await client.query(`
      SELECT
        (SELECT coalesce(sum(amount),0)::text FROM hms.payments WHERE organization_id=$1 AND status='completed' AND currency='USD'
          AND paid_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Mogadishu') AT TIME ZONE 'Africa/Mogadishu') AS paid_today,
        (SELECT count(*)::int FROM hms.invoices WHERE organization_id=$1 AND status='draft') AS draft_invoices,
        (SELECT count(*)::int FROM hms.encounter_charges WHERE organization_id=$1 AND needs_price AND status<>'reversed') AS charges_without_price
    `, [auth.organizationId]);
    return { currencies: result.rows, recentInvoices: recent.rows, tiles: tiles.rows[0] };
  });
}

export async function listPatients(auth: AuthContext, query: URLSearchParams) {
  const p = page(query);
  return run(auth, async (client) => {
    const values: unknown[] = [auth.organizationId];
    let where = 'p.organization_id=$1';
    if (p.search) { values.push(`%${p.search}%`); where += ` AND (${patientSearchSql('p', `$${values.length}`)})`; }
    const count = await client.query(`SELECT count(*)::int AS total FROM hms.patients p WHERE ${where}`, values);
    values.push(p.limit, p.offset);
    const rows = await client.query(`
      SELECT p.id AS patient_id,p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,
        a.id AS account_id,a.account_number,a.status AS account_status,a.currency,
        coalesce((SELECT sum(i.balance_amount) FROM hms.invoices i WHERE i.organization_id=p.organization_id AND i.patient_id=p.id AND i.status IN ('issued','partially_paid')),0)::text AS balance
      FROM hms.patients p LEFT JOIN hms.patient_accounts a ON a.organization_id=p.organization_id AND a.patient_id=p.id
      WHERE ${where} ORDER BY p.last_name NULLS LAST,p.first_name,p.id LIMIT $${values.length-1} OFFSET $${values.length}
    `, values);
    return { items: rows.rows, total: count.rows[0].total, limit: p.limit, offset: p.offset };
  });
}

export async function createAccount(auth: AuthContext, input: Input) {
  const patientId = id(input.patientId, 'patient identifier');
  const curr = currency(input.currency ?? 'USD');
  return run(auth, async (client) => {
    await ensurePatientEncounter(client, auth.organizationId, patientId, null);
    const existing = await client.query(`SELECT * FROM hms.patient_accounts WHERE organization_id=$1 AND patient_id=$2`, [auth.organizationId, patientId]);
    if (existing.rows[0]) return existing.rows[0];
    const accountNumber = await number(client, auth.organizationId, 'account');
    const result = await client.query(`INSERT INTO hms.patient_accounts (organization_id,patient_id,account_number,status,currency,metadata) VALUES ($1,$2,$3,'active',$4,'{}'::jsonb) RETURNING *`, [auth.organizationId, patientId, accountNumber, curr]);
    await audit(client, auth, { action: 'billing.account.created', entityType: 'patient_account', entityId: result.rows[0].id, patientId, newValues: { status: 'active', currency: curr } });
    return result.rows[0];
  });
}

export async function accountDetail(auth: AuthContext, patientIdInput: string, query: URLSearchParams) {
  const patientId = id(patientIdInput, 'patient identifier'); const p = page(query);
  return run(auth, async (client) => {
    const patient = await ensurePatientEncounter(client, auth.organizationId, patientId, null);
    const account = await client.query(`SELECT * FROM hms.patient_accounts WHERE organization_id=$1 AND patient_id=$2`, [auth.organizationId, patientId]);
    const canReadInvoices = await hasBillingPermission(client,auth,'billing.invoices.read');
    const canReadCharges = await hasBillingPermission(client,auth,'billing.charges.read');
    const canReadPayments = await hasBillingPermission(client,auth,'billing.payments.read');
    const invoices = canReadInvoices ? await client.query(`SELECT id,invoice_number,invoice_date,due_date,currency,subtotal,discount_amount,tax_amount,total_amount,paid_amount,balance_amount,status FROM hms.invoices WHERE organization_id=$1 AND patient_id=$2 ORDER BY invoice_date DESC,id DESC LIMIT $3 OFFSET $4`, [auth.organizationId, patientId, p.limit, p.offset]) : { rows: [] };
    const charges = canReadCharges ? await client.query(`SELECT ec.id,ec.description,ec.source_type,ec.source_id,ec.quantity,ec.unit_price,ec.total_amount,ec.currency,ec.status,ec.created_at,c.code,c.name AS service_name,NULLIF(concat_ws(' ',pn.first_name,pn.middle_name,pn.last_name),'') AS patient_name,pn.medical_record_number FROM hms.encounter_charges ec JOIN hms.charge_catalog c ON c.id=ec.charge_id AND c.organization_id=ec.organization_id LEFT JOIN hms.patients pn ON pn.id=ec.patient_id AND pn.organization_id=ec.organization_id WHERE ec.organization_id=$1 AND ec.patient_id=$2 ORDER BY ec.created_at DESC,ec.id DESC LIMIT $3 OFFSET $4`, [auth.organizationId, patientId, p.limit, p.offset]) : { rows: [] };
    const payments = canReadPayments ? await client.query(`SELECT id,payment_number,payment_method,provider_reference,currency,amount,status,paid_at FROM hms.payments WHERE organization_id=$1 AND patient_id=$2 ORDER BY paid_at DESC,id DESC LIMIT $3 OFFSET $4`, [auth.organizationId, patientId, p.limit, p.offset]) : { rows: [] };
    const balance = await client.query(`SELECT currency,coalesce(sum(balance_amount),0)::text AS balance FROM hms.invoices WHERE organization_id=$1 AND patient_id=$2 AND status IN ('issued','partially_paid') GROUP BY currency ORDER BY currency`,[auth.organizationId,patientId]);
    return { patient, account: account.rows[0] ?? null, balanceByCurrency: balance.rows, invoices: invoices.rows, charges: charges.rows, payments: payments.rows };
  });
}

export async function updateAccount(auth: AuthContext, patientInput: string, input: Input) {
  const patientId = id(patientInput, 'patient identifier');
  const status = input.status;
  if (status !== 'active' && status !== 'on_hold' && status !== 'closed') fail('Account status must be active, on_hold, or closed.');
  return run(auth, async (client) => {
    const current = await client.query(`SELECT * FROM hms.patient_accounts WHERE organization_id=$1 AND patient_id=$2 FOR UPDATE`, [auth.organizationId, patientId]);
    if (!current.rows[0]) throw new NotFoundError('Billing account was not found.');
    if (current.rows[0].status === 'closed' && status !== 'closed') throw new ConflictError('A closed Billing account cannot be reactivated.');
    const updated = await client.query(`UPDATE hms.patient_accounts SET status=$3,updated_at=now() WHERE organization_id=$1 AND patient_id=$2 RETURNING *`, [auth.organizationId, patientId, status]);
    await audit(client, auth, { action: 'billing.account.status_changed', entityType: 'patient_account', entityId: current.rows[0].id, patientId, oldValues: { status: current.rows[0].status }, newValues: { status } });
    return updated.rows[0];
  });
}

export async function billingCandidates(auth: AuthContext, query: URLSearchParams) {
  const p = page(query);
  return run(auth, async (client) => {
    const services = await client.query(`SELECT id,code,name,category,default_price::text AS default_price FROM hms.charge_catalog WHERE organization_id=$1 AND active ORDER BY name LIMIT $2`, [auth.organizationId,p.limit]);
    const counts = await client.query(`
      SELECT 'completed_encounters' AS source,count(*)::int AS count FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id WHERE f.organization_id=$1 AND e.status='completed'
      UNION ALL SELECT 'completed_procedures',count(*)::int FROM hms.procedures pr JOIN hms.encounters e ON e.id=pr.encounter_id JOIN hms.facilities f ON f.id=e.facility_id WHERE f.organization_id=$1 AND pr.status='completed'
      UNION ALL SELECT 'completed_service_requests',count(*)::int FROM hms.service_requests sr JOIN hms.facilities f ON f.id=sr.facility_id WHERE f.organization_id=$1 AND sr.status='completed'
      UNION ALL SELECT 'completed_lab_items',count(*)::int FROM hms.lab_orders lo JOIN hms.lab_order_items li ON li.lab_order_id=lo.id WHERE lo.organization_id=$1 AND lo.status='completed' AND li.status='completed'
      UNION ALL SELECT 'verified_imaging_reports',count(*)::int FROM hms.imaging_reports ir WHERE ir.organization_id=$1 AND ir.status='verified'
      UNION ALL SELECT 'completed_dispenses',count(*)::int FROM hms.medication_dispenses md JOIN hms.patients p ON p.id=md.patient_id WHERE p.organization_id=$1 AND md.status='completed'
    `, [auth.organizationId]);
    return { services: services.rows, availableSourceCounts: counts.rows, automaticCharging: false };
  });
}

export async function listServices(auth: AuthContext, query: URLSearchParams) {
  const p = page(query);
  return run(auth, async (client) => {
    const values: unknown[] = [auth.organizationId]; let where = 'c.organization_id=$1';
    if (p.search) { values.push(`%${p.search}%`); where += ` AND (c.code ILIKE $${values.length} OR c.name ILIKE $${values.length} OR coalesce(c.category,'') ILIKE $${values.length})`; }
    const result = await client.query(`SELECT c.id,c.code,c.name,c.category,c.department_id,c.active,c.taxable,c.default_price::text AS default_price FROM hms.charge_catalog c WHERE ${where} ORDER BY c.name,c.id LIMIT ${p.limit} OFFSET ${p.offset}`, values);
    return { items: result.rows, limit: p.limit, offset: p.offset };
  });
}

export async function createService(auth: AuthContext, input: Input) {
  const code = text(input.code, 'Service code', 40).toUpperCase(); const name = text(input.name, 'Service name', 160);
  const category = optionalText(input.category, 80); const departmentId = input.departmentId ? id(input.departmentId, 'department identifier') : null;
  return run(auth, async (client) => {
    if (departmentId) {
      const dept = await client.query(`SELECT 1 FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id WHERE d.id=$1 AND f.organization_id=$2`, [departmentId, auth.organizationId]);
      if (!dept.rowCount) throw new ValidationError('Department does not belong to this organization.');
    }
    const result = await client.query(`INSERT INTO hms.charge_catalog (organization_id,code,name,category,department_id,default_price,taxable,active,metadata) VALUES ($1,$2,$3,$4,$5,0,false,true,'{}'::jsonb) RETURNING *`, [auth.organizationId, code, name, category, departmentId]);
    await audit(client, auth, { action: 'billing.service.created', entityType: 'charge_catalog', entityId: result.rows[0].id, newValues: { code, name, category, departmentId } });
    return result.rows[0];
  });
}

export async function updateService(auth: AuthContext, serviceInput: string, input: Input) {
  const serviceId = id(serviceInput, 'service identifier');
  const name = input.name === undefined ? undefined : text(input.name, 'Service name', 160);
  const active = input.active === undefined ? undefined : input.active;
  if (active !== undefined && typeof active !== 'boolean') fail('Active must be a boolean.');
  const category = input.category === undefined ? undefined : optionalText(input.category, 80);
  return run(auth, async (client) => {
    const current = await client.query(`SELECT * FROM hms.charge_catalog WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [auth.organizationId, serviceId]);
    if (!current.rows[0]) throw new NotFoundError('Billing service was not found.');
    const result = await client.query(`UPDATE hms.charge_catalog SET name=coalesce($3,name),category=CASE WHEN $4::boolean THEN $5 ELSE category END,active=coalesce($6,active) WHERE organization_id=$1 AND id=$2 RETURNING *`, [auth.organizationId,serviceId,name??null,category!==undefined,category??null,active??null]);
    await audit(client, auth, { action: 'billing.service.updated', entityType: 'charge_catalog', entityId: serviceId, oldValues: { name: current.rows[0].name, category: current.rows[0].category, active: current.rows[0].active }, newValues: { name: result.rows[0].name, category: result.rows[0].category, active: result.rows[0].active } });
    return result.rows[0];
  });
}

export async function listPricing(auth: AuthContext, query: URLSearchParams) {
  const p = page(query);
  return run(auth, async (client) => {
    const rows = await client.query(`SELECT pl.id AS price_list_id,pl.name,pl.currency,pl.effective_from,pl.effective_to,pl.active,pl.created_at,pli.id AS item_id,pli.charge_id,pli.price::text AS price,c.code,c.name AS service_name FROM hms.price_lists pl JOIN hms.price_list_items pli ON pli.price_list_id=pl.id AND pli.organization_id=pl.organization_id JOIN hms.charge_catalog c ON c.id=pli.charge_id AND c.organization_id=pl.organization_id WHERE pl.organization_id=$1 AND ($2::text IS NULL OR c.name ILIKE '%'||$2||'%' OR c.code ILIKE '%'||$2||'%') ORDER BY pl.effective_from DESC NULLS LAST,c.name LIMIT $3 OFFSET $4`, [auth.organizationId,p.search??null,p.limit,p.offset]);
    return { items: rows.rows, limit: p.limit, offset: p.offset };
  });
}

export async function createPrice(auth: AuthContext, input: Input) {
  const serviceId = id(input.serviceId, 'service identifier'); const price = money(input.price, 'Price'); const curr = currency(input.currency ?? 'USD');
  const starts = isoDate(input.effectiveFrom, 'Effective from'); const ends = input.effectiveTo ? isoDate(input.effectiveTo, 'Effective to') : null;
  if (ends && ends < starts) fail('Effective to cannot be earlier than effective from.');
  return run(auth, async (client) => {
    const service = await client.query(`SELECT id FROM hms.charge_catalog WHERE id=$1 AND organization_id=$2 AND active FOR SHARE`, [serviceId,auth.organizationId]);
    if (!service.rowCount) throw new NotFoundError('Active service was not found in this organization.');
    const listResult = await client.query(`INSERT INTO hms.price_lists (organization_id,name,currency,effective_from,effective_to,active) VALUES ($1,$2,$3,$4,$5,true) RETURNING *`, [auth.organizationId,text(input.name ?? 'Standard', 'Price list name', 120),curr,starts,ends]);
    const actorResult = await client.query(`SELECT id FROM hms.app_users WHERE auth_user_id=$1`, [auth.userId]);
    await client.query(`UPDATE hms.price_lists SET created_by_user_id=$2 WHERE id=$1`, [listResult.rows[0].id,actorResult.rows[0].id]);
    const item = await client.query(`INSERT INTO hms.price_list_items (organization_id,price_list_id,charge_id,price,created_by_user_id) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [auth.organizationId,listResult.rows[0].id,serviceId,price,actorResult.rows[0].id]);
    await audit(client,auth,{action:'billing.price.created',entityType:'price_list_item',entityId:item.rows[0].id,newValues:{serviceId,currency:curr,price,effectiveFrom:starts,effectiveTo:ends}});
    // Owner decision 5: waiting "needs price" charges for this service take the price now in effect.
    let priced = 0;
    if (cents(price) > BigInt(0) && starts <= hospitalToday() && (!ends || ends >= hospitalToday())) {
      await setWorkflow(client, 'price_charge');
      const updated = await client.query(`UPDATE hms.encounter_charges SET unit_price=$3::numeric,total_amount=round(quantity*$3::numeric,2),needs_price=false WHERE organization_id=$1 AND charge_id=$2 AND needs_price AND status='unbilled' AND currency=$4 RETURNING id`, [auth.organizationId,serviceId,price,curr]);
      priced = updated.rowCount ?? 0;
      if (priced) await audit(client,auth,{action:'billing.charges.priced',entityType:'charge_catalog',entityId:serviceId,newValues:{price,currency:curr,chargesPriced:priced}});
    }
    return { ...listResult.rows[0], price: item.rows[0].price, chargesPriced: priced };
  });
}

export async function endPrice(auth: AuthContext, listInput: string, input: Input) {
  const listId = id(listInput, 'price list identifier'); const effectiveTo = isoDate(input.effectiveTo, 'Effective to');
  return run(auth, async (client) => {
    const current = await client.query(`SELECT * FROM hms.price_lists WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,listId]);
    if (!current.rows[0]) throw new NotFoundError('Price list was not found.');
    if (!current.rows[0].active) throw new ConflictError('Price list is already inactive.');
    if (current.rows[0].effective_to && current.rows[0].effective_to < effectiveTo) throw new ConflictError('Historical pricing cannot be extended.');
    if (current.rows[0].effective_from && effectiveTo < current.rows[0].effective_from) fail('Effective-to date cannot be earlier than effective-from.');
    const updated = await client.query(`UPDATE hms.price_lists SET effective_to=$3 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,listId,effectiveTo]);
    const items = await client.query(`SELECT id,charge_id,price::text FROM hms.price_list_items WHERE organization_id=$1 AND price_list_id=$2 ORDER BY id`,[auth.organizationId,listId]);
    await audit(client,auth,{action:'billing.price.ended',entityType:'price_list',entityId:listId,oldValues:{effectiveTo:current.rows[0].effective_to},newValues:{effectiveTo,prices:items.rows}});
    return updated.rows[0];
  });
}

/** A blank description (forms send '') falls back to the service name. */
export function chargeDescription(description: unknown, serviceName: unknown): unknown {
  return typeof description === 'string' && description.trim() ? description : serviceName;
}

async function sourceBelongs(client: PoolClient, organizationId: string, sourceType: string, sourceId: string, patientId: string, encounterId: string | null) {
  const queries: Record<string, string> = {
    appointment: `SELECT a.patient_id,e.id AS encounter_id FROM hms.appointments a JOIN hms.encounters e ON e.appointment_id=a.id JOIN hms.facilities f ON f.id=a.facility_id WHERE a.id=$1 AND f.organization_id=$2 AND a.patient_id=$3 AND e.status='completed' AND ($4::uuid IS NULL OR e.id=$4)`,
    encounter: `SELECT e.patient_id,e.id AS encounter_id FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id WHERE e.id=$1 AND f.organization_id=$2 AND e.patient_id=$3 AND e.status='completed' AND ($4::uuid IS NULL OR e.id=$4)`,
    admission: `SELECT a.patient_id,a.encounter_id FROM hms.admissions a JOIN hms.encounters e ON e.id=a.encounter_id JOIN hms.facilities f ON f.id=e.facility_id WHERE a.id=$1 AND f.organization_id=$2 AND a.patient_id=$3 AND a.status IN ('admitted','discharged') AND ($4::uuid IS NULL OR a.encounter_id=$4)`,
    procedure: `SELECT pr.patient_id,pr.encounter_id FROM hms.procedures pr JOIN hms.encounters e ON e.id=pr.encounter_id JOIN hms.facilities f ON f.id=e.facility_id WHERE pr.id=$1 AND f.organization_id=$2 AND pr.patient_id=$3 AND pr.status='completed' AND ($4::uuid IS NULL OR pr.encounter_id=$4)`,
    service_request: `SELECT sr.patient_id,sr.encounter_id FROM hms.service_requests sr JOIN hms.facilities f ON f.id=sr.facility_id WHERE sr.id=$1 AND f.organization_id=$2 AND sr.patient_id=$3 AND sr.status='completed' AND ($4::uuid IS NULL OR sr.encounter_id=$4)`,
    pharmacy_dispense: `SELECT md.patient_id,md.encounter_id FROM hms.medication_dispenses md JOIN hms.patients p ON p.id=md.patient_id WHERE md.id=$1 AND p.organization_id=$2 AND md.patient_id=$3 AND md.status='completed' AND ($4::uuid IS NULL OR md.encounter_id=$4)`,
    lab_order_item: `SELECT lo.patient_id,lo.encounter_id FROM hms.lab_order_items li JOIN hms.lab_orders lo ON lo.id=li.lab_order_id JOIN hms.patients pt ON pt.id=lo.patient_id WHERE li.id=$1 AND pt.organization_id=$2 AND lo.patient_id=$3 AND lo.status IN ('completed','verified','final') AND li.status NOT IN ('cancelled','rejected') AND ($4::uuid IS NULL OR lo.encounter_id=$4)`,
    imaging_study: `SELECT io.patient_id,io.encounter_id FROM hms.imaging_studies ist JOIN hms.imaging_orders io ON io.id=ist.imaging_order_id WHERE ist.id=$1 AND io.organization_id=$2 AND io.patient_id=$3 AND io.status IN ('performed','completed') AND EXISTS (SELECT 1 FROM hms.imaging_reports ir WHERE ir.imaging_study_id=ist.id AND ir.organization_id=io.organization_id AND ir.status='verified') AND ($4::uuid IS NULL OR io.encounter_id=$4)`,
  };
  const sql = queries[sourceType]; if (!sql) fail('Unsupported Billing source type.');
  const result = await client.query(sql,[sourceId,organizationId,patientId,encounterId]);
  if (!result.rowCount) throw new ValidationError('Source event is incomplete, not billable, or does not match this patient and organization.');
  return result.rows[0] as { patient_id: string; encounter_id: string | null };
}

export async function listCharges(auth: AuthContext, query: URLSearchParams) {
  const p = page(query);
  return run(auth, async (client) => {
    const where=`ec.organization_id=$1 AND ($2::text IS NULL OR ec.status=$2) AND ($3::text IS NULL OR ec.description ILIKE '%'||$3||'%' OR c.name ILIKE '%'||$3||'%' OR ec.source_type ILIKE '%'||$3||'%' OR (pn.id IS NOT NULL AND ${patientSearchSql('pn', '$3')}))${query.get('noPrice')==='true'?" AND ec.needs_price AND ec.status<>'reversed'":''}`;
    const from=`hms.encounter_charges ec JOIN hms.charge_catalog c ON c.id=ec.charge_id AND c.organization_id=ec.organization_id LEFT JOIN hms.patients pn ON pn.id=ec.patient_id AND pn.organization_id=ec.organization_id`;
    const values=[auth.organizationId,p.status??null,p.search??null];
    const rows=await client.query(`SELECT ec.id,ec.patient_id,ec.encounter_id,ec.admission_id,ec.source_type,ec.source_id,ec.description,ec.quantity::text,ec.unit_price::text,ec.total_amount::text,ec.currency,ec.status,ec.needs_price,ec.created_at,c.code,c.name AS service_name,NULLIF(concat_ws(' ',pn.first_name,pn.middle_name,pn.last_name),'') AS patient_name,pn.medical_record_number,inv.status AS invoice_status,inv.invoice_number FROM ${from} LEFT JOIN hms.invoices inv ON inv.id=ec.reserved_invoice_id AND inv.organization_id=ec.organization_id WHERE ${where} ORDER BY ec.created_at DESC,ec.id DESC LIMIT $4 OFFSET $5`,[...values,p.limit,p.offset]);
    const total=await client.query(`SELECT count(*)::int AS total FROM ${from} WHERE ${where}`,values);
    return {items:rows.rows,total:total.rows[0].total,limit:p.limit,offset:p.offset};
  });
}

export async function createCharge(auth: AuthContext, input: Input, idempotencyKey: unknown) {
  const patientId=id(input.patientId,'patient identifier');const encounterId=input.encounterId?id(input.encounterId,'encounter identifier'):null;const admissionId=input.admissionId?id(input.admissionId,'admission identifier'):null;
  const serviceId=id(input.serviceId,'service identifier');const qty=quantity(input.quantity??'1');const key=idem(idempotencyKey);
  const sourceType=optionalText(input.sourceType,40);const sourceId=sourceType?id(input.sourceId,'source identifier'):null;if(!sourceType&&input.sourceId)fail('Source type and source identifier must be provided together.');
  return run(auth,async(client,staff)=>{
    const existing=await client.query(`SELECT * FROM hms.encounter_charges WHERE organization_id=$1 AND idempotency_key=$2`,[auth.organizationId,key]);if(existing.rows[0])return existing.rows[0];
    await ensurePatientEncounter(client,auth.organizationId,patientId,encounterId);
    if(admissionId){const admission=await client.query(`SELECT id FROM hms.admissions WHERE id=$1 AND patient_id=$2 AND encounter_id=$3 AND status='admitted'`,[admissionId,patientId,encounterId]);if(!admission.rowCount)fail('Admission does not match the patient and encounter in this organization.');}
    if(sourceType&&sourceId){const source=await sourceBelongs(client,auth.organizationId,sourceType,sourceId,patientId,encounterId);if(source.encounter_id&&!encounterId)fail('An encounter is required for this billable source.');}
    const acct=await client.query(`SELECT currency,status FROM hms.patient_accounts WHERE organization_id=$1 AND patient_id=$2`,[auth.organizationId,patientId]);const curr=acct.rows[0]?.currency??'USD';if(acct.rows[0]&&acct.rows[0].status!=='active')throw new ConflictError('Patient billing account is not active.');
    const service=await client.query(`SELECT c.id,c.name,pli.price::text AS unit_price FROM hms.charge_catalog c JOIN hms.price_list_items pli ON pli.charge_id=c.id AND pli.organization_id=c.organization_id JOIN hms.price_lists pl ON pl.id=pli.price_list_id AND pl.organization_id=c.organization_id WHERE c.id=$1 AND c.organization_id=$2 AND c.active AND pl.active AND pl.currency=$3 AND pl.effective_from<=CURRENT_DATE AND (pl.effective_to IS NULL OR pl.effective_to>=CURRENT_DATE) ORDER BY pl.effective_from DESC LIMIT 1`,[serviceId,auth.organizationId,curr]);if(!service.rows[0])throw new NotFoundError('No active effective price exists for this service and patient account currency.');
    const result=await client.query(`INSERT INTO hms.encounter_charges (organization_id,patient_id,encounter_id,admission_id,charge_id,source_type,source_id,description,quantity,unit_price,discount_amount,tax_amount,total_amount,currency,status,created_by,charged_by_user_id,charged_by_staff_id,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,0,round($9::numeric*$10::numeric,2),$11,'unbilled',$12,$12,$13,$14) RETURNING *`,[auth.organizationId,patientId,encounterId,admissionId,serviceId,sourceType,sourceId,text(chargeDescription(input.description,service.rows[0].name),'Charge description',250),qty,service.rows[0].unit_price,curr,staff.userId,staff.staffId,key]);
    await audit(client,auth,{action:'billing.charge.created',entityType:'encounter_charge',entityId:result.rows[0].id,patientId,encounterId,newValues:{serviceId,sourceType,sourceId,quantity:qty,amount:result.rows[0].total_amount,currency:curr}});
    return result.rows[0];
  });
}

export async function reverseCharge(auth: AuthContext, chargeInput: string, input: Input) {
  const chargeId=id(chargeInput,'charge identifier');const reason=text(input.reason,'Reversal reason',500);
  return run(auth,async(client,staff)=>{
    const result=await client.query(`SELECT * FROM hms.encounter_charges WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,chargeId]);const charge=result.rows[0];if(!charge)throw new NotFoundError('Charge was not found.');if(charge.status!=='unbilled')throw new ConflictError('Only an unbilled charge can be reversed.');
    await setWorkflow(client,'reverse_charge');const updated=await client.query(`UPDATE hms.encounter_charges SET status='reversed',reversed_at=now(),reversed_by_user_id=$3,reversal_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,chargeId,staff.userId,reason]);
    await audit(client,auth,{action:'billing.charge.reversed',entityType:'encounter_charge',entityId:chargeId,patientId:charge.patient_id,encounterId:charge.encounter_id,oldValues:{status:charge.status},newValues:{status:'reversed',reason},reason});return updated.rows[0];
  });
}

export async function listInvoices(auth: AuthContext, query: URLSearchParams) {
  const p=page(query);return run(auth,async(client)=>{const r=await client.query(`SELECT i.id,i.invoice_number,i.patient_id,i.patient_account_id,i.encounter_id,i.invoice_date,i.due_date,i.currency,i.subtotal::text,i.discount_amount::text,i.tax_amount::text,i.total_amount::text,i.paid_amount::text,i.balance_amount::text,i.status,i.notes,NULLIF(concat_ws(' ',pn.first_name,pn.middle_name,pn.last_name),'') AS patient_name,pn.medical_record_number FROM hms.invoices i LEFT JOIN hms.patients pn ON pn.id=i.patient_id AND pn.organization_id=i.organization_id WHERE i.organization_id=$1 AND ($2::text IS NULL OR i.status=$2) AND ($3::text IS NULL OR i.invoice_number ILIKE '%'||$3||'%' OR i.notes ILIKE '%'||$3||'%' OR (pn.id IS NOT NULL AND ${patientSearchSql('pn', '$3')})) ORDER BY i.invoice_date DESC,i.id DESC LIMIT $4 OFFSET $5`,[auth.organizationId,p.status??null,p.search??null,p.limit,p.offset]);const c=await client.query(`SELECT count(*)::int AS total FROM hms.invoices i LEFT JOIN hms.patients pn ON pn.id=i.patient_id AND pn.organization_id=i.organization_id WHERE i.organization_id=$1 AND ($2::text IS NULL OR i.status=$2) AND ($3::text IS NULL OR i.invoice_number ILIKE '%'||$3||'%' OR i.notes ILIKE '%'||$3||'%' OR (pn.id IS NOT NULL AND ${patientSearchSql('pn', '$3')}))`,[auth.organizationId,p.status??null,p.search??null]);return{items:r.rows,total:c.rows[0].total,limit:p.limit,offset:p.offset};});
}

export async function createInvoice(auth: AuthContext,input:Input,idempotencyKey:unknown) {
  const patientId=id(input.patientId,'patient identifier');const encounterId=input.encounterId?id(input.encounterId,'encounter identifier'):null;const due=input.dueDate?isoDate(input.dueDate,'Due date'):null;const note=optionalText(input.notes,1000);const key=idem(idempotencyKey);
  return run(auth,async(client,staff)=>{const old=await client.query(`SELECT * FROM hms.invoices WHERE organization_id=$1 AND idempotency_key=$2`,[auth.organizationId,key]);if(old.rows[0])return old.rows[0];const scope=await ensurePatientEncounter(client,auth.organizationId,patientId,encounterId);const account=await accountForPatient(client,auth,patientId);if(account.status!=='active')throw new ConflictError('Patient billing account is not active.');const no=await number(client,auth.organizationId,'invoice');const result=await client.query(`INSERT INTO hms.invoices (organization_id,facility_id,patient_id,encounter_id,patient_account_id,invoice_number,invoice_date,due_date,currency,subtotal,discount_amount,tax_amount,total_amount,paid_amount,balance_amount,status,created_by,idempotency_key,notes,metadata) VALUES ($1,$2,$3,$4,$5,$6,CURRENT_DATE,$7,$8,0,0,0,0,0,0,'draft',$9,$10,$11,'{}'::jsonb) RETURNING *`,[auth.organizationId,scope.facility_id,patientId,encounterId,account.id,no,due,account.currency,staff.userId,key,note]);await audit(client,auth,{action:'billing.invoice.created',entityType:'invoice',entityId:result.rows[0].id,patientId,encounterId,newValues:{invoiceNumber:no,status:'draft',currency:account.currency}});return result.rows[0];});
}

export async function invoiceDetail(auth: AuthContext, invoiceInput: string) {
  const invoiceId = id(invoiceInput, 'invoice identifier');
  return run(auth, async (client) => {
    const invoice = await client.query(`SELECT * FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [auth.organizationId,invoiceId]);
    if (!invoice.rows[0]) throw new NotFoundError('Invoice was not found.');
    const items = await client.query(`SELECT * FROM hms.invoice_items WHERE organization_id=$1 AND invoice_id=$2 ORDER BY id`, [auth.organizationId,invoiceId]);
    const canReadDiscounts = await hasBillingPermission(client,auth,'billing.discounts.read');
    const canReadPayments = await hasBillingPermission(client,auth,'billing.payments.read');
    const discounts = canReadDiscounts
      ? await client.query(`SELECT id,discount_type,requested_value::text,calculated_amount::text,reason,status,created_at,approved_at FROM hms.billing_discounts WHERE organization_id=$1 AND invoice_id=$2 ORDER BY created_at DESC`, [auth.organizationId,invoiceId])
      : { rows: [] };
    const allocations = canReadPayments
      ? await client.query(`SELECT a.id,a.amount::text,a.allocated_at,p.payment_number,p.payment_method,p.paid_at,p.status AS payment_status FROM hms.payment_allocations a JOIN hms.payments p ON p.id=a.payment_id AND p.organization_id=a.organization_id WHERE a.organization_id=$1 AND a.invoice_id=$2 ORDER BY a.allocated_at`, [auth.organizationId,invoiceId])
      : { rows: [] };
    return { invoice: invoice.rows[0], items: items.rows, discounts: discounts.rows, allocations: allocations.rows };
  });
}
export async function addInvoiceItem(auth:AuthContext,invoiceInput:string,input:Input) {const invoiceId=id(invoiceInput,'invoice identifier');const chargeId=id(input.chargeId,'charge identifier');return run(auth,async(client,staff)=>{const invoice=await client.query(`SELECT * FROM hms.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,invoiceId]);if(!invoice.rows[0])throw new NotFoundError('Invoice was not found.');if(invoice.rows[0].status!=='draft')throw new ConflictError('Only draft invoices can be edited.');const charge=await client.query(`SELECT * FROM hms.encounter_charges WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,chargeId]);if(!charge.rows[0])throw new NotFoundError('Charge was not found.');if(charge.rows[0].status!=='unbilled')throw new ConflictError('Charge is already reserved, invoiced, or reversed.');if(charge.rows[0].needs_price)throw new ConflictError('This charge has no price yet. Set the service price in Billing → Pricing first.');if(charge.rows[0].patient_id!==invoice.rows[0].patient_id||charge.rows[0].currency!==invoice.rows[0].currency)fail('Charge patient and currency must match invoice.');await setWorkflow(client,'reserve_charge');await client.query(`UPDATE hms.encounter_charges SET status='reserved',reserved_invoice_id=$3 WHERE organization_id=$1 AND id=$2`,[auth.organizationId,chargeId,invoiceId]);const item=await client.query(`INSERT INTO hms.invoice_items (organization_id,invoice_id,encounter_charge_id,charge_id,description,quantity,unit_price,discount_amount,tax_amount,line_total,created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,round($6::numeric*$7::numeric-$8::numeric+$9::numeric,2),$10) RETURNING *`,[auth.organizationId,invoiceId,chargeId,charge.rows[0].charge_id,charge.rows[0].description,charge.rows[0].quantity,charge.rows[0].unit_price,charge.rows[0].discount_amount,charge.rows[0].tax_amount,staff.userId]);await recalculateDraft(client,auth.organizationId,invoiceId);await audit(client,auth,{action:'billing.invoice.item_added',entityType:'invoice_item',entityId:item.rows[0].id,patientId:invoice.rows[0].patient_id,encounterId:invoice.rows[0].encounter_id,newValues:{chargeId,lineTotal:item.rows[0].line_total}});return item.rows[0];});}

async function recalculateDraft(client:PoolClient,organizationId:string,invoiceId:string) {await client.query(`UPDATE hms.invoices i SET subtotal=x.subtotal,total_amount=x.subtotal-i.discount_amount+x.tax,paid_amount=0,balance_amount=x.subtotal-i.discount_amount+x.tax FROM (SELECT coalesce(sum(line_total),0)::numeric(14,2) subtotal,coalesce(sum(tax_amount),0)::numeric(14,2) tax FROM hms.invoice_items WHERE organization_id=$1 AND invoice_id=$2) x WHERE i.organization_id=$1 AND i.id=$2 AND i.status='draft'`,[organizationId,invoiceId]);}

export async function removeInvoiceItem(auth:AuthContext,itemInput:string) {const itemId=id(itemInput,'invoice item identifier');return run(auth,async(client)=>{const item=await client.query(`SELECT ii.*,i.patient_id,i.encounter_id,i.status AS invoice_status FROM hms.invoice_items ii JOIN hms.invoices i ON i.id=ii.invoice_id AND i.organization_id=ii.organization_id WHERE ii.organization_id=$1 AND ii.id=$2 FOR UPDATE OF i`,[auth.organizationId,itemId]);if(!item.rows[0])throw new NotFoundError('Invoice item was not found.');if(item.rows[0].invoice_status!=='draft')throw new ConflictError('Issued invoice items are immutable.');await client.query(`DELETE FROM hms.invoice_items WHERE organization_id=$1 AND id=$2`,[auth.organizationId,itemId]);if(item.rows[0].encounter_charge_id){await setWorkflow(client,'release_charge');await client.query(`UPDATE hms.encounter_charges SET status='unbilled',reserved_invoice_id=NULL WHERE organization_id=$1 AND id=$2 AND status='reserved' AND reserved_invoice_id=$3`,[auth.organizationId,item.rows[0].encounter_charge_id,item.rows[0].invoice_id]);}await recalculateDraft(client,auth.organizationId,item.rows[0].invoice_id);await audit(client,auth,{action:'billing.invoice.item_removed',entityType:'invoice_item',entityId:itemId,patientId:item.rows[0].patient_id,encounterId:item.rows[0].encounter_id,oldValues:{chargeId:item.rows[0].encounter_charge_id}});return{removed:true};});}

export async function invoiceAction(auth:AuthContext,invoiceInput:string,action:string,input:Input) {const invoiceId=id(invoiceInput,'invoice identifier');if(!['issue','cancel','void','correct'].includes(action))fail('Unsupported invoice action.');const reason=action==='issue'?null:text(input.reason,`${action} reason`,500);return run(auth,async(client,staff)=>{const result=await client.query(`SELECT * FROM hms.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,invoiceId]);const invoice=result.rows[0];if(!invoice)throw new NotFoundError('Invoice was not found.');if(action==='issue'){if(invoice.status!=='draft')throw new ConflictError('Only a draft invoice can be issued.');const count=await client.query(`SELECT count(*)::int AS n FROM hms.invoice_items WHERE organization_id=$1 AND invoice_id=$2`,[auth.organizationId,invoiceId]);if(!count.rows[0].n||cents(invoice.total_amount)<=BigInt(0))fail('An invoice must contain a positive total before issue.');await setWorkflow(client,'issue_invoice');const updated=await client.query(`UPDATE hms.invoices SET status='issued',finalized_by=$3,finalized_at=now(),issued_by_user_id=$3 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,invoiceId,staff.userId]);await setWorkflow(client,'issue_invoice');await client.query(`UPDATE hms.encounter_charges SET status='invoiced' WHERE organization_id=$1 AND reserved_invoice_id=$2 AND status='reserved'`,[auth.organizationId,invoiceId]);await audit(client,auth,{action:'billing.invoice.issued',entityType:'invoice',entityId:invoiceId,patientId:invoice.patient_id,encounterId:invoice.encounter_id,newValues:{status:'issued',invoiceNumber:invoice.invoice_number,total:invoice.total_amount,currency:invoice.currency}});return updated.rows[0];}
  if(action==='cancel'){if(invoice.status!=='draft')throw new ConflictError('Only a draft invoice can be cancelled.');await setWorkflow(client,'cancel_invoice');const updated=await client.query(`UPDATE hms.invoices SET status='cancelled',cancelled_at=now(),cancelled_by_user_id=$3,cancellation_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,invoiceId,staff.userId,reason]);await setWorkflow(client,'release_charge');await client.query(`UPDATE hms.encounter_charges SET status='unbilled',reserved_invoice_id=NULL WHERE organization_id=$1 AND reserved_invoice_id=$2 AND status='reserved'`,[auth.organizationId,invoiceId]);await audit(client,auth,{action:'billing.invoice.cancelled',entityType:'invoice',entityId:invoiceId,patientId:invoice.patient_id,encounterId:invoice.encounter_id,oldValues:{status:'draft'},newValues:{status:'cancelled'},reason:reason!});return updated.rows[0];}
  if(!['issued','partially_paid'].includes(invoice.status))throw new ConflictError('Only an issued invoice can be voided or corrected.');const paid=await client.query(`SELECT coalesce(sum(amount),0)::numeric(14,2) AS allocated FROM hms.payment_allocations WHERE organization_id=$1 AND invoice_id=$2`,[auth.organizationId,invoiceId]);if(cents(paid.rows[0].allocated)>BigInt(0)||cents(invoice.paid_amount)>BigInt(0))throw new ConflictError('An invoice with allocated payment cannot be voided or corrected; use a refund/credit process.');
  if(action==='void'){await setWorkflow(client,'void_invoice');const updated=await client.query(`UPDATE hms.invoices SET status='void',cancelled_at=now(),cancelled_by_user_id=$3,cancellation_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,invoiceId,staff.userId,reason]);await setWorkflow(client,'release_charge');await client.query(`UPDATE hms.encounter_charges SET status='unbilled',reserved_invoice_id=NULL WHERE organization_id=$1 AND reserved_invoice_id=$2 AND status='invoiced'`,[auth.organizationId,invoiceId]);await audit(client,auth,{action:'billing.invoice.voided',entityType:'invoice',entityId:invoiceId,patientId:invoice.patient_id,encounterId:invoice.encounter_id,oldValues:{status:invoice.status},newValues:{status:'void'},reason:reason!});return updated.rows[0];}
  if(action==='correct'){const newNumber=await number(client,auth.organizationId,'invoice');await setWorkflow(client,'correct_invoice');const updated=await client.query(`UPDATE hms.invoices SET status='void',cancelled_at=now(),cancelled_by_user_id=$3,cancellation_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,invoiceId,staff.userId,reason]);const draft=await client.query(`INSERT INTO hms.invoices (organization_id,facility_id,patient_id,encounter_id,patient_account_id,invoice_number,invoice_date,due_date,currency,subtotal,discount_amount,tax_amount,total_amount,paid_amount,balance_amount,status,created_by,idempotency_key,notes,metadata,corrects_invoice_id) VALUES ($1,$2,$3,$4,$5,$6,CURRENT_DATE,$7,$8,0,0,0,0,0,0,'draft',$9,$10,$11,'{}'::jsonb,$12) RETURNING *`,[auth.organizationId,invoice.facility_id,invoice.patient_id,invoice.encounter_id,invoice.patient_account_id,newNumber,invoice.due_date,invoice.currency,staff.userId,`correct:${invoiceId}:${randomUUID()}`,invoice.notes,invoiceId]);const oldItems=await client.query(`SELECT * FROM hms.invoice_items WHERE organization_id=$1 AND invoice_id=$2 ORDER BY id`,[auth.organizationId,invoiceId]);for(const oldItem of oldItems.rows){await client.query(`INSERT INTO hms.invoice_items (organization_id,invoice_id,encounter_charge_id,charge_id,description,quantity,unit_price,discount_amount,tax_amount,line_total,created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,[auth.organizationId,draft.rows[0].id,oldItem.encounter_charge_id,oldItem.charge_id,oldItem.description,oldItem.quantity,oldItem.unit_price,oldItem.discount_amount,oldItem.tax_amount,oldItem.line_total,staff.userId]);if(oldItem.encounter_charge_id){await setWorkflow(client,'correct_invoice');await client.query(`UPDATE hms.encounter_charges SET status='reserved',reserved_invoice_id=$3 WHERE organization_id=$1 AND id=$2`,[auth.organizationId,oldItem.encounter_charge_id,draft.rows[0].id]);}}
  await recalculateDraft(client,auth.organizationId,draft.rows[0].id);await audit(client,auth,{action:'billing.invoice.corrected',entityType:'invoice',entityId:invoiceId,patientId:invoice.patient_id,encounterId:invoice.encounter_id,oldValues:{status:invoice.status},newValues:{status:'void',replacementInvoiceId:draft.rows[0].id,replacementInvoiceNumber:newNumber},reason:reason!});return{voided:updated.rows[0],replacement:draft.rows[0]};}
  throw new ValidationError('Unsupported invoice action.');});}

export async function listPayments(auth:AuthContext,query:URLSearchParams) {
  const p=page(query);
  const paymentMethod=query.get('paymentMethod')?.trim()||null;
  if(paymentMethod&&!['cash','card','bank_transfer','mobile_money','other'].includes(paymentMethod))fail('Unsupported payment method filter.');
  if(p.status&&!['completed','reversed'].includes(p.status))fail('Unsupported payment status filter.');
  const fromDate=query.get('fromDate')?isoDate(query.get('fromDate'),'Start date'):null;
  const toDate=query.get('toDate')?isoDate(query.get('toDate'),'End date'):null;
  if(fromDate&&toDate&&fromDate>toDate)fail('Start date must be on or before end date.');
  return run(auth,async(client)=>{
    const rows=await client.query(`
      SELECT p.id,p.patient_id,p.invoice_id,p.payment_number,
        p.payment_method,p.provider_reference,p.currency,p.amount::text,p.status,p.paid_at,
        pt.medical_record_number,concat_ws(' ',pt.first_name,pt.middle_name,pt.last_name) AS patient_name,
        pa.account_number,coalesce(a.allocated,0)::text AS allocated,
        greatest(p.amount-coalesce(a.allocated,0),0)::text AS unapplied_amount,
        count(*) over()::int AS total
      FROM hms.payments p
      JOIN hms.patients pt ON pt.id=p.patient_id AND pt.organization_id=p.organization_id
      LEFT JOIN hms.patient_accounts pa ON pa.organization_id=p.organization_id AND pa.patient_id=p.patient_id AND pa.currency=p.currency
      LEFT JOIN LATERAL (SELECT sum(x.amount) AS allocated FROM hms.payment_allocations x WHERE x.organization_id=p.organization_id AND x.payment_id=p.id) a ON true
      WHERE p.organization_id=$1 AND ($2::text IS NULL OR p.status=$2)
        AND ($3::text IS NULL OR p.payment_number ILIKE '%'||$3||'%' OR coalesce(p.provider_reference,'') ILIKE '%'||$3||'%' OR ${patientSearchSql('pt', '$3')})
        AND ($4::text IS NULL OR p.payment_method=$4)
        AND ($5::date IS NULL OR p.paid_at >= $5::date)
        AND ($6::date IS NULL OR p.paid_at < ($6::date + interval '1 day'))
      ORDER BY p.paid_at DESC,p.id DESC LIMIT $7 OFFSET $8
    `,[auth.organizationId,p.status??null,p.search??null,paymentMethod,fromDate,toDate,p.limit,p.offset]);
    const paymentItems=rows.rows.map((row)=>({...row,receipt_number:paymentReceiptNumber(row.payment_number)}));
    const metrics=await client.query(`
      WITH allocated AS (
        SELECT organization_id,payment_id,sum(amount) amount FROM hms.payment_allocations WHERE organization_id=$1 GROUP BY organization_id,payment_id
      ), payment_totals AS (
        SELECT p.currency,count(*) FILTER (WHERE p.status='completed' AND p.paid_at>=date_trunc('day',now()))::int AS today_count,
          coalesce(sum(p.amount) FILTER (WHERE p.status='completed' AND p.paid_at>=date_trunc('day',now())),0)::text AS today_amount,
          coalesce(sum(p.amount) FILTER (WHERE p.status='completed'),0)::text AS completed_amount,
          coalesce(sum(greatest(p.amount-coalesce(a.amount,0),0)) FILTER (WHERE p.status='completed'),0)::text AS unapplied_amount
        FROM hms.payments p LEFT JOIN allocated a ON a.organization_id=p.organization_id AND a.payment_id=p.id
        WHERE p.organization_id=$1 GROUP BY p.currency
      ), refund_totals AS (
        SELECT p.currency,coalesce(sum(r.amount) FILTER (WHERE r.status='processed'),0)::text AS refunded_amount
        FROM hms.refunds r JOIN hms.payments p ON p.organization_id=r.organization_id AND p.id=r.payment_id
        WHERE r.organization_id=$1 GROUP BY p.currency
      )
      SELECT pt.*,coalesce(rt.refunded_amount,'0.00') AS refunded_amount
      FROM payment_totals pt LEFT JOIN refund_totals rt USING(currency) ORDER BY pt.currency
    `,[auth.organizationId]);
    return{items:paymentItems,limit:p.limit,offset:p.offset,total:Number(rows.rows[0]?.total??0),metrics:metrics.rows};
  });
}

export async function paymentReceipt(auth:AuthContext,paymentInput:string) {
  const paymentId=id(paymentInput,'payment identifier');
  return run(auth,async(client)=>{
    const payment=await client.query(`
      SELECT p.id,p.organization_id,p.patient_id,p.invoice_id,p.payment_number,'RCT-'||p.payment_number AS receipt_number,
        p.payment_method,p.provider_reference,p.currency,p.amount::text,p.status,p.paid_at,p.reversed_at,p.reversal_reason,
        concat_ws(' ',pt.first_name,pt.middle_name,pt.last_name) AS patient_name,pt.medical_record_number,
        pa.account_number,coalesce(nullif(btrim(s.display_name),''),nullif(btrim(concat_ws(' ',s.first_name,s.last_name)),''),'Staff') AS received_by_name
      FROM hms.payments p
      JOIN hms.patients pt ON pt.id=p.patient_id AND pt.organization_id=p.organization_id
      LEFT JOIN hms.patient_accounts pa ON pa.organization_id=p.organization_id AND pa.patient_id=p.patient_id AND pa.currency=p.currency
      LEFT JOIN hms.staff s ON s.user_id=p.received_by_user_id AND s.organization_id=p.organization_id
      WHERE p.organization_id=$1 AND p.id=$2
    `,[auth.organizationId,paymentId]);
    if(!payment.rows[0])throw new NotFoundError('Payment receipt was not found.');
    // Reprints are marked COPY (BILLING-PROPOSAL.md 2.6): count earlier prints of this receipt.
    const prints=await client.query(`SELECT count(*)::int AS n FROM hms.audit_logs WHERE organization_id=$1 AND action='billing.payment.receipt.generated' AND entity_id::text=$2`,[auth.organizationId,paymentId]);
    const extra=await client.query(`SELECT o.name AS hospital_name,
        (SELECT coalesce(sum(i.balance_amount),0)::text FROM hms.invoices i WHERE i.organization_id=$1 AND i.patient_id=$2 AND i.status IN ('issued','partially_paid')) AS invoices_balance,
        (SELECT coalesce(sum(ec.total_amount),0)::text FROM hms.encounter_charges ec WHERE ec.organization_id=$1 AND ec.patient_id=$2 AND ec.status IN ('unbilled','reserved')) AS unbilled_balance
      FROM hms.organizations o WHERE o.id=$1`,[auth.organizationId,payment.rows[0].patient_id]);
    const items=await client.query(`SELECT ii.description,ii.quantity::text,ii.line_total::text,i.invoice_number FROM hms.payment_allocations a JOIN hms.invoices i ON i.id=a.invoice_id AND i.organization_id=a.organization_id JOIN hms.invoice_items ii ON ii.invoice_id=i.id AND ii.organization_id=i.organization_id WHERE a.organization_id=$1 AND a.payment_id=$2 ORDER BY i.invoice_number,ii.description`,[auth.organizationId,paymentId]);
    const receipt={...payment.rows[0],receipt_number:paymentReceiptNumber(payment.rows[0].payment_number),hospital_name:extra.rows[0]?.hospital_name??'',
      balance_left:(Number(extra.rows[0]?.invoices_balance??0)+Number(extra.rows[0]?.unbilled_balance??0)).toFixed(2),print_number:Number(prints.rows[0]?.n??0)+1,is_copy:Number(prints.rows[0]?.n??0)>0,items:items.rows};
    await audit(client,auth,{action:'billing.payment.receipt.generated',entityType:'payment_receipt',entityId:paymentId,patientId:receipt.patient_id,newValues:{receiptNumber:receipt.receipt_number,paymentNumber:receipt.payment_number}});
    const allocations=await client.query(`SELECT a.amount::text,i.invoice_number,i.currency FROM hms.payment_allocations a JOIN hms.invoices i ON i.id=a.invoice_id AND i.organization_id=a.organization_id WHERE a.organization_id=$1 AND a.payment_id=$2 ORDER BY a.allocated_at`,[auth.organizationId,paymentId]);
    const refunds=await client.query(`SELECT id,amount::text,reason,status,requested_at,approved_at,processed_at FROM hms.refunds WHERE organization_id=$1 AND payment_id=$2 ORDER BY requested_at`,[auth.organizationId,paymentId]);
    return{payment:receipt,allocations:allocations.rows,refunds:refunds.rows};
  });
}

export async function listRefunds(auth:AuthContext,query:URLSearchParams) {
  const p=page(query);
  return run(auth,async(client)=>{
    const result=await client.query(`
      SELECT r.id,r.payment_id,r.patient_id,r.invoice_id,r.amount::text,r.reason,r.status,r.requested_at,r.approved_at,r.processed_at,
        p.payment_number,p.currency,concat_ws(' ',pt.first_name,pt.middle_name,pt.last_name) AS patient_name
      FROM hms.refunds r
      JOIN hms.payments p ON p.organization_id=r.organization_id AND p.id=r.payment_id
      JOIN hms.patients pt ON pt.organization_id=r.organization_id AND pt.id=r.patient_id
      WHERE r.organization_id=$1 AND ($2::text IS NULL OR r.status=$2)
      ORDER BY r.requested_at DESC,r.id DESC LIMIT $3 OFFSET $4
    `,[auth.organizationId,p.status??null,p.limit,p.offset]);
    return{items:result.rows,limit:p.limit,offset:p.offset};
  });
}

export async function createPayment(auth:AuthContext,input:Input,idempotencyKey:unknown) {const patientId=id(input.patientId,'patient identifier');const curr=currency(input.currency??'USD');const method=text(input.paymentMethod,'Payment method',30);if(!PAYMENT_METHODS.includes(method))fail('Unsupported payment method.');const provider=optionalText(input.providerReference,120);
  // Zaad / eDahab (owner decision 7, phase 1): the transaction ID is required and may be used once.
  if(MOBILE_MONEY_METHODS.includes(method)&&(!provider||provider.trim().length<4))fail(`Enter the ${method==='zaad'?'Zaad':'eDahab'} transaction ID from the SMS confirmation.`);
  // SLSH accepted (owner decision 6): the amount handed over in SLSH is converted at today's rate; the payment is recorded in the account currency.
  const tenderCurrency=input.tenderCurrency===undefined||input.tenderCurrency===null||input.tenderCurrency===''?curr:currency(input.tenderCurrency);
  const key=idem(idempotencyKey);return run(auth,async(client,staff)=>{const existing=await client.query(`SELECT * FROM hms.payments WHERE organization_id=$1 AND idempotency_key=$2`,[auth.organizationId,key]);if(existing.rows[0])return existing.rows[0];
  if(provider){const reused=await client.query(`SELECT payment_number FROM hms.payments WHERE organization_id=$1 AND payment_method=$2 AND lower(btrim(provider_reference))=lower(btrim($3)) LIMIT 1`,[auth.organizationId,method,provider]);if(reused.rows[0])throw new ConflictError(`This transaction ID was already used on receipt ${paymentReceiptNumber(reused.rows[0].payment_number)}.`);}
  let amount:string;let tendered:Record<string,unknown>|null=null;
  if(tenderCurrency===curr){amount=money(input.amount,'Payment amount',{zero:false});}
  else{if(curr!=='USD'||tenderCurrency!=='SLS')fail('Only SLSH can be converted, into USD.');const slsh=money(input.tenderAmount??input.amount,'Amount in SLSH',{zero:false});const rate=await client.query(`SELECT rate::text,rate_date::text FROM hms.exchange_rates WHERE organization_id=$1 AND base_currency='USD' AND quote_currency='SLS' AND rate_date=(now() AT TIME ZONE 'Africa/Mogadishu')::date`,[auth.organizationId]);if(!rate.rows[0])throw new ConflictError("Today's USD to SLSH rate is not set yet. Ask the finance manager to set it.");amount=(Math.round(Number(slsh)/Number(rate.rows[0].rate)*100)/100).toFixed(2);if(!(Number(amount)>0))fail('The SLSH amount is too small.');tendered={currency:'SLS',amount:slsh,rate:rate.rows[0].rate,rateDate:rate.rows[0].rate_date};}const scope=await ensurePatientEncounter(client,auth.organizationId,patientId,null);const account=await accountForPatient(client,auth,patientId);if(account.status!=='active')throw new ConflictError('Patient billing account is not active.');if(account.currency!==curr)fail('Payment currency must match patient account currency.');const invoiceId=input.invoiceId?id(input.invoiceId,'invoice identifier'):null;if(invoiceId){const inv=await client.query(`SELECT id FROM hms.invoices WHERE organization_id=$1 AND id=$2 AND patient_id=$3`,[auth.organizationId,invoiceId,patientId]);if(!inv.rowCount)fail('Invoice does not belong to this patient and organization.');}const no=await number(client,auth.organizationId,'payment');const result=await client.query(`INSERT INTO hms.payments (organization_id,facility_id,patient_id,invoice_id,payment_number,payment_method,provider_reference,currency,amount,status,received_by_user_id,created_by_user_id,paid_at,idempotency_key,metadata) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'completed',$10,$10,now(),$11,$12::jsonb) RETURNING *`,[auth.organizationId,scope.facility_id,patientId,invoiceId,no,method,provider,curr,amount,staff.userId,key,JSON.stringify(tendered?{tendered}:{})]);await audit(client,auth,{action:'billing.payment.created',entityType:'payment',entityId:result.rows[0].id,patientId,newValues:{paymentNumber:no,amount,currency:curr,method,tendered}});return result.rows[0];});}

export async function allocatePayment(auth: AuthContext, paymentInput: string, input: Input, idempotencyKey: unknown) {
  const paymentId = id(paymentInput, 'payment identifier');
  const invoiceId = id(input.invoiceId, 'invoice identifier');
  const amount = money(input.amount, 'Allocation amount', { zero: false });
  const key = idem(idempotencyKey);
  return run(auth, async (client, staff) => {
    const p = await client.query(`SELECT * FROM hms.payments WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [auth.organizationId, paymentId]);
    if (!p.rows[0]) throw new NotFoundError('Payment was not found.');
    const existing = await client.query(`SELECT * FROM hms.payment_allocations WHERE organization_id=$1 AND payment_id=$2 AND idempotency_key=$3`, [auth.organizationId, paymentId, key]);
    if (existing.rows[0]) {
      if (existing.rows[0].invoice_id !== invoiceId || cents(existing.rows[0].amount) !== cents(amount)) throw new ConflictError('Idempotency key was already used for a different allocation.');
      return { allocation: existing.rows[0], replayed: true };
    }
    if (p.rows[0].status !== 'completed') throw new ConflictError('Only a completed payment can be allocated.');
    const i = await client.query(`SELECT * FROM hms.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [auth.organizationId, invoiceId]);
    if (!i.rows[0]) throw new NotFoundError('Invoice was not found.');
    if (p.rows[0].patient_id !== i.rows[0].patient_id || p.rows[0].currency !== i.rows[0].currency) fail('Payment and invoice patient/currency must match.');
    if (!['issued','partially_paid'].includes(i.rows[0].status)) throw new ConflictError('Payments can only be allocated to issued invoices.');
    const used = await client.query(`SELECT coalesce(sum(amount),0)::numeric(14,2) AS allocated FROM hms.payment_allocations WHERE organization_id=$1 AND payment_id=$2`, [auth.organizationId, paymentId]);
    if (cents(used.rows[0].allocated) + cents(amount) > cents(p.rows[0].amount)) throw new ConflictError('Allocation exceeds available payment funds.');
    if (cents(amount) > cents(i.rows[0].balance_amount)) throw new ConflictError('Allocation exceeds invoice balance.');
    await setWorkflow(client, 'allocate_payment');
    const allocation = await client.query(`INSERT INTO hms.payment_allocations (organization_id,payment_id,invoice_id,amount,idempotency_key,created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [auth.organizationId,paymentId,invoiceId,amount,key,staff.userId]);
    const updated = await client.query(`UPDATE hms.invoices SET paid_amount=paid_amount+$3,balance_amount=balance_amount-$3,status=CASE WHEN balance_amount-$3=0 THEN 'paid' ELSE 'partially_paid' END WHERE organization_id=$1 AND id=$2 RETURNING *`, [auth.organizationId,invoiceId,amount]);
    await audit(client,auth,{action:'billing.payment.allocated',entityType:'payment_allocation',entityId:allocation.rows[0].id,patientId:i.rows[0].patient_id,encounterId:i.rows[0].encounter_id,newValues:{paymentId,invoiceId,amount,invoiceStatus:updated.rows[0].status}});
    return { allocation: allocation.rows[0], invoice: updated.rows[0], replayed: false };
  });
}
export async function reversePayment(auth:AuthContext,paymentInput:string,input:Input) {const paymentId=id(paymentInput,'payment identifier');const reason=text(input.reason,'Reversal reason',500);return run(auth,async(client,staff)=>{const p=await client.query(`SELECT * FROM hms.payments WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,paymentId]);if(!p.rows[0])throw new NotFoundError('Payment was not found.');if(p.rows[0].status!=='completed')throw new ConflictError('Payment is already reversed.');const totals=await client.query(`SELECT coalesce(sum(amount),0)::numeric(14,2) allocated FROM hms.payment_allocations WHERE organization_id=$1 AND payment_id=$2`,[auth.organizationId,paymentId]);if(cents(totals.rows[0].allocated)>BigInt(0))throw new ConflictError('Allocated payments must be refunded through the refund workflow, not reversed.');await setWorkflow(client,'reverse_payment');const result=await client.query(`UPDATE hms.payments SET status='reversed',reversed_at=now(),reversed_by_user_id=$3,reversal_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,paymentId,staff.userId,reason]);await audit(client,auth,{action:'billing.payment.reversed',entityType:'payment',entityId:paymentId,patientId:p.rows[0].patient_id,oldValues:{status:'completed'},newValues:{status:'reversed'},reason});return result.rows[0];});}

export async function requestRefund(auth: AuthContext, paymentInput: string, input: Input, idempotencyKey: unknown) {
  const paymentId = id(paymentInput, 'payment identifier');
  const invoiceId = id(input.invoiceId, 'invoice identifier');
  const amount = money(input.amount, 'Refund amount', { zero: false });
  const reason = text(input.reason, 'Refund reason', 500);
  const key = idem(idempotencyKey);
  return run(auth, async (client, staff) => {
    const p = await client.query(`SELECT * FROM hms.payments WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [auth.organizationId, paymentId]);
    if (!p.rows[0]) throw new NotFoundError('Payment was not found.');
    if (p.rows[0].status !== 'completed') throw new ConflictError('Only completed payments can be refunded.');
    const existing = await client.query(`SELECT * FROM hms.refunds WHERE organization_id=$1 AND idempotency_key=$2`, [auth.organizationId, key]);
    if (existing.rows[0]) return existing.rows[0];
    const invoice = await client.query(`SELECT id,patient_id FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [auth.organizationId, invoiceId]);
    if (!invoice.rows[0] || invoice.rows[0].patient_id !== p.rows[0].patient_id) fail('Refund invoice must belong to the payment patient and organization.');
    const allocated = await client.query(`SELECT coalesce(sum(amount),0)::numeric(14,2) AS total FROM hms.payment_allocations WHERE organization_id=$1 AND payment_id=$2 AND invoice_id=$3`, [auth.organizationId, paymentId, invoiceId]);
    const reserved = await client.query(`SELECT coalesce(sum(amount),0)::numeric(14,2) AS total FROM hms.refunds WHERE organization_id=$1 AND payment_id=$2 AND invoice_id=$3 AND status IN ('requested','approved','processed')`, [auth.organizationId, paymentId, invoiceId]);
    if (!refundWithinAllocatedAmount(cents(allocated.rows[0].total),cents(reserved.rows[0].total),cents(amount))) throw new ConflictError('Refund exceeds the payment amount allocated to this invoice.');
    const result = await client.query(`INSERT INTO hms.refunds (organization_id,payment_id,patient_id,invoice_id,amount,reason,status,requested_by,requested_at,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,'requested',$7,now(),$8) RETURNING *`, [auth.organizationId, paymentId, p.rows[0].patient_id, invoiceId, amount, reason, staff.userId, key]);
    await audit(client, auth, { action: 'billing.refund.requested', entityType: 'refund', entityId: result.rows[0].id, patientId: p.rows[0].patient_id, newValues: { amount, reason, status: 'requested', invoiceId } });
    return result.rows[0];
  });
}

export async function refundAction(auth: AuthContext, refundInput: string, action: string, input: Input) {
  const refundId = id(refundInput, 'refund identifier');
  if (!['approve','reject','process'].includes(action)) fail('Unsupported refund action.');
  const reason = action === 'reject' ? text(input.reason, 'Rejection reason', 500) : null;
  return run(auth, async (client, staff) => {
    const r = await client.query(`SELECT * FROM hms.refunds WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [auth.organizationId, refundId]);
    const refund = r.rows[0];
    if (!refund) throw new NotFoundError('Refund was not found.');
    const payment = await client.query(`SELECT id,status FROM hms.payments WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [auth.organizationId, refund.payment_id]);
    if (!payment.rows[0] || payment.rows[0].status !== 'completed') throw new ConflictError('Refund payment is no longer refundable.');
    if (action === 'approve') {
      if (refund.status !== 'requested') throw new ConflictError('Only requested refunds can be approved.');
      await setWorkflow(client, 'approve_refund');
      const result = await client.query(`UPDATE hms.refunds SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2 RETURNING *`, [auth.organizationId, refundId, staff.userId]);
      await audit(client, auth, { action: 'billing.refund.approved', entityType: 'refund', entityId: refundId, patientId: refund.patient_id, newValues: { status: 'approved' } });
      return result.rows[0];
    }
    if (action === 'reject') {
      if (refund.status !== 'requested') throw new ConflictError('Only requested refunds can be rejected.');
      await setWorkflow(client, 'reject_refund');
      const result = await client.query(`UPDATE hms.refunds SET status='rejected',rejected_by_user_id=$3,rejected_at=now(),rejection_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`, [auth.organizationId, refundId, staff.userId, reason]);
      await audit(client, auth, { action: 'billing.refund.rejected', entityType: 'refund', entityId: refundId, patientId: refund.patient_id, newValues: { status: 'rejected' }, reason: reason! });
      return result.rows[0];
    }
    if (refund.status !== 'approved') throw new ConflictError('Only approved refunds can be processed.');
    if (!refund.invoice_id) throw new ConflictError('Refund must be linked to an allocated invoice.');
    const invoice = await client.query(`SELECT * FROM hms.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [auth.organizationId, refund.invoice_id]);
    if (!invoice.rows[0] || invoice.rows[0].patient_id !== refund.patient_id) throw new ConflictError('Refund invoice is unavailable for this patient.');
    if (cents(invoice.rows[0].paid_amount) < cents(refund.amount)) throw new ConflictError('Refund would exceed the invoice amount paid.');
    await setWorkflow(client, 'process_refund');
    const updated = await client.query(`UPDATE hms.refunds SET status='processed',processed_by=$3,processed_at=now() WHERE organization_id=$1 AND id=$2 RETURNING *`, [auth.organizationId, refundId, staff.userId]);
    await setWorkflow(client, 'process_refund');
    await client.query(`UPDATE hms.invoices SET paid_amount=paid_amount-$3,balance_amount=balance_amount+$3,status=CASE WHEN paid_amount-$3=0 THEN 'issued' ELSE 'partially_paid' END WHERE organization_id=$1 AND id=$2`, [auth.organizationId, refund.invoice_id, refund.amount]);
    await audit(client, auth, { action: 'billing.refund.processed', entityType: 'refund', entityId: refundId, patientId: refund.patient_id, newValues: { status: 'processed', amount: refund.amount, invoiceId: refund.invoice_id } });
    return updated.rows[0];
  });
}
export async function requestDiscount(auth:AuthContext,invoiceInput:string,input:Input,idempotencyKey:unknown) {const invoiceId=id(invoiceInput,'invoice identifier');const type=text(input.discountType,'Discount type',20);if(!['amount','percent'].includes(type))fail('Discount type must be amount or percent.');const value=money(input.value,'Discount value',{zero:false});const reason=text(input.reason,'Discount reason',500);const key=idem(idempotencyKey);return run(auth,async(client)=>{const invoice=await client.query(`SELECT * FROM hms.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[auth.organizationId,invoiceId]);if(!invoice.rows[0])throw new NotFoundError('Invoice was not found.');if(invoice.rows[0].status!=='draft')throw new ConflictError('Discounts can only be requested for draft invoices.');const result=await client.query(`INSERT INTO hms.billing_discounts (organization_id,invoice_id,discount_type,requested_value,reason,idempotency_key,requested_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,(SELECT id FROM hms.app_users WHERE auth_user_id=$7)) RETURNING *`,[auth.organizationId,invoiceId,type,value,reason,key,auth.userId]);await audit(client,auth,{action:'billing.discount.requested',entityType:'billing_discount',entityId:result.rows[0].id,patientId:invoice.rows[0].patient_id,newValues:{type,value,reason,status:'requested'}});return result.rows[0];});}

export async function discountAction(auth:AuthContext,discountInput:string,action:string,input:Input) {const discountId=id(discountInput,'discount identifier');if(!['approve','reject'].includes(action))fail('Unsupported discount action.');const reason=action==='reject'?text(input.reason,'Rejection reason',500):null;return run(auth,async(client)=>{const d=await client.query(`SELECT d.*,i.status AS invoice_status,i.subtotal,i.discount_amount,i.tax_amount,i.id AS inv_id,i.patient_id,i.encounter_id FROM hms.billing_discounts d JOIN hms.invoices i ON i.id=d.invoice_id AND i.organization_id=d.organization_id WHERE d.organization_id=$1 AND d.id=$2 FOR UPDATE OF d,i`,[auth.organizationId,discountId]);const discount=d.rows[0];if(!discount)throw new NotFoundError('Discount request was not found.');if(discount.status!=='requested')throw new ConflictError('Discount request was already decided.');if(discount.invoice_status!=='draft')throw new ConflictError('Discount invoice is no longer a draft.');if(action==='reject'){await setWorkflow(client,'reject_discount');const result=await client.query(`UPDATE hms.billing_discounts SET status='rejected',rejected_by_user_id=(SELECT id FROM hms.app_users WHERE auth_user_id=$3),rejected_at=now(),rejection_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,discountId,auth.userId,reason]);await audit(client,auth,{action:'billing.discount.rejected',entityType:'billing_discount',entityId:discountId,patientId:discount.patient_id,newValues:{status:'rejected'},reason:reason!});return result.rows[0];}const calculated=discount.discount_type==='percent'?await client.query(`SELECT round($1::numeric*$2::numeric/100,2)::text AS amount`,[discount.subtotal,discount.requested_value]):{rows:[{amount:String(discount.requested_value)}]};if(cents(calculated.rows[0].amount)>cents(discount.subtotal)-cents(discount.discount_amount))fail('Discount cannot exceed the remaining invoice subtotal.');await setWorkflow(client,'approve_discount');const result=await client.query(`UPDATE hms.billing_discounts SET status='approved',calculated_amount=$3,approved_by_user_id=(SELECT id FROM hms.app_users WHERE auth_user_id=$4),approved_at=now() WHERE organization_id=$1 AND id=$2 RETURNING *`,[auth.organizationId,discountId,calculated.rows[0].amount,auth.userId]);await client.query(`UPDATE hms.invoices SET discount_amount=discount_amount+$3,total_amount=total_amount-$3,balance_amount=total_amount-$3 WHERE organization_id=$1 AND id=$2`,[auth.organizationId,discount.invoice_id,calculated.rows[0].amount]);await audit(client,auth,{action:'billing.discount.approved',entityType:'billing_discount',entityId:discountId,patientId:discount.patient_id,encounterId:discount.encounter_id,newValues:{status:'approved',amount:calculated.rows[0].amount}});return result.rows[0];});}

export async function billingReports(auth:AuthContext) {return run(auth,async(client)=>{const byStatus=await client.query(`SELECT currency,status,count(*)::int AS count,coalesce(sum(total_amount),0)::text AS total,coalesce(sum(balance_amount),0)::text AS balance FROM hms.invoices WHERE organization_id=$1 GROUP BY currency,status ORDER BY currency,status`,[auth.organizationId]);const payments=await client.query(`SELECT currency,status,count(*)::int AS count,coalesce(sum(amount),0)::text AS total FROM hms.payments WHERE organization_id=$1 GROUP BY currency,status ORDER BY currency,status`,[auth.organizationId]);const charges=await client.query(`SELECT currency,status,count(*)::int AS count,coalesce(sum(total_amount),0)::text AS total FROM hms.encounter_charges WHERE organization_id=$1 GROUP BY currency,status ORDER BY currency,status`,[auth.organizationId]);return{invoices:byStatus.rows,payments:payments.rows,charges:charges.rows};});}

export async function billingOutstandingAnalytics(auth:AuthContext) {return run(auth,async(client)=>{const result=await client.query(`SELECT currency,count(*)::text AS invoice_count,coalesce(sum(balance_amount),0)::numeric(18,2)::text AS balance FROM hms.invoices WHERE organization_id=$1 AND balance_amount>0 AND status IN ('issued','partially_paid') GROUP BY currency ORDER BY currency`,[auth.organizationId]);return result.rows;});}

