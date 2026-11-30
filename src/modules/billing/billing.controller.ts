import { cashUp } from './cash-up';
import { approveDischargeWithBalance, issueStayInvoice, staySettlement } from './stay-settlement';
import { getDepositSetting, setDepositSetting } from './billing-settings';
import { allowUnpaid, prescriptionPayStatus } from './pay-first';
import { setTodayRate, todayRate } from './exchange-rates';
import { collectPayment, getPatientBill } from './patient-bill';
import { listBillableSources } from './billing-sources';
import type { NextRequest } from 'next/server';
import { errorResponse, successResponse } from '@/lib/response';
import { requirePermission } from '@/lib/authorization';
import type { PermissionCode } from '@/lib/authorization.types';
import { ForbiddenError, ValidationError } from '@/lib/errors';
import * as billing from './billing.service';

type RouteContext = { params?: Promise<{ path?: string[] }> };
const perm = {
  overview: 'billing.read', accountsRead: 'billing.accounts.read', accountsCreate: 'billing.accounts.create', accountsUpdate: 'billing.accounts.update',
  servicesRead: 'billing.services.read', servicesCreate: 'billing.services.create', servicesUpdate: 'billing.services.update',
  pricingRead: 'billing.pricing.read', pricingCreate: 'billing.pricing.create', pricingUpdate: 'billing.pricing.update',
  chargesRead: 'billing.charges.read', chargesCreate: 'billing.charges.create', chargesReverse: 'billing.charges.reverse',
  invoicesRead: 'billing.invoices.read', invoicesCreate: 'billing.invoices.create', invoicesIssue: 'billing.invoices.issue', invoicesCancel: 'billing.invoices.cancel', invoicesVoid: 'billing.invoices.void', invoicesCorrect: 'billing.invoices.correct',
  paymentsRead: 'billing.payments.read', paymentsCreate: 'billing.payments.create', paymentsAllocate: 'billing.payments.allocate', paymentsReverse: 'billing.payments.reverse',
  refundsRead: 'billing.refunds.read', refundsCreate: 'billing.refunds.create', refundsApprove: 'billing.refunds.approve', refundsProcess: 'billing.refunds.process',
  discountsCreate: 'billing.discounts.create', discountsApprove: 'billing.discounts.approve', reportsRead: 'billing.reports.read',
} as const;

async function body(req: NextRequest) {
  try {
    const value: unknown = await req.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Request body must be a JSON object.');
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Request body must contain valid JSON.');
  }
}
function actionPermission(action: string) {
  if (action === 'issue') return perm.invoicesIssue;
  if (action === 'cancel') return perm.invoicesCancel;
  if (action === 'void') return perm.invoicesVoid;
  if (action === 'correct') return perm.invoicesCorrect;
  if (action === 'reverse') return perm.paymentsReverse;
  if (action === 'approve' || action === 'reject') return perm.refundsApprove;
  if (action === 'process') return perm.refundsProcess;
  if (action === 'approve-discount' || action === 'reject-discount') return perm.discountsApprove;
  return null;
}

export async function handleBillingRequest(req: NextRequest, context?: RouteContext) {
  try {
    const path = (await context?.params)?.path ?? [];
    const method = req.method.toUpperCase();
    const [resource, first, second, third] = path;
    let alternative: string | null = null;
    let permission: string;
    let execute: (auth: Awaited<ReturnType<typeof requirePermission>>) => Promise<unknown>;

    if (!resource) {
      permission = perm.overview;
      execute = (auth) => billing.billingOverview(auth);
    } else if (resource === 'overview' && method === 'GET') {
      permission = perm.overview; execute = (auth) => billing.billingOverview(auth);
    } else if (resource === 'reports' && method === 'GET') {
      permission = perm.reportsRead; execute = (auth) => billing.billingReports(auth);
    } else if (resource === 'cash-up' && !first && method === 'GET') {
      permission = 'billing.cashup.read'; execute = (auth) => cashUp(auth, req.nextUrl.searchParams);
    } else if (resource === 'admissions' && first && second === 'settlement' && !third && method === 'GET') {
      permission = 'admissions.read'; alternative = 'billing.clearance.discharge'; execute = (auth) => staySettlement(auth.organizationId, first);
    } else if (resource === 'admissions' && first && second === 'stay-invoice' && !third && method === 'POST') {
      permission = perm.invoicesCreate; execute = (auth) => issueStayInvoice(auth, first, req.headers.get('Idempotency-Key'));
    } else if (resource === 'admissions' && first && second === 'approve-discharge' && !third && method === 'POST') {
      permission = 'billing.clearance.discharge'; execute = async (auth) => approveDischargeWithBalance(auth, first, await body(req));
    } else if (resource === 'settings' && first === 'deposit' && !second && method === 'GET') {
      permission = perm.overview; execute = (auth) => getDepositSetting(auth.organizationId);
    } else if (resource === 'settings' && first === 'deposit' && !second && method === 'PUT') {
      permission = 'billing.settings.manage'; execute = async (auth) => setDepositSetting(auth, await body(req));
    } else if (resource === 'clearances' && !first && method === 'POST') {
      // Who may allow is decided inside (doctor in charge, department head, admin).
      permission = 'patients.read'; execute = async (auth) => allowUnpaid(auth, await body(req));
    } else if (resource === 'prescriptions' && first && second === 'pay-status' && method === 'GET') {
      permission = 'medication_dispenses.read'; execute = (auth) => prescriptionPayStatus(auth.organizationId, first);
    } else if (resource === 'exchange-rates' && first === 'today' && !second && method === 'GET') {
      permission = perm.overview; execute = (auth) => todayRate(auth.organizationId);
    } else if (resource === 'exchange-rates' && !first && method === 'POST') {
      permission = 'billing.exchange_rates.manage'; execute = async (auth) => setTodayRate(auth, await body(req));
    } else if (resource === 'patients' && first && second === 'bill' && !third && method === 'GET') {
      permission = perm.overview; execute = (auth) => getPatientBill(auth, first);
    } else if (resource === 'patients' && first && second === 'collect' && !third && method === 'POST') {
      permission = perm.paymentsCreate; execute = async (auth) => collectPayment(auth, first, await body(req), req.headers.get('Idempotency-Key'));
    } else if (resource === 'accounts' && !first && method === 'GET') {
      permission = perm.accountsRead; execute = (auth) => billing.listPatients(auth, req.nextUrl.searchParams);
    } else if (resource === 'accounts' && !first && method === 'POST') {
      permission = perm.accountsCreate; execute = async (auth) => billing.createAccount(auth, await body(req));
    } else if (resource === 'accounts' && first && !second && method === 'GET') {
      permission = perm.accountsRead; execute = (auth) => billing.accountDetail(auth, first, req.nextUrl.searchParams);
    } else if (resource === 'accounts' && first && !second && method === 'PATCH') {
      permission = perm.accountsUpdate; execute = async (auth) => billing.updateAccount(auth, first, await body(req));
    } else if (resource === 'services' && !first && method === 'GET') {
      permission = perm.servicesRead; execute = (auth) => billing.listServices(auth, req.nextUrl.searchParams);
    } else if (resource === 'services' && !first && method === 'POST') {
      permission = perm.servicesCreate; execute = async (auth) => billing.createService(auth, await body(req));
    } else if (resource === 'services' && first && !second && method === 'PATCH') {
      permission = perm.servicesUpdate; execute = async (auth) => billing.updateService(auth, first, await body(req));
    } else if (resource === 'pricing' && !first && method === 'GET') {
      permission = perm.pricingRead; execute = (auth) => billing.listPricing(auth, req.nextUrl.searchParams);
    } else if (resource === 'pricing' && !first && method === 'POST') {
      permission = perm.pricingCreate; execute = async (auth) => billing.createPrice(auth, await body(req));
    } else if (resource === 'pricing' && first && !second && method === 'PATCH') {
      permission = perm.pricingUpdate; execute = async (auth) => billing.endPrice(auth, first, await body(req));
    } else if (resource === 'charges' && first === 'sources' && !second && method === 'GET') {
      permission = perm.chargesRead; execute = (auth) => listBillableSources(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries()));
    } else if (resource === 'charges' && first === 'candidates' && method === 'GET') {
      permission = perm.chargesRead; execute = (auth) => billing.billingCandidates(auth, req.nextUrl.searchParams);
    } else if (resource === 'charges' && !first && method === 'GET') {
      permission = perm.chargesRead; execute = (auth) => billing.listCharges(auth, req.nextUrl.searchParams);
    } else if (resource === 'charges' && !first && method === 'POST') {
      permission = perm.chargesCreate; execute = async (auth) => billing.createCharge(auth, await body(req), req.headers.get('Idempotency-Key'));
    } else if (resource === 'charges' && first && second === 'actions' && third === 'reverse' && method === 'POST') {
      permission = perm.chargesReverse; execute = async (auth) => billing.reverseCharge(auth, first, await body(req));
    } else if (resource === 'invoices' && !first && method === 'GET') {
      permission = perm.invoicesRead; execute = (auth) => billing.listInvoices(auth, req.nextUrl.searchParams);
    } else if (resource === 'invoices' && !first && method === 'POST') {
      permission = perm.invoicesCreate; execute = async (auth) => billing.createInvoice(auth, await body(req), req.headers.get('Idempotency-Key'));
    } else if (resource === 'invoices' && first && !second && method === 'GET') {
      permission = perm.invoicesRead; execute = (auth) => billing.invoiceDetail(auth, first);
    } else if (resource === 'invoices' && first && second === 'items' && !third && method === 'POST') {
      permission = perm.invoicesCreate; execute = async (auth) => billing.addInvoiceItem(auth, first, await body(req));
    } else if (resource === 'invoice-items' && first && !second && method === 'DELETE') {
      permission = perm.invoicesCreate; execute = (auth) => billing.removeInvoiceItem(auth, first);
    } else if (resource === 'invoices' && first && second === 'actions' && third && method === 'POST') {
      permission = actionPermission(third) ?? '';
      if (!permission || !['issue','cancel','void','correct'].includes(third)) throw new ValidationError('Unsupported invoice action.');
      execute = async (auth) => billing.invoiceAction(auth, first, third, await body(req));
    } else if (resource === 'invoices' && first && second === 'discounts' && !third && method === 'POST') {
      permission = perm.discountsCreate; execute = async (auth) => billing.requestDiscount(auth, first, await body(req), req.headers.get('Idempotency-Key'));
    } else if (resource === 'payments' && !first && method === 'GET') {
      permission = perm.paymentsRead; execute = (auth) => billing.listPayments(auth, req.nextUrl.searchParams);
    } else if (resource === 'payments' && !first && method === 'POST') {
      permission = perm.paymentsCreate; execute = async (auth) => billing.createPayment(auth, await body(req), req.headers.get('Idempotency-Key'));
    } else if (resource === 'payments' && first && second === 'allocations' && method === 'POST') {
      permission = perm.paymentsAllocate; execute = async (auth) => billing.allocatePayment(auth, first, await body(req), req.headers.get('Idempotency-Key'));
    } else if (resource === 'payments' && first && second === 'receipt' && method === 'GET') {
      permission = perm.paymentsRead; execute = (auth) => billing.paymentReceipt(auth, first);
    } else if (resource === 'payments' && first && second === 'actions' && third === 'reverse' && method === 'POST') {
      permission = perm.paymentsReverse; execute = async (auth) => billing.reversePayment(auth, first, await body(req));
    } else if (resource === 'payments' && first && second === 'refunds' && method === 'POST') {
      permission = perm.refundsCreate; execute = async (auth) => billing.requestRefund(auth, first, await body(req), req.headers.get('Idempotency-Key'));
    } else if (resource === 'refunds' && !first && method === 'GET') {
      permission = perm.refundsRead; execute = (auth) => billing.listRefunds(auth, req.nextUrl.searchParams);
    } else if (resource === 'refunds' && first && second === 'actions' && third && method === 'POST') {
      permission = actionPermission(third) ?? '';
      if (!permission || !['approve','reject','process'].includes(third)) throw new ValidationError('Unsupported refund action.');
      execute = async (auth) => billing.refundAction(auth, first, third, await body(req));
    } else if (resource === 'discounts' && first && second === 'actions' && third && method === 'POST') {
      permission = perm.discountsApprove;
      if (third !== 'approve-discount' && third !== 'reject-discount') throw new ValidationError('Unsupported discount action.');
      execute = async (auth) => billing.discountAction(auth, first, third === 'approve-discount' ? 'approve' : 'reject', await body(req));
    } else {
      throw new ValidationError('Unknown Billing endpoint.');
    }

    // The stay totals: those who may approve discharge with a balance read them too (owner decision 3);
    // billing officers have no access to the Admissions pages.
    const auth = await requirePermission(req, permission as PermissionCode).catch((error) => {
      if (!alternative || !(error instanceof ForbiddenError)) throw error;
      return requirePermission(req, alternative as PermissionCode);
    });
    const result = await execute(auth);
    return successResponse(result, method === 'POST' ? 201 : 200);
  } catch (error) {
    return errorResponse(error);
  }
}
