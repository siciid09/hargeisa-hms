import { NextRequest } from 'next/server';
import { requireAllPermissions, requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { query } from '@/lib/database';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import {
  amendCrossmatch,
  assessDonor,
  changeUnitState,
  createBloodRequest,
  createBloodUnit,
  createComponentType,
  createDonor,
  createDonation,
  createTransfusion,
  createTransfusionReaction,
  decideRequest,
  finalizeCrossmatch,
  getBloodPatientHistory,
  getBloodDonorTraceability,
  getBloodUnitTrace,
  getDirectedDonations,
  getBloodWorkflowItem,
  investigateReaction,
  issueBloodUnit,
  listBloodWorkflow,
  normalizeRouteId,
  qualifyDonation,
  recordCrossmatch,
  recordDonationScreening,
  recordGroupingResult,
  recordUnitReview,
  recordTransfusionObservation,
  recordTransfusionVerification,
  releaseReservation,
  reserveUnit,
  transitionTransfusionAction,
  receiveIssue,
  returnIssue,
  manageBloodPolicy,
  approveBloodPolicy,
  updateDonor,
} from './blood-workflow.service';

type RouteContext = { params: Promise<{ path: string[] }> };

function permissionFor(method: string, path: string[]) {
  const p = path;
  if (method === 'GET') {
    if (p[0] === 'overview' || p[0] === 'units' || p[0] === 'movements' || p[0] === 'components') return PERMISSIONS.BLOOD_UNITS.READ;
    if (p[0] === 'donors') return PERMISSIONS.BLOOD_DONORS.READ;
    if (p[0] === 'donations') return PERMISSIONS.BLOOD_DONATIONS.READ;
    if (p[0] === 'donor-eligibility') return PERMISSIONS.BLOOD_DONORS.READ;
    if (p[0] === 'donation-qualification-history') return PERMISSIONS.BLOOD_SCREENING.READ;
    if (p[0] === 'unit-review-history') return PERMISSIONS.BLOOD_UNITS.READ;
    if (p[0] === 'requests') return PERMISSIONS.BLOOD_REQUESTS.READ;
    if (p[0] === 'request-decisions') return PERMISSIONS.BLOOD_REQUESTS.READ;
    if (p[0] === 'crossmatches') return PERMISSIONS.BLOOD_CROSSMATCHES.READ;
    if (p[0] === 'issues') return PERMISSIONS.BLOOD_ISSUES.READ;
    if (p[0] === 'issue-receipts') return PERMISSIONS.BLOOD_ISSUES.READ;
    if (p[0] === 'reservations') return PERMISSIONS.BLOOD_RESERVATIONS.READ;
    if (p[0] === 'transfusions' || p[0] === 'transfusion-observations' || p[0] === 'transfusion-verifications') return PERMISSIONS.BLOOD_TRANSFUSIONS.READ;
    if (p[0] === 'reactions') return PERMISSIONS.BLOOD_REACTIONS.READ;
    if (p[0] === 'policies') return PERMISSIONS.BLOOD_POLICIES.READ;
    if (p[0] === 'screening-requirements') return PERMISSIONS.BLOOD_SCREENING.READ;
    if (p[0] === 'donation-screening') return PERMISSIONS.BLOOD_SCREENING.READ;
    if (p[0] === 'grouping-results') return PERMISSIONS.BLOOD_GROUPING.READ;
    if (p[0] === 'traceability' && p[1] === 'patients') return PERMISSIONS.BLOOD_TRANSFUSIONS.READ;
    if (p[0] === 'traceability' && p[1] === 'donors') return PERMISSIONS.BLOOD_TRACEABILITY.READ;
    if (p[0] === 'traceability' && p[1] === 'units') return PERMISSIONS.BLOOD_TRACEABILITY.READ;
    if (p[0] === 'traceability' && p[1] === 'directed') return PERMISSIONS.BLOOD_DONATIONS.READ;
  }
  if (method === 'POST') {
    if (p.length === 1 && p[0] === 'donors') return PERMISSIONS.BLOOD_DONORS.CREATE;
    if (p.length === 1 && p[0] === 'donations') return PERMISSIONS.BLOOD_DONATIONS.CREATE;
    if (p.length === 1 && p[0] === 'units') return PERMISSIONS.BLOOD_UNITS.CREATE;
    if (p.length === 1 && p[0] === 'requests') return PERMISSIONS.BLOOD_REQUESTS.CREATE;
    if (p[0] === 'donors' && p[2] === 'eligibility') return PERMISSIONS.BLOOD_DONORS.UPDATE;
    if (p[0] === 'donations' && p[2] === 'screening') return PERMISSIONS.BLOOD_SCREENING.CREATE;
    if (p[0] === 'donations' && p[2] === 'qualification') return PERMISSIONS.BLOOD_SCREENING.QUALIFY;
    if (p[0] === 'units' && p[2] === 'review') return PERMISSIONS.BLOOD_UNITS.REVIEW;
    if (p[0] === 'units' && p[2] === 'quarantine') return PERMISSIONS.BLOOD_UNITS.QUARANTINE;
    if (p[0] === 'units' && p[2] === 'release') return PERMISSIONS.BLOOD_UNITS.RELEASE;
    if (p[0] === 'units' && p[2] === 'discard') return PERMISSIONS.BLOOD_UNITS.DISPOSE;
    if (p[0] === 'units' && p[2] === 'expire') return PERMISSIONS.BLOOD_UNITS.EXPIRE;
    if (p[0] === 'units' && p[2] === 'reserve') return PERMISSIONS.BLOOD_UNITS.RESERVE;
    if (p[0] === 'units' && p[2] === 'issue') return PERMISSIONS.BLOOD_ISSUES.CREATE;
    if (p[0] === 'units' && p[2] === 'emergency-issue') return PERMISSIONS.BLOOD_ISSUES.EMERGENCY;
    if (p[0] === 'reservations' && p[2] === 'release') return PERMISSIONS.BLOOD_RESERVATIONS.RELEASE;
    if (p[0] === 'requests' && ['approve', 'reject', 'cancel'].includes(p[2] ?? '')) return p[2] === 'approve' ? PERMISSIONS.BLOOD_REQUESTS.APPROVE : p[2] === 'reject' ? PERMISSIONS.BLOOD_REQUESTS.REJECT : PERMISSIONS.BLOOD_REQUESTS.CANCEL;
    if (p[0] === 'crossmatches' && p.length === 1) return PERMISSIONS.BLOOD_CROSSMATCHES.CREATE;
    if (p[0] === 'crossmatches' && p[2] === 'finalize') return PERMISSIONS.BLOOD_CROSSMATCHES.UPDATE;
    if (p[0] === 'crossmatches' && p[2] === 'amend') return PERMISSIONS.BLOOD_CROSSMATCHES.UPDATE;
    if (p[0] === 'issues' && p[2] === 'receive') return PERMISSIONS.BLOOD_ISSUES.RECEIVE;
    if (p[0] === 'issues' && p[2] === 'return') return PERMISSIONS.BLOOD_ISSUES.RETURN;
    if (p[0] === 'transfusions' && p.length === 1) return PERMISSIONS.BLOOD_TRANSFUSIONS.CREATE;
    if (p[0] === 'transfusions' && p[2] === 'start') return PERMISSIONS.BLOOD_TRANSFUSIONS.START;
    if (p[0] === 'transfusions' && p[2] === 'complete') return PERMISSIONS.BLOOD_TRANSFUSIONS.COMPLETE;
    if (p[0] === 'transfusions' && p[2] === 'abort') return PERMISSIONS.BLOOD_TRANSFUSIONS.CANCEL;
    if (p[0] === 'transfusions' && p[2] === 'verify') return PERMISSIONS.BLOOD_TRANSFUSIONS.UPDATE;
    if (p[0] === 'transfusions' && p[2] === 'observations') return PERMISSIONS.BLOOD_TRANSFUSIONS.UPDATE;
    if (p[0] === 'transfusions' && p[2] === 'reactions') return PERMISSIONS.BLOOD_REACTIONS.CREATE;
    if (p[0] === 'reactions' && p[2] === 'investigate') return PERMISSIONS.BLOOD_REACTIONS.UPDATE;
    if (p[0] === 'reactions' && p[2] === 'close') return PERMISSIONS.BLOOD_REACTIONS.CLOSE;
    if (p[0] === 'grouping-results') return PERMISSIONS.BLOOD_GROUPING.RECORD;
    if (p[0] === 'components') return PERMISSIONS.BLOOD_COMPONENTS.MANAGE;
    if (p[0] === 'policies') return PERMISSIONS.BLOOD_POLICIES.MANAGE;
  }
  if (method === 'PATCH' && p[0] === 'donors' && p.length === 2) return PERMISSIONS.BLOOD_DONORS.UPDATE;
  return null;
}

async function parseBody(req: NextRequest) {
  if (req.method === 'GET') return {};
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('object');
    return body as Record<string, unknown>;
  } catch {
    throw new ValidationError('Request body must be a valid JSON object.');
  }
}

function facilityFrom(req: NextRequest, body: Record<string, unknown>) {
  const raw = req.headers.get('X-Facility-Id') ?? new URL(req.url).searchParams.get('facilityId') ?? body.facilityId;
  if (!isUuidValue(raw)) throw new ValidationError('A valid X-Facility-Id or facilityId is required.');
  return raw;
}

function isUuidValue(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function authorize(req: NextRequest, permission: string, facilityId: string): Promise<AuthContext> {
  const auth = await requirePermission(req, permission as never, { facilityId });
  const facility = await query(`SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid`, [facilityId, auth.organizationId]);
  if (!facility.rowCount) throw new ValidationError('facilityId must belong to the authenticated organization.');
  return auth;
}

async function authorizeAll(req: NextRequest, permissions: string[], facilityId: string): Promise<AuthContext> {
  const auth = await requireAllPermissions(req, permissions as never[], { facilityId });
  const facility = await query(`SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid`, [facilityId, auth.organizationId]);
  if (!facility.rowCount) throw new ValidationError('facilityId must belong to the authenticated organization.');
  return auth;
}

function key(req: NextRequest) {
  const value = req.headers.get('Idempotency-Key');
  if (!value) throw new ValidationError('Idempotency-Key header is required for Blood Bank mutations.');
  return value;
}

export async function bloodWorkflowHandler(req: NextRequest, context: RouteContext) {
  try {
    const { path = [] } = await context.params;
    const body = await parseBody(req);
    const method = req.method.toUpperCase();
    const permission = permissionFor(method, path);
    if (!permission) throw new ValidationError('Unsupported Blood Bank API operation.');
    const url = new URL(req.url);
    const facilityId = facilityFrom(req, body);
    const scope = await authorize(req, permission, facilityId);
    const parts = path;
    let result: unknown;
    if (method === 'GET') {
      if (parts[0] === 'traceability' && parts[1] === 'patients' && parts.length === 3) result = await getBloodPatientHistory(scope, facilityId, normalizeRouteId(parts[2], 'patientId'));
      else if (parts[0] === 'traceability' && parts[1] === 'units' && parts.length === 3) result = await getBloodUnitTrace(scope, facilityId, decodeURIComponent(parts[2]).slice(0, 100));
      else if (parts[0] === 'traceability' && parts[1] === 'directed' && parts.length === 3) result = await getDirectedDonations(scope, normalizeRouteId(parts[2], 'patientId'));
      else if (parts[0] === 'traceability' && parts[1] === 'donors' && parts.length === 3) result = await getBloodDonorTraceability(scope, facilityId, normalizeRouteId(parts[2], 'donorId'));
      else if (parts.length === 2) result = await getBloodWorkflowItem(scope, facilityId, parts[0], normalizeRouteId(parts[1], 'recordId'));
      else result = await listBloodWorkflow(scope, facilityId, parts[0], url.searchParams);
      return successResponse(result);
    }
    const actionKey = key(req);
    if (method === 'PATCH' && parts[0] === 'donors' && parts.length === 2) result = await updateDonor(scope, facilityId, normalizeRouteId(parts[1], 'donorId'), actionKey, body);
    else if (parts.length === 1 && parts[0] === 'donors') result = await createDonor(scope, facilityId, actionKey, body);
    else if (parts[0] === 'donors' && parts[2] === 'eligibility') result = await assessDonor(scope, facilityId, normalizeRouteId(parts[1], 'donorId'), actionKey, body);
    else if (parts.length === 1 && parts[0] === 'donations') result = await createDonation(scope, facilityId, actionKey, body);
    else if (parts[0] === 'donations' && parts[2] === 'screening') result = await recordDonationScreening(scope, facilityId, normalizeRouteId(parts[1], 'donationId'), actionKey, body);
    else if (parts[0] === 'donations' && parts[2] === 'qualification') result = await qualifyDonation(scope, facilityId, normalizeRouteId(parts[1], 'donationId'), actionKey, body);
    else if (parts.length === 1 && parts[0] === 'units') result = await createBloodUnit(scope, facilityId, actionKey, body);
    else if (parts[0] === 'units' && parts[2] === 'review') result = await recordUnitReview(scope, facilityId, normalizeRouteId(parts[1], 'unitId'), actionKey, body);
    else if (parts[0] === 'units' && ['quarantine','release','discard','expire'].includes(parts[2] ?? '')) result = await changeUnitState(scope, facilityId, normalizeRouteId(parts[1], 'unitId'), parts[2], actionKey, body);
    else if (parts[0] === 'units' && parts[2] === 'reserve') {
      await authorizeAll(req, [PERMISSIONS.BLOOD_UNITS.RESERVE, PERMISSIONS.BLOOD_RESERVATIONS.CREATE], facilityId);
      result = await reserveUnit(scope, facilityId, normalizeRouteId(parts[1], 'unitId'), actionKey, body);
    }
    else if (parts[0] === 'units' && parts[2] === 'issue') result = await issueBloodUnit(scope, facilityId, normalizeRouteId(parts[1], 'unitId'), actionKey, body, false);
    else if (parts[0] === 'units' && parts[2] === 'emergency-issue') {
      await authorizeAll(req, [PERMISSIONS.BLOOD_ISSUES.EMERGENCY, PERMISSIONS.BLOOD_ISSUES.CREATE], facilityId);
      result = await issueBloodUnit(scope, facilityId, normalizeRouteId(parts[1], 'unitId'), actionKey, body, true);
    }
    else if (parts.length === 1 && parts[0] === 'requests') result = await createBloodRequest(scope, facilityId, actionKey, body);
    else if (parts[0] === 'requests' && ['approve','reject','cancel'].includes(parts[2] ?? '')) result = await decideRequest(scope, facilityId, normalizeRouteId(parts[1], 'requestId'), parts[2], actionKey, body);
    else if (parts[0] === 'reservations' && parts[2] === 'release') result = await releaseReservation(scope, facilityId, normalizeRouteId(parts[1], 'reservationId'), actionKey, body);
    else if (parts.length === 1 && parts[0] === 'crossmatches') result = await recordCrossmatch(scope, facilityId, actionKey, body);
    else if (parts[0] === 'crossmatches' && parts[2] === 'finalize') result = await finalizeCrossmatch(scope, facilityId, normalizeRouteId(parts[1], 'crossmatchId'), actionKey, body);
    else if (parts[0] === 'crossmatches' && parts[2] === 'amend') result = await amendCrossmatch(scope, facilityId, normalizeRouteId(parts[1], 'crossmatchId'), actionKey, body);
    else if (parts[0] === 'issues' && parts[2] === 'receive') result = await receiveIssue(scope, facilityId, normalizeRouteId(parts[1], 'issueId'), actionKey, body);
    else if (parts[0] === 'issues' && parts[2] === 'return') result = await returnIssue(scope, facilityId, normalizeRouteId(parts[1], 'issueId'), actionKey, body);
    else if (parts.length === 1 && parts[0] === 'transfusions') result = await createTransfusion(scope, facilityId, actionKey, body);
    else if (parts[0] === 'transfusions' && parts[2] === 'verify') result = await recordTransfusionVerification(scope, facilityId, normalizeRouteId(parts[1], 'transfusionId'), actionKey, body);
    else if (parts[0] === 'transfusions' && ['start','complete','abort'].includes(parts[2] ?? '')) result = await transitionTransfusionAction(scope, facilityId, normalizeRouteId(parts[1], 'transfusionId'), parts[2], actionKey, body);
    else if (parts[0] === 'transfusions' && parts[2] === 'observations') result = await recordTransfusionObservation(scope, facilityId, normalizeRouteId(parts[1], 'transfusionId'), actionKey, body);
    else if (parts[0] === 'transfusions' && parts[2] === 'reactions') result = await createTransfusionReaction(scope, facilityId, normalizeRouteId(parts[1], 'transfusionId'), actionKey, body);
    else if (parts[0] === 'reactions' && ['investigate','close'].includes(parts[2] ?? '')) result = await investigateReaction(scope, facilityId, normalizeRouteId(parts[1], 'reactionId'), actionKey, body, parts[2] === 'close');
    else if (parts.length === 1 && parts[0] === 'grouping-results') result = await recordGroupingResult(scope, facilityId, actionKey, body);
    else if (parts.length === 1 && parts[0] === 'components') result = await createComponentType(scope, facilityId, actionKey, body);
    else if (parts.length === 1 && parts[0] === 'policies') result = await manageBloodPolicy(scope, facilityId, actionKey, body);
    else if (parts.length === 2 && parts[0] === 'policies' && parts[1] === 'approve') result = await approveBloodPolicy(scope, facilityId, actionKey, body);
    else throw new ValidationError('Unsupported Blood Bank API operation.');
    return successResponse(result, method === 'PATCH' ? 200 : 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export function legacyBloodWorkflowHandler(req: NextRequest, section: string, id?: string) {
  return bloodWorkflowHandler(req, { params: Promise.resolve({ path: id ? [section, id] : [section] }) });
}
