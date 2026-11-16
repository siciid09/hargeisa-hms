import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import * as workflow from '@/modules/emergency-events/emergency-workflow.service';

async function body(req: NextRequest, schema: z.ZodType) {
  let value: unknown;
  try { value = await req.json(); } catch { throw new ValidationError('Request body must be valid JSON.'); }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ValidationError('Request body is invalid.', parsed.error.issues);
  return parsed.data as Record<string, unknown>;
}

const uuid = z.uuid();
const clinicalFields = {
  acuityLevel: z.number().int().min(1).max(5).nullable().optional(),
  chiefComplaint: z.string().trim().max(5000).nullable().optional(),
  arrivalModeCode: z.enum(['walk_in','ambulance','private_vehicle','interfacility_transfer','referral','police','other','unknown']).nullable().optional(),
  painScore: z.number().finite().min(0).max(10).nullable().optional(),
  consciousnessCode: z.enum(['alert','responds_to_voice','responds_to_pain','unresponsive','unable_to_assess']).nullable().optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
};
const create = z.object(clinicalFields).strict();
const patientCreate = z.object({ ...clinicalFields, patientId: uuid.optional(), encounterId: uuid, emergencyEventId: uuid.nullable().optional() }).strict();
const edit = z.object({ expectedVersion: z.number().int().positive(), ...clinicalFields }).strict();
const command = z.object({ expectedVersion: z.number().int().positive() }).strict();
const reasoned = z.object({ expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1).max(2000) }).strict();

function key(req: NextRequest) { return req.headers.get('Idempotency-Key'); }
function requestId(req: NextRequest) { return req.headers.get('X-Request-Id'); }
function actor(auth: { userId: string; organizationId: string }) { return { userId: auth.userId, organizationId: auth.organizationId }; }

export async function createTriageAssessmentHandler(req: NextRequest, patientId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.CREATE);
    return successResponse(await workflow.createPatientTriage(actor(auth), patientId, await body(req, patientCreate), key(req) ?? '', requestId(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function searchTriageAssessmentsHandler(req: NextRequest, routePatientId?: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.READ);
    if (!routePatientId) throw new ValidationError('A patient-scoped triage history route is required.');
    const result = await workflow.listPatientTriage(actor(auth), routePatientId, req.nextUrl.searchParams);
    return successResponse(result.data, 200, result.meta);
  } catch (error) { return errorResponse(error); }
}

export async function createEpisodeTriageHandler(req: NextRequest, eventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.CREATE);
    return successResponse(await workflow.createEpisodeTriage(actor(auth), eventId, await body(req, create), key(req) ?? '', requestId(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function listEpisodeTriageHandler(req: NextRequest, eventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.READ);
    return successResponse(await workflow.listEpisodeTriage(actor(auth), eventId));
  } catch (error) { return errorResponse(error); }
}

export async function getTriageAssessmentHandler(req: NextRequest, { triageAssessmentId }: { triageAssessmentId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.READ);
    return successResponse(await workflow.getTriageAssessment(actor(auth), triageAssessmentId));
  } catch (error) { return errorResponse(error); }
}

export async function updateTriageAssessmentHandler(req: NextRequest, { triageAssessmentId }: { triageAssessmentId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.UPDATE);
    return successResponse(await workflow.patchTriageDraft(actor(auth), triageAssessmentId, await body(req, edit), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function finalizeTriageAssessmentHandler(req: NextRequest, assessmentId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.UPDATE);
    return successResponse(await workflow.finalizeTriage(actor(auth), assessmentId, await body(req, command), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function createTriageReassessmentHandler(req: NextRequest, assessmentId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.CREATE);
    return successResponse(await workflow.createReassessment(actor(auth), assessmentId, await body(req, z.object({ expectedVersion: z.number().int().positive(), ...clinicalFields }).strict()), key(req) ?? '', requestId(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function createTriageCorrectionHandler(req: NextRequest, assessmentId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.UPDATE);
    return successResponse(await workflow.createCorrection(actor(auth), assessmentId, await body(req, z.object({ expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1).max(2000), ...clinicalFields }).strict()), key(req) ?? '', requestId(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function voidTriageAssessmentHandler(req: NextRequest, assessmentId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.UPDATE);
    return successResponse(await workflow.voidTriage(actor(auth), assessmentId, await body(req, reasoned), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function triageHistoryHandler(req: NextRequest, assessmentId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.TRIAGE.READ);
    return successResponse(await workflow.getTriageHistory(actor(auth), assessmentId));
  } catch (error) { return errorResponse(error); }
}
