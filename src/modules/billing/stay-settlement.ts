// Inpatient stay billing at discharge (BILLING-PROPOSAL.md 2.3 / step 6, owner decision 3).
//   GET  /api/v1/billing/admissions/{id}/settlement     billing.read OR discharges.read (see controller)
//        charged, unpaid, credit and net balance for the stay; approval if any.
//   POST /api/v1/billing/admissions/{id}/stay-invoice   billing.invoices.create
//        one invoice for all unbilled charges of the stay, issued; account credit (deposit) applied.
//   POST /api/v1/billing/admissions/{id}/approve-discharge   billing.clearance.discharge
//        discharge with a balance, with a reason; the balance stays on the patient account.
// Discharge itself (discharge.service) refuses while a balance is owed and nothing is approved.
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import * as billing from './billing.service';
import { ensureAutoCharges } from './auto-charges';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const fmt = (c: number) => (c / 100).toFixed(2);

type Settlement = { admissionId: string; patientId: string; charged: string; unbilled: string; invoiceBalance: string; credit: string; balance: string; needsPrice: number;
  settled: boolean; approval: { reason: string; approvedBy: string | null; approvedAt: string } | null };

export async function staySettlement(organizationId: string, admissionId: string, refresh = true): Promise<Settlement> {
  if (!UUID.test(admissionId)) throw new ValidationError('Choose a valid admission.');
  const admission = (await query<{ patient_id: string }>(`SELECT a.patient_id FROM hms.admissions a JOIN hms.patients p ON p.id = a.patient_id AND p.organization_id = $2 WHERE a.id = $1`, [admissionId, organizationId])).rows[0];
  if (!admission) throw new NotFoundError('Admission was not found.');
  if (refresh) await ensureAutoCharges(organizationId, admission.patient_id); // final bed days and orders
  const row = (await query<{ charged: string; unbilled: string; invoice_balance: string; credit: string; needs_price: number; reason: string | null; approved_by: string | null; approved_at: string | null }>(`
    SELECT
      coalesce((SELECT sum(ec.total_amount) FROM hms.encounter_charges ec WHERE ec.organization_id = $1 AND ec.admission_id = $2 AND ec.status <> 'reversed'), 0)::text AS charged,
      coalesce((SELECT sum(ec.total_amount) FROM hms.encounter_charges ec WHERE ec.organization_id = $1 AND ec.admission_id = $2 AND ec.status IN ('unbilled', 'reserved')), 0)::text AS unbilled,
      coalesce((SELECT sum(i.balance_amount) FROM hms.invoices i WHERE i.organization_id = $1 AND i.status IN ('issued', 'partially_paid')
        AND i.id IN (SELECT ec.reserved_invoice_id FROM hms.encounter_charges ec WHERE ec.organization_id = $1 AND ec.admission_id = $2 AND ec.reserved_invoice_id IS NOT NULL)), 0)::text AS invoice_balance,
      coalesce((SELECT sum(greatest(p.amount - coalesce((SELECT sum(pa.amount) FROM hms.payment_allocations pa WHERE pa.payment_id = p.id), 0)
          - coalesce((SELECT sum(r.amount) FROM hms.refunds r WHERE r.payment_id = p.id AND r.status = 'processed'), 0), 0))
        FROM hms.payments p WHERE p.organization_id = $1 AND p.patient_id = $3 AND p.status = 'completed'), 0)::text AS credit,
      (SELECT count(*) FROM hms.encounter_charges ec WHERE ec.organization_id = $1 AND ec.admission_id = $2 AND ec.status = 'unbilled' AND ec.needs_price)::int AS needs_price,
      bc.reason, coalesce(nullif(btrim(s.display_name), ''), concat_ws(' ', s.first_name, s.last_name)) AS approved_by, bc.created_at AS approved_at
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (SELECT * FROM hms.billing_clearances c WHERE c.organization_id = $1 AND c.kind = 'discharge_with_balance' AND c.entity_type = 'admission' AND c.entity_id = $2 ORDER BY c.created_at DESC LIMIT 1) bc ON true
    LEFT JOIN hms.staff s ON s.id = bc.approved_by_staff_id`, [organizationId, admissionId, admission.patient_id])).rows[0];
  const owed = cents(row.unbilled) + cents(row.invoice_balance);
  const balance = Math.max(0, owed - cents(row.credit));
  return { admissionId, patientId: admission.patient_id, charged: row.charged, unbilled: row.unbilled, invoiceBalance: row.invoice_balance, credit: row.credit, balance: fmt(balance), needsPrice: row.needs_price,
    settled: balance === 0 && row.needs_price === 0, approval: row.reason ? { reason: row.reason, approvedBy: row.approved_by, approvedAt: row.approved_at ?? '' } : null };
}

/** Discharge guard (owner decision 3): a balance needs approval from a billing officer or finance manager. */
export async function assertDischargeAllowed(organizationId: string, admissionId: string) {
  const s = await staySettlement(organizationId, admissionId);
  if (s.settled || s.approval) return;
  throw new ConflictError(`${s.needsPrice ? `${s.needsPrice === 1 ? '1 charge has no price yet' : `${s.needsPrice} charges have no price yet`}, so the bill is not final. Billing must set the price or approve discharge.${s.balance ? ` Owed so far: USD ${s.balance}.` : ''}` : `This stay still owes USD ${s.balance}.`} Settle the bill at the cashier, or ask a billing officer or the finance manager to approve discharge with a balance.`);
}

/** One invoice for the whole stay; the account credit (deposit) is applied to it. */
export async function issueStayInvoice(auth: AuthContext, admissionId: string, idempotencyKey: unknown) {
  const key = typeof idempotencyKey === 'string' && /^[A-Za-z0-9._:-]{8,80}$/.test(idempotencyKey) ? idempotencyKey : null;
  if (!key) throw new ValidationError('A valid Idempotency-Key is required.');
  const s = await staySettlement(auth.organizationId, admissionId);
  if (s.needsPrice) throw new ConflictError(`${s.needsPrice} charge(s) of this stay need a price first (Billing → Pricing).`);
  const charges = await query<{ id: string; encounter_id: string | null }>(`SELECT id, encounter_id FROM hms.encounter_charges WHERE organization_id = $1 AND admission_id = $2 AND status = 'unbilled' ORDER BY created_at`, [auth.organizationId, admissionId]);
  if (!charges.rows.length) throw new ConflictError('There are no unbilled charges for this stay.');
  const invoice = await billing.createInvoice(auth, { patientId: s.patientId, encounterId: charges.rows[0].encounter_id, notes: 'Invoice for the whole stay (issued at discharge).' }, `${key}:stay-invoice`) as Record<string, unknown>;
  if (invoice.status === 'draft') {
    for (const c of charges.rows) await billing.addInvoiceItem(auth, String(invoice.id), { chargeId: c.id });
    await billing.invoiceAction(auth, String(invoice.id), 'issue', {});
  }
  // Apply credit (deposits and overpayments), oldest payment first.
  const credits = await query<{ id: string; free: string }>(`SELECT p.id, (p.amount - coalesce((SELECT sum(pa.amount) FROM hms.payment_allocations pa WHERE pa.payment_id = p.id), 0)
      - coalesce((SELECT sum(r.amount) FROM hms.refunds r WHERE r.payment_id = p.id AND r.status = 'processed'), 0))::text AS free
    FROM hms.payments p WHERE p.organization_id = $1 AND p.patient_id = $2 AND p.status = 'completed' ORDER BY p.paid_at`, [auth.organizationId, s.patientId]);
  for (const c of credits.rows) {
    const inv = (await query<{ balance_amount: string; status: string }>('SELECT balance_amount::text, status FROM hms.invoices WHERE id = $1', [invoice.id])).rows[0];
    const take = Math.min(cents(c.free), cents(inv?.balance_amount));
    if (take <= 0 || !inv || !['issued', 'partially_paid'].includes(inv.status)) continue;
    await billing.allocatePayment(auth, c.id, { invoiceId: invoice.id, amount: fmt(take) }, `${key}:credit:${c.id}`);
  }
  return { invoice, settlement: await staySettlement(auth.organizationId, admissionId, false) };
}

export async function approveDischargeWithBalance(auth: AuthContext, admissionId: string, input: Record<string, unknown>) {
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 3) throw new ValidationError('Give the reason for allowing discharge with a balance.');
  const s = await staySettlement(auth.organizationId, admissionId);
  if (s.settled) throw new ConflictError('Nothing is owed for this stay.');
  return transaction(async (client) => {
    const actor = (await client.query<{ user_id: string; staff_id: string | null; finance: boolean }>(`SELECT u.id AS user_id, s.id AS staff_id,
        EXISTS (SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.active AND r.code = 'finance-manager') AS finance
      FROM hms.app_users u LEFT JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1`, [auth.userId, auth.organizationId])).rows[0];
    if (!actor) throw new NotFoundError('Your login is not linked to a staff record.');
    const saved = (await client.query<{ id: string }>(`INSERT INTO hms.billing_clearances (organization_id, patient_id, kind, entity_type, entity_id, reason, basis, outstanding_amount, currency, approved_by_user_id, approved_by_staff_id)
      VALUES ($1, $2, 'discharge_with_balance', 'admission', $3, $4, $5, $6, 'USD', $7, $8) RETURNING id`,
      [auth.organizationId, s.patientId, admissionId, reason.slice(0, 500), actor.finance ? 'finance_manager' : 'billing_officer', s.balance, actor.user_id, actor.staff_id])).rows[0];
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'billing.discharge_with_balance.approved', entityType: 'billing_clearance', entityId: saved.id,
      patientId: s.patientId, newValues: { admissionId, balance: s.balance, needsPrice: s.needsPrice }, reason });
    return { id: saved.id, balance: s.balance };
  });
}
