import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import * as workflow from './emergency-workflow.service';

async function body(req: NextRequest, schema: z.ZodType) {
  let value: unknown;
  try { value = await req.json(); } catch { throw new ValidationError('Request body must be valid JSON.'); }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ValidationError('Request body is invalid.', parsed.error.issues);
  return parsed.data as Record<string, unknown>;
}

const uuid = z.uuid();
const optionalText = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
/** Brought by (name, phone, relationship) and information given by (fix notes 2026-11-24 D12). */
export const arrivalSchema = z.object({
  broughtByName: optionalText(200), broughtByPhone: z.string().trim().max(40).regex(/^[+0-9 ()-]*$/, 'Use digits, spaces and + only.').transform((v) => v || null).nullable().optional(),
  broughtByRelationship: z.enum(['family', 'bystander', 'police', 'ambulance', 'self', 'other']).nullable().optional(),
  informantName: optionalText(200), informantRelationship: optionalText(100),
}).strict();
const eventCreate = z.object({ patientId: uuid.optional(), eventType: z.string().trim().min(1).max(100).optional(), leadStaffId: uuid.nullable().optional(), summary: z.string().trim().max(5000).nullable().optional(), arrival: arrivalSchema.optional() }).strict();
const eventPatch = z.object({ expectedVersion: z.number().int().positive(), eventType: z.string().trim().min(1).max(100).optional(), severity: z.string().trim().max(255).nullable().optional(), summary: z.string().trim().max(5000).nullable().optional(), arrival: arrivalSchema.optional() }).strict();
const transition = z.object({ expectedVersion: z.number().int().positive(), targetState: z.enum(['triaged','awaiting_provider','in_care','observation']), reason: z.string().trim().max(2000).optional() }).strict();
const assignment = z.object({ expectedVersion: z.number().int().positive(), leadStaffId: uuid.nullable() }).strict();
const reasoned = z.object({ expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1).max(2000) }).strict();
const disposition = z.object({ expectedVersion: z.number().int().positive(), disposition: z.enum(['discharged','admitted','transferred','LWBS','LAMA','deceased']), reason: z.string().trim().max(2000).optional() }).strict();
const acknowledgement = z.object({ resourceId: uuid }).strict();

function key(req: NextRequest) { return req.headers.get('Idempotency-Key'); }
function requestId(req: NextRequest) { return req.headers.get('X-Request-Id'); }
function actor(auth: { userId: string; organizationId: string }) { return { userId: auth.userId, organizationId: auth.organizationId }; }

export async function createEmergencyEventHandler(req: NextRequest, encounterId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.CREATE);
    const result = await workflow.createEmergencyEpisode(actor(auth), encounterId, await body(req, eventCreate), key(req) ?? '', requestId(req));
    return successResponse(result, 201);
  } catch (error) { return errorResponse(error); }
}

export async function searchEmergencyEventsHandler(req: NextRequest, routeEncounterId?: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.READ);
    if (routeEncounterId) {
      const result = await workflow.listEncounterEvents(actor(auth), routeEncounterId, req.nextUrl.searchParams);
      return successResponse(result.data, 200, result.meta);
    }
    const result = await workflow.listEmergencyEvents(actor(auth), req.nextUrl.searchParams);
    return successResponse(result.data, 200, result.meta);
  } catch (error) { return errorResponse(error); }
}

export async function getEmergencyEventHandler(req: NextRequest, { emergencyEventId }: { emergencyEventId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.READ);
    return successResponse(await workflow.getEmergencyEpisode(actor(auth), emergencyEventId));
  } catch (error) { return errorResponse(error); }
}

export async function updateEmergencyEventHandler(req: NextRequest, { emergencyEventId }: { emergencyEventId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.UPDATE);
    return successResponse(await workflow.patchEmergencyEpisode(actor(auth), emergencyEventId, await body(req, eventPatch), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function transitionEmergencyEventHandler(req: NextRequest, emergencyEventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.UPDATE);
    return successResponse(await workflow.transitionEmergencyEpisode(actor(auth), emergencyEventId, await body(req, transition), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function assignEmergencyEventHandler(req: NextRequest, emergencyEventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.UPDATE);
    return successResponse(await workflow.assignEmergencyLead(actor(auth), emergencyEventId, await body(req, assignment), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function cancelEmergencyEventHandler(req: NextRequest, emergencyEventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.UPDATE);
    return successResponse(await workflow.cancelEmergencyEpisode(actor(auth), emergencyEventId, await body(req, reasoned), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function requestEmergencyDispositionHandler(req: NextRequest, emergencyEventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.UPDATE);
    return successResponse(await workflow.requestDisposition(actor(auth), emergencyEventId, await body(req, disposition), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function acknowledgeEmergencyDispositionHandler(req: NextRequest, emergencyEventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.UPDATE);
    const owner = await workflow.getDispositionOwnerForAcknowledgement(actor(auth), emergencyEventId);
    const ownerPermission = owner === 'admissions'
      ? PERMISSIONS.ADMISSIONS.UPDATE
      : owner === 'transfers'
        ? PERMISSIONS.PATIENT_TRANSFERS.UPDATE
        : PERMISSIONS.DISCHARGES.UPDATE;
    await requirePermission(req, ownerPermission);
    return successResponse(await workflow.acknowledgeDisposition(actor(auth), emergencyEventId, await body(req, acknowledgement), key(req) ?? '', requestId(req)));
  } catch (error) { return errorResponse(error); }
}

export async function emergencyEventHistoryHandler(req: NextRequest, emergencyEventId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.READ);
    return successResponse(await workflow.getEmergencyHistory(actor(auth), emergencyEventId));
  } catch (error) { return errorResponse(error); }
}

export async function createProvisionalPatientHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.CREATE);
    const payload = await body(req, z.object({ reason: z.string().trim().min(1).max(2000), sexAtBirth: z.enum(['male', 'female', 'unknown']).optional(), approximateAgeYears: z.number().int().min(0).max(120).nullable().optional() }).strict());
    return successResponse(await workflow.createProvisionalPatient(actor(auth), payload, key(req) ?? '', requestId(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function reconcileProvisionalPatientHandler(req: NextRequest, patientId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.PATIENTS.UPDATE);
    const payload = await body(req, z.object({ canonicalPatientId: uuid, reason: z.string().trim().min(1).max(2000), evidenceReference: z.string().trim().min(1).max(500) }).strict());
    return successResponse(await workflow.reconcileProvisionalPatient(actor(auth), patientId, payload, requestId(req)));
  } catch (error) { return errorResponse(error); }
}

/**
 * Fix notes 2026-11-24 D15: emergency staff (anyone who may open emergency episodes) register a
 * NEW patient who can talk, without reception. Same patient rules as Patients > Add patient
 * (validation, MRN, duplicate checks); only the permission differs.
 */
export async function registerEmergencyPatientHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EMERGENCY_EVENTS.CREATE);
    let value: unknown;
    try { value = await req.json(); } catch { throw new ValidationError('Request body must be valid JSON.'); }
    const { patientService } = await import('@/modules/patients/patient.service');
    return successResponse(await patientService.registerPatient(auth.organizationId, auth.userId, value), 201);
  } catch (error) { return errorResponse(error); }
}
