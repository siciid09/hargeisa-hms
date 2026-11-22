// One clear patient bill (BILLING-PROPOSAL.md 2.5, owner decisions 2026-11-22).
//   GET  /api/v1/billing/patients/{patientId}/bill       billing.read
//        totals (charged, paid, owed, credit), unpaid charges grouped by visit / stay, open
//        invoices and the payment history with receipt numbers.
//   POST /api/v1/billing/patients/{patientId}/collect    billing.payments.create
//        the cashier's "Take payment": bills the chosen unbilled charges (one invoice, issued),
//        records the payment and allocates it to the chosen invoices, oldest first. Anything left
//        over stays on the account as credit. Each step reuses the existing billing service rules
//        and is audited; the steps are idempotent so a retry does not double-charge.
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { query } from '@/lib/database';
import type { AuthContext } from '@/lib/auth';
import * as billing from './billing.service';
import { paymentReceiptNumber } from './billing-money.mjs';
import { ensureAutoCharges } from './auto-charges';
import { depositFor, getDepositSetting } from './billing-settings';

/** Who is acting, for automatic charges created while they look at or take a bill. */
export async function billingActor(auth: AuthContext) {
  const row = (await query<{ user_id: string; staff_id: string | null }>('SELECT u.id AS user_id, s.id AS staff_id FROM hms.app_users u LEFT JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1', [auth.userId, auth.organizationId])).rows[0];
  return { userId: row?.user_id ?? null, staffId: row?.staff_id ?? null };
}

type Input = Record<string, unknown>;
type Row = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toCents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
const fromCents = (cents: number) => (cents / 100).toFixed(2);

function uuid(value: unknown, label: string) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new ValidationError(`Choose a valid ${label}.`);
  return value;
}

export async function getPatientBill(auth: AuthContext, patientInput: string) {
  const patientId = uuid(patientInput, 'patient');
  const org = auth.organizationId;
  const patient = (await query<Row>(`SELECT p.id, concat_ws(' ', p.first_name, p.middle_name, p.last_name) AS name, p.medical_record_number AS mrn,
      (SELECT pc.contact_value FROM hms.patient_contacts pc WHERE pc.patient_id = p.id AND pc.active AND pc.contact_type = 'phone' ORDER BY pc.is_primary DESC LIMIT 1) AS phone
    FROM hms.patients p WHERE p.id = $1 AND p.organization_id = $2`, [patientId, org])).rows[0];
  if (!patient) throw new NotFoundError('Patient was not found in this organization.');
  // Charges for today's clinical work appear before the cashier sees the bill.
  await ensureAutoCharges(org, patientId, await billingActor(auth));

  const [account, charges, invoices, payments] = await Promise.all([
    query<Row>(`SELECT id, account_number, status, currency, credit_limit FROM hms.patient_accounts WHERE organization_id = $1 AND patient_id = $2`, [org, patientId]),
    query<Row>(`SELECT ec.id, ec.description, ec.source_type, ec.source_id, ec.quantity::text, ec.unit_price::text, ec.total_amount::text, ec.currency, ec.status, ec.created_at, ec.needs_price,
        ec.encounter_id, ec.admission_id, c.name AS service_name, c.code AS service_code,
        e.encounter_number, e.encounter_type, e.started_at, a.admission_number, a.admitted_at, a.discharged_at,
        i.id AS invoice_id, i.invoice_number, i.status AS invoice_status, i.balance_amount::text AS invoice_balance
      FROM hms.encounter_charges ec
      JOIN hms.charge_catalog c ON c.id = ec.charge_id AND c.organization_id = ec.organization_id
      LEFT JOIN hms.encounters e ON e.id = ec.encounter_id
      LEFT JOIN hms.admissions a ON a.id = ec.admission_id
      LEFT JOIN hms.invoices i ON i.id = ec.reserved_invoice_id AND i.organization_id = ec.organization_id
      WHERE ec.organization_id = $1 AND ec.patient_id = $2 AND ec.status <> 'reversed'
      ORDER BY coalesce(a.admitted_at, e.started_at, ec.created_at) DESC, ec.created_at`, [org, patientId]),
    query<Row>(`SELECT id, invoice_number, invoice_date, status, currency, total_amount::text, paid_amount::text, balance_amount::text
      FROM hms.invoices WHERE organization_id = $1 AND patient_id = $2 AND status IN ('draft', 'issued', 'partially_paid') ORDER BY invoice_date, invoice_number`, [org, patientId]),
    query<Row>(`SELECT p.id, p.payment_number, p.payment_method, p.provider_reference, p.currency, p.amount::text, p.status, p.paid_at, p.metadata,
        coalesce((SELECT sum(pa.amount) FROM hms.payment_allocations pa WHERE pa.payment_id = p.id AND pa.organization_id = p.organization_id), 0)::text AS allocated,
        coalesce((SELECT sum(r.amount) FROM hms.refunds r WHERE r.payment_id = p.id AND r.organization_id = p.organization_id AND r.status = 'processed'), 0)::text AS refunded,
        coalesce(nullif(btrim(s.display_name), ''), nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), 'Staff') AS received_by
      FROM hms.payments p LEFT JOIN hms.staff s ON s.user_id = p.received_by_user_id AND s.organization_id = p.organization_id
      WHERE p.organization_id = $1 AND p.patient_id = $2 ORDER BY p.paid_at DESC, p.id DESC LIMIT 100`, [org, patientId]),
  ]);

  const currency = String(account.rows[0]?.currency ?? 'USD');
  let charged = 0; let owedCharges = 0;
  const groups = new Map<string, { key: string; kind: 'stay' | 'visit' | 'other'; label: string; date: unknown; items: Row[]; owed: number }>();
  for (const row of charges.rows) {
    const amount = toCents(row.total_amount);
    charged += amount;
    const paid = row.status === 'invoiced' && row.invoice_status === 'paid';
    const state = row.status === 'unbilled' ? 'not_billed' : row.status === 'reserved' ? 'on_draft_invoice' : paid ? 'paid' : row.invoice_status === 'partially_paid' ? 'part_paid' : 'invoiced_unpaid';
    const unbilledOwed = row.status === 'unbilled' || row.status === 'reserved' ? amount : 0;
    owedCharges += unbilledOwed;
    const key = row.admission_id ? `stay:${row.admission_id}` : row.encounter_id ? `visit:${row.encounter_id}` : 'other';
    const label = row.admission_id ? `Stay ${row.admission_number ?? ''}`.trim()
      : row.encounter_id ? `Visit ${row.encounter_number ?? ''}${row.encounter_type ? ` · ${String(row.encounter_type).replace(/_/g, ' ')}` : ''}`.trim() : 'Other charges';
    const group = groups.get(key) ?? { key, kind: row.admission_id ? 'stay' as const : row.encounter_id ? 'visit' as const : 'other' as const, label, date: row.admitted_at ?? row.started_at ?? row.created_at, items: [], owed: 0 };
    group.items.push({ chargeId: row.id, description: row.description ?? row.service_name, serviceCode: row.service_code, sourceType: row.source_type, sourceId: row.source_id,
      quantity: row.quantity, unitPrice: row.unit_price, amount: row.total_amount, createdAt: row.created_at, state, invoiceId: row.invoice_id, invoiceNumber: row.invoice_number,
      needsPrice: row.needs_price === true });
    if (state !== 'paid') group.owed += state === 'not_billed' || state === 'on_draft_invoice' ? amount : 0;
    groups.set(key, group);
  }
  const openInvoices = invoices.rows.filter((i) => i.status !== 'draft');
  const owedInvoices = openInvoices.reduce((sum, i) => sum + toCents(i.balance_amount), 0);
  for (const invoice of openInvoices) {
    for (const group of groups.values()) if (group.items.some((item) => item.invoiceId === invoice.id)) { group.owed += toCents(invoice.balance_amount); break; }
  }
  let paid = 0; let credit = 0;
  const paymentRows = payments.rows.map((p) => {
    const amount = toCents(p.amount); const refunded = toCents(p.refunded); const allocated = toCents(p.allocated);
    if (p.status === 'completed') { paid += amount - refunded; credit += Math.max(0, amount - allocated - refunded); }
    return { id: p.id, receiptNumber: paymentReceiptNumber(String(p.payment_number)), paymentNumber: p.payment_number, method: p.payment_method, reference: p.provider_reference,
      currency: p.currency, amount: p.amount, status: p.status, paidAt: p.paid_at, receivedBy: p.received_by, tendered: (p.metadata as Row | null)?.tendered ?? null };
  });
  // Admitted patient: the stay and the deposit expected (owner decision 4).
  const stay = (await query<Row>(`SELECT a.id, a.admission_number, a.admitted_at, w.ward_type, w.name AS ward_name FROM hms.admissions a
      LEFT JOIN LATERAL (SELECT wd.ward_type, wd.name FROM hms.bed_assignments ba JOIN hms.beds b ON b.id = ba.bed_id JOIN hms.wards wd ON wd.id = b.ward_id WHERE ba.admission_id = a.id ORDER BY ba.starts_at DESC LIMIT 1) w ON true
      WHERE a.patient_id = $1 AND a.status = 'admitted' ORDER BY a.admitted_at DESC LIMIT 1`, [patientId])).rows[0] ?? null;
  const depositExpected = stay ? depositFor(await getDepositSetting(org), stay.ward_type as string | null) : null;
  return {
    patient, account: account.rows[0] ?? null, currency,
    stay: stay ? { id: stay.id, admissionNumber: stay.admission_number, admittedAt: stay.admitted_at, wardType: stay.ward_type, wardName: stay.ward_name, depositExpected } : null,
    totals: { charged: fromCents(charged), paid: fromCents(paid), owed: fromCents(owedCharges + owedInvoices), credit: fromCents(credit) },
    groups: [...groups.values()].map((g) => ({ ...g, owed: fromCents(g.owed) })),
    openInvoices, draftInvoices: invoices.rows.filter((i) => i.status === 'draft'),
    payments: paymentRows,
  };
}

/** Cashier "Take payment": bill chosen charges, record the payment, allocate oldest first. */
export async function collectPayment(auth: AuthContext, patientInput: string, input: Input, idempotencyKey: unknown) {
  const patientId = uuid(patientInput, 'patient');
  const key = typeof idempotencyKey === 'string' && /^[A-Za-z0-9._:-]{8,80}$/.test(idempotencyKey) ? idempotencyKey : null;
  if (!key) throw new ValidationError('A valid Idempotency-Key is required.');
  const chargeIds = Array.isArray(input.chargeIds) ? input.chargeIds.map((v) => uuid(v, 'charge')) : [];
  const invoiceIds = Array.isArray(input.invoiceIds) ? input.invoiceIds.map((v) => uuid(v, 'invoice')) : [];
  const deposit = input.deposit === true; // admission deposit: kept as credit on the account
  if (!deposit && !chargeIds.length && !invoiceIds.length) throw new ValidationError('Choose what the patient is paying for.');
  // In SLSH the amount handed over is tenderAmount; createPayment converts it at today's rate.
  const slsh = input.tenderCurrency === 'SLS';
  if (!(Number(slsh ? input.tenderAmount : input.amount) > 0)) throw new ValidationError('Enter the amount received.');
  let amountCents = slsh ? 0 : toCents(input.amount);

  // 1. Bill the chosen unbilled charges on one invoice and issue it.
  const toPay: string[] = [];
  if (chargeIds.length) {
    const invoice = await billing.createInvoice(auth, { patientId, notes: 'Billed at the cashier (Take payment).' }, `${key}:invoice`) as Row;
    if (invoice.status === 'draft') {
      for (const chargeId of chargeIds) {
        const existing = await query('SELECT 1 FROM hms.invoice_items WHERE organization_id = $1 AND invoice_id = $2 AND encounter_charge_id = $3', [auth.organizationId, invoice.id, chargeId]);
        if (!existing.rowCount) await billing.addInvoiceItem(auth, String(invoice.id), { chargeId });
      }
      const priced = await query<{ zero: number }>(`SELECT count(*)::int AS zero FROM hms.encounter_charges WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND needs_price`, [auth.organizationId, chargeIds]);
      if (priced.rows[0]?.zero) throw new ConflictError('A charge on this bill has no price yet. Billing must set its price before payment.');
      await billing.invoiceAction(auth, String(invoice.id), 'issue', {});
    }
    toPay.push(String(invoice.id));
  }
  toPay.push(...invoiceIds);

  // 2. Record the payment (amount in the account currency; SLSH tender is noted in metadata later).
  const currency = (await query<{ currency: string }>('SELECT currency FROM hms.patient_accounts WHERE organization_id = $1 AND patient_id = $2', [auth.organizationId, patientId])).rows[0]?.currency ?? 'USD';
  const payment = await billing.createPayment(auth, { patientId, amount: fromCents(amountCents), currency, paymentMethod: input.paymentMethod, providerReference: input.providerReference ?? null,
    tenderCurrency: input.tenderCurrency ?? null, tenderAmount: input.tenderAmount ?? null, invoiceId: toPay[0] ?? null }, `${key}:payment`) as Row;
  amountCents = toCents(payment.amount); // SLSH tender: the recorded USD amount

  // 3. Allocate to the invoices in order until the money runs out; the rest stays as credit.
  let left = amountCents - toCents((await query<{ a: string }>('SELECT coalesce(sum(amount), 0)::text AS a FROM hms.payment_allocations WHERE organization_id = $1 AND payment_id = $2', [auth.organizationId, payment.id])).rows[0]?.a);
  const allocations: Row[] = [];
  for (const invoiceId of toPay) {
    if (left <= 0) break;
    const inv = (await query<{ balance_amount: string; status: string }>('SELECT balance_amount::text, status FROM hms.invoices WHERE organization_id = $1 AND id = $2 AND patient_id = $3', [auth.organizationId, invoiceId, patientId])).rows[0];
    if (!inv || !['issued', 'partially_paid'].includes(inv.status)) continue;
    const done = await query('SELECT 1 FROM hms.payment_allocations WHERE organization_id = $1 AND payment_id = $2 AND invoice_id = $3', [auth.organizationId, payment.id, invoiceId]);
    if (done.rowCount) continue; // already allocated by an earlier try of this request
    const take = Math.min(left, toCents(inv.balance_amount));
    if (take <= 0) continue;
    const result = await billing.allocatePayment(auth, String(payment.id), { invoiceId, amount: fromCents(take) }, `${key}:alloc:${invoiceId}`) as Row;
    allocations.push(result);
    left -= take;
  }
  return { payment, receiptNumber: paymentReceiptNumber(String(payment.payment_number)), allocated: fromCents(amountCents - left), credit: fromCents(Math.max(0, left)) };
}
