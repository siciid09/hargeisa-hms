import type { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import * as service from './ambulance.service';

function scope(auth: { organizationId: string; userId: string }) {
  return { organizationId: auth.organizationId, authUserId: auth.userId };
}

function idempotencyKey(req: NextRequest) {
  return req.headers.get('Idempotency-Key') ?? '';
}

async function json(req: NextRequest): Promise<unknown> {
  try { return await req.json(); }
  catch { throw new ValidationError('Request body must be valid JSON.'); }
}

function bodyRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ValidationError('A JSON object is required.');
  return value as Record<string, unknown>;
}

async function resourceFacility(
  req: NextRequest,
  getScope: (organizationId: string, id: string) => Promise<{ facility_id: string } | null>,
  id: string,
  permission: string,
) {
  const auth = await getAuthContext(req);
  const resource = await getScope(auth.organizationId, id);
  if (!resource) throw new NotFoundError('The requested Ambulance resource was not found in this organization.');
  await requirePermission(req, permission as typeof PERMISSIONS.AMBULANCE.READ, { facilityId: resource.facility_id });
  return auth;
}

/** Trip work: full ambulance update, or the driver's narrow "ambulance trips" permission. */
async function tripWork(
  req: NextRequest,
  getScope: (organizationId: string, id: string) => Promise<{ facility_id: string } | null>,
  id: string,
) {
  try { return await resourceFacility(req, getScope, id, PERMISSIONS.AMBULANCE.UPDATE); }
  catch (error) {
    if (error instanceof ForbiddenError) return resourceFacility(req, getScope, id, PERMISSIONS.AMBULANCE.TRIP);
    throw error;
  }
}

export async function ambulanceFacilitiesHandler(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    return successResponse(await service.listAuthorizedFacilities(auth));
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceStaffHandler(req: NextRequest) {
  try {
    const facilityId = service.validateFacilityId(req.nextUrl.searchParams.get('facilityId'));
    const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.UPDATE, { facilityId });
    return successResponse(await service.searchStaff(auth.organizationId, facilityId, req.nextUrl.searchParams.get('search') ?? ''));
  } catch (error) { return errorResponse(error); }
}

export async function ambulancePatientsHandler(req: NextRequest) {
  try {
    const facilityId = service.validateFacilityId(req.nextUrl.searchParams.get('facilityId'));
    const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.CREATE, { facilityId });
    return successResponse(await service.searchPatients(auth.organizationId, facilityId, req.nextUrl.searchParams.get('search') ?? ''));
  } catch (error) { return errorResponse(error); }
}

export async function ambulancesHandler(req: NextRequest) {
  try {
    const params = req.nextUrl.searchParams;
    if (req.method === 'GET') {
      const facilityId = service.validateFacilityId(params.get('facilityId'));
      const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.READ, { facilityId });
      const result = await service.searchAmbulances(auth, params);
      return successResponse(result.data, 200, result.meta);
    }
    const body = bodyRecord(await json(req));
    const facilityId = service.validateFacilityId(body.facilityId);
    const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.CREATE, { facilityId });
    return successResponse(await service.createAmbulance(scope(auth), idempotencyKey(req), body), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceItemHandler(req: NextRequest, ambulanceId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getAmbulanceScope, ambulanceId, PERMISSIONS.AMBULANCE.READ);
      return successResponse(await service.getAmbulance(auth.organizationId, ambulanceId));
    }
    const auth = await resourceFacility(req, service.getAmbulanceScope, ambulanceId, PERMISSIONS.AMBULANCE.UPDATE);
    const facility = await service.getAmbulanceScope(auth.organizationId, ambulanceId);
    if (!facility) throw new NotFoundError('Ambulance was not found in this organization.');
    return successResponse(await service.updateAmbulance(scope(auth), ambulanceId, facility.facility_id, idempotencyKey(req), await json(req)));
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceCrewHandler(req: NextRequest, ambulanceId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getAmbulanceScope, ambulanceId, PERMISSIONS.AMBULANCE.READ);
      return successResponse(await service.listCrew(auth, ambulanceId));
    }
    const auth = await resourceFacility(req, service.getAmbulanceScope, ambulanceId, PERMISSIONS.AMBULANCE.UPDATE);
    const facility = await service.getAmbulanceScope(auth.organizationId, ambulanceId);
    if (!facility) throw new NotFoundError('Ambulance was not found in this organization.');
    return successResponse(await service.assignCrew(scope(auth), ambulanceId, facility.facility_id, idempotencyKey(req), await json(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceCrewAssignmentHandler(req: NextRequest, assignmentId: string) {
  try {
    const auth = await resourceFacility(req, service.getCrewAssignmentScope, assignmentId, PERMISSIONS.AMBULANCE.UPDATE);
    const facility = await service.getCrewAssignmentScope(auth.organizationId, assignmentId);
    if (!facility) throw new NotFoundError('Crew assignment was not found in this organization.');
    return successResponse(await service.endCrewAssignment(scope(auth), assignmentId, facility.facility_id, idempotencyKey(req), await json(req)));
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceChecksHandler(req: NextRequest, ambulanceId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getAmbulanceScope, ambulanceId, PERMISSIONS.AMBULANCE.READ);
      const result = await service.listChecks(auth, ambulanceId, req.nextUrl.searchParams);
      return successResponse(result.data, 200, result.meta);
    }
    const auth = await tripWork(req, service.getAmbulanceScope, ambulanceId);
    const facility = await service.getAmbulanceScope(auth.organizationId, ambulanceId);
    if (!facility) throw new NotFoundError('Ambulance was not found in this organization.');
    return successResponse(await service.recordCheck(scope(auth), ambulanceId, facility.facility_id, idempotencyKey(req), await json(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceRequestsHandler(req: NextRequest) {
  try {
    if (req.method === 'GET') {
      const facilityId = service.validateFacilityId(req.nextUrl.searchParams.get('facilityId'));
      const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.READ, { facilityId });
      const result = await service.listRequests(auth, req.nextUrl.searchParams);
      return successResponse(result.data, 200, result.meta);
    }
    const body = bodyRecord(await json(req));
    const facilityId = service.validateFacilityId(body.facilityId);
    const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.CREATE, { facilityId });
    return successResponse(await service.createRequest(scope(auth), idempotencyKey(req), body), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceRequestItemHandler(req: NextRequest, requestId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getRequestScope, requestId, PERMISSIONS.AMBULANCE.READ);
      return successResponse(await service.getRequest(auth.organizationId, requestId));
    }
    const auth = await resourceFacility(req, service.getRequestScope, requestId, PERMISSIONS.AMBULANCE.UPDATE);
    const facility = await service.getRequestScope(auth.organizationId, requestId);
    if (!facility) throw new NotFoundError('Transport request was not found in this organization.');
    return successResponse(await service.updateRequest(scope(auth), requestId, facility.facility_id, idempotencyKey(req), await json(req)));
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceDispatchHandler(req: NextRequest, requestId: string) {
  try {
    const auth = await resourceFacility(req, service.getRequestScope, requestId, PERMISSIONS.AMBULANCE.UPDATE);
    const facility = await service.getRequestScope(auth.organizationId, requestId);
    if (!facility) throw new NotFoundError('Transport request was not found in this organization.');
    return successResponse(await service.dispatchRequest(scope(auth), requestId, facility.facility_id, idempotencyKey(req), await json(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceDispatchesHandler(req: NextRequest) {
  try {
    const facilityId = service.validateFacilityId(req.nextUrl.searchParams.get('facilityId'));
    const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.READ, { facilityId });
    const result = await service.listDispatches(auth, req.nextUrl.searchParams);
    return successResponse(result.data, 200, result.meta);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceTripsHandler(req: NextRequest) {
  try {
    const facilityId = service.validateFacilityId(req.nextUrl.searchParams.get('facilityId'));
    const auth = await requirePermission(req, PERMISSIONS.AMBULANCE.READ, { facilityId });
    const result = await service.listTrips(auth, req.nextUrl.searchParams);
    return successResponse(result.data, 200, result.meta);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceTripItemHandler(req: NextRequest, tripId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getTripScope, tripId, PERMISSIONS.AMBULANCE.READ);
      return successResponse(await service.getTrip(auth.organizationId, tripId));
    }
    const auth = await tripWork(req, service.getTripScope, tripId);
    const facility = await service.getTripScope(auth.organizationId, tripId);
    if (!facility) throw new NotFoundError('Transport trip was not found in this organization.');
    return successResponse(await service.updateTrip(scope(auth), tripId, facility.facility_id, idempotencyKey(req), await json(req)));
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceHandoversHandler(req: NextRequest, tripId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getTripScope, tripId, PERMISSIONS.AMBULANCE.READ);
      return successResponse(await service.listHandovers(auth, tripId));
    }
    const auth = await tripWork(req, service.getTripScope, tripId);
    const facility = await service.getTripScope(auth.organizationId, tripId);
    if (!facility) throw new NotFoundError('Transport trip was not found in this organization.');
    return successResponse(await service.createHandover(scope(auth), tripId, facility.facility_id, idempotencyKey(req), await json(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceHandoverAcknowledgeHandler(req: NextRequest, tripId: string, handoverId: string) {
  try {
    const auth = await resourceFacility(req, service.getHandoverScope, handoverId, PERMISSIONS.AMBULANCE.UPDATE);
    const facility = await service.getHandoverScope(auth.organizationId, handoverId);
    if (!facility) throw new NotFoundError('Ambulance handover was not found in this organization.');
    return successResponse(await service.acknowledgeHandover(scope(auth), tripId, handoverId, facility.facility_id, idempotencyKey(req), await json(req)));
  } catch (error) { return errorResponse(error); }
}

// Fuel / trip log and equipment per ambulance (backlog 2026-11-21 item 8).
export async function ambulanceUsageHandler(req: NextRequest, ambulanceId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getAmbulanceScope, ambulanceId, PERMISSIONS.AMBULANCE.READ);
      const result = await service.listUsage(auth, ambulanceId, req.nextUrl.searchParams);
      return successResponse(result.data, 200, result.meta);
    }
    const auth = await tripWork(req, service.getAmbulanceScope, ambulanceId);
    const facility = await service.getAmbulanceScope(auth.organizationId, ambulanceId);
    if (!facility) throw new NotFoundError('Ambulance was not found in this organization.');
    return successResponse(await service.recordUsage(scope(auth), ambulanceId, facility.facility_id, idempotencyKey(req), await json(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function ambulanceEquipmentHandler(req: NextRequest, ambulanceId: string) {
  try {
    if (req.method === 'GET') {
      const auth = await resourceFacility(req, service.getAmbulanceScope, ambulanceId, PERMISSIONS.AMBULANCE.READ);
      return successResponse(await service.listEquipment(auth, ambulanceId));
    }
    const auth = await tripWork(req, service.getAmbulanceScope, ambulanceId);
    const facility = await service.getAmbulanceScope(auth.organizationId, ambulanceId);
    if (!facility) throw new NotFoundError('Ambulance was not found in this organization.');
    return successResponse(await service.saveEquipment(scope(auth), ambulanceId, facility.facility_id, idempotencyKey(req), await json(req)), 201);
  } catch (error) { return errorResponse(error); }
}
