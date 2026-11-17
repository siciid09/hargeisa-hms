import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { requirePermission } from '@/lib/authorization';
import { NotFoundError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import {
  acknowledgeIcuHandover,
  actOnIcuStay,
  createIcuBed,
  createIcuStay,
  createIcuStayRecord,
  createIcuUnit,
  createVentilator,
  createVentilatorRecord,
  finalizeIcuAssessment,
  getIcuUnit,
  getIcuStay,
  getIcuStayFacilityId,
  getVentilatorAssignmentFacilityId,
  listIcuStayVentilatorAssignments,
  listIcuStayRecords,
  listVentilatorRecords,
  searchIcuBeds,
  searchIcuStays,
  searchIcuUnits,
  searchVentilators,
  updateIcuUnit,
  updateIcuAssessmentDraft,
  type IcuScope,
} from './icu-workflow.service';

function scope(auth: { organizationId: string; userId: string }): IcuScope {
  return { organizationId: auth.organizationId, authUserId: auth.userId };
}

function key(req: NextRequest): string {
  return req.headers.get('Idempotency-Key') ?? '';
}

function permissionForRecord(type: string) {
  return type === 'monitoring'
    ? PERMISSIONS.ICU_MONITORING
    : PERMISSIONS.ICU_CARE;
}

export async function icuUnitsHandler(req: NextRequest) {
  try {
    const facilityId = new URL(req.url).searchParams.get('facilityId') ?? undefined;
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.READ, { facilityId });
      return successResponse(await searchIcuUnits(scope(auth), facilityId));
    }
    const body = await req.json();
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.CREATE, { facilityId: body?.facilityId });
    return successResponse(await createIcuUnit(scope(auth), body, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function updateIcuUnitHandler(req: NextRequest, unitId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.UPDATE);
    return successResponse(await updateIcuUnit(scope(auth), unitId, await req.json(), key(req)));
  } catch (error) { return errorResponse(error); }
}

export async function getIcuUnitHandler(req: NextRequest, unitId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.READ);
    return successResponse(await getIcuUnit(scope(auth), unitId));
  } catch (error) { return errorResponse(error); }
}

export async function icuStaysHandler(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const facilityId = url.searchParams.get('facilityId') ?? undefined;
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.READ, { facilityId });
      return successResponse(await searchIcuStays(scope(auth), facilityId, url.searchParams.get('status') ?? undefined, url.searchParams.get('patientId') ?? undefined));
    }
    const body = await req.json();
    const auth = await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.CREATE, { facilityId: body?.facilityId });
    return successResponse(await createIcuStay(scope(auth), body, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function getIcuStayHandler(req: NextRequest, stayId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.READ);
    return successResponse(await getIcuStay(scope(auth), stayId));
  } catch (error) { return errorResponse(error); }
}

export async function actOnIcuStayHandler(req: NextRequest, stayId: string) {
  try {
    const body: unknown = await req.json();
    const auth = await getAuthContext(req);
    const facilityId = await getIcuStayFacilityId(scope(auth), stayId);
    await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.UPDATE, { facilityId });
    return successResponse(await actOnIcuStay(scope(auth), stayId, body, key(req)));
  } catch (error) { return errorResponse(error); }
}

export async function icuBedsHandler(req: NextRequest) {
  try {
    const url = new URL(req.url);
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.READ, { facilityId: url.searchParams.get('facilityId') });
      return successResponse(await searchIcuBeds(scope(auth), url.searchParams.get('facilityId') ?? undefined, url.searchParams.get('icuUnitId') ?? undefined));
    }
    const body = await req.json();
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.CREATE);
    return successResponse(await createIcuBed(scope(auth), body, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function icuStayRecordsHandler(req: NextRequest, stayId: string, recordType: string) {
  try {
    const permission = permissionForRecord(recordType);
    const actorAuth = await getAuthContext(req);
    const facilityId = await getIcuStayFacilityId(scope(actorAuth), stayId);
    if (req.method === 'GET') {
      const auth = await requirePermission(req, permission.READ, { facilityId });
      return successResponse(await listIcuStayRecords(scope(auth), stayId, recordType));
    }
    const auth = await requirePermission(req, permission.CREATE, { facilityId });
    return successResponse(await createIcuStayRecord(scope(auth), stayId, recordType, await req.json(), key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function icuStayVentilatorAssignmentsHandler(req: NextRequest, stayId: string) {
  try {
    const auth = await getAuthContext(req);
    const facilityId = await getIcuStayFacilityId(scope(auth), stayId);
    await requirePermission(req, PERMISSIONS.ICU_CARE.READ, { facilityId });
    return successResponse(await listIcuStayVentilatorAssignments(scope(auth), stayId));
  } catch (error) { return errorResponse(error); }
}

export async function finalizeAssessmentHandler(req: NextRequest, stayId: string, assessmentId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_CARE.UPDATE);
    return successResponse(await finalizeIcuAssessment(scope(auth), stayId, assessmentId, key(req)));
  } catch (error) { return errorResponse(error); }
}

export async function updateIcuAssessmentDraftHandler(req: NextRequest, stayId: string, assessmentId: string) {
  try {
    const auth = await getAuthContext(req);
    const facilityId = await getIcuStayFacilityId(scope(auth), stayId);
    await requirePermission(req, PERMISSIONS.ICU_CARE.UPDATE, { facilityId });
    return successResponse(await updateIcuAssessmentDraft(scope(auth), stayId, assessmentId, await req.json(), key(req)));
  } catch (error) { return errorResponse(error); }
}

export async function acknowledgeHandoverHandler(req: NextRequest, stayId: string, handoverId: string) {
  try {
    const auth = await getAuthContext(req);
    const facilityId = await getIcuStayFacilityId(scope(auth), stayId);
    await requirePermission(req, PERMISSIONS.ICU_CARE.UPDATE, { facilityId });
    return successResponse(await acknowledgeIcuHandover(scope(auth), stayId, handoverId, key(req)));
  } catch (error) { return errorResponse(error); }
}

export async function ventilatorsHandler(req: NextRequest) {
  try {
    const url = new URL(req.url);
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.ICU_CARE.READ, { facilityId: url.searchParams.get('facilityId') });
      return successResponse(await searchVentilators(scope(auth), url.searchParams.get('facilityId') ?? undefined));
    }
    const body = await req.json();
    const auth = await requirePermission(req, PERMISSIONS.ICU_CARE.CREATE, { facilityId: body?.facilityId });
    return successResponse(await createVentilator(scope(auth), body, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ventilatorRecordsHandler(req: NextRequest, assignmentId: string, type: string) {
  try {
    if (type !== 'settings' && type !== 'events') throw new NotFoundError('Unsupported ventilator record type.');
    const parsedType = type as 'settings' | 'events';
    const auth = await getAuthContext(req);
    const facilityId = await getVentilatorAssignmentFacilityId(scope(auth), assignmentId);
    if (req.method === 'GET') {
      await requirePermission(req, PERMISSIONS.ICU_CARE.READ, { facilityId });
      return successResponse(await listVentilatorRecords(scope(auth), assignmentId, parsedType));
    }
    await requirePermission(req, PERMISSIONS.ICU_CARE.CREATE, { facilityId });
    const body = await req.json() as Record<string, unknown>;
    return successResponse(await createVentilatorRecord(scope(auth), parsedType, { ...body, ventilatorAssignmentId: assignmentId }, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}
