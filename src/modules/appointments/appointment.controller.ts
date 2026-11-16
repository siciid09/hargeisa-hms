import { NextRequest } from 'next/server';
import { requireAnyPermission, requirePermission } from '@/lib/authorization';
import { getAuthContext } from '@/lib/auth';
import { PERMISSIONS } from '@/lib/permission-codes';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { successResponse, errorResponse } from '@/lib/response';
import * as service from './appointment.service';
import { appointmentAvailabilitySchema, createAppointmentSchema, updateAppointmentSchema } from './appointment.validation';

export async function createAppointmentHandler(req: NextRequest) {
  try {
    const rawBody = await req.json();
    const parsed = createAppointmentSchema.safeParse(rawBody);
    if (!parsed.success) throw new ValidationError('Invalid appointment data.', parsed.error.issues);
    const body = parsed.data;
    const facilityId = typeof body === 'object' && body !== null && typeof body.facilityId === 'string' ? body.facilityId : null;
    const departmentId = typeof body === 'object' && body !== null && typeof body.departmentId === 'string' ? body.departmentId : null;
    const auth = await requirePermission(req, PERMISSIONS.APPOINTMENTS.CREATE, { facilityId, departmentId });
    const appointment = await service.createAppointmentService(auth.organizationId, body, auth.userId);
    return successResponse(appointment, 201);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchAppointmentsHandler(req: NextRequest) {
  try {
    const facilityId = req.nextUrl.searchParams.get('facilityId');
    const departmentId = req.nextUrl.searchParams.get('departmentId');
    const auth = await requirePermission(req, PERMISSIONS.APPOINTMENTS.READ, { facilityId, departmentId });
    const searchParams = Object.fromEntries(req.nextUrl.searchParams.entries());
    const result = await service.searchAppointmentsService(auth.organizationId, searchParams);
    return successResponse(result.data, 200, result.meta);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getAppointmentHandler(req: NextRequest, { appointmentId }: { appointmentId: string }) {
  try {
    const auth = await getAuthContext(req);
    const scope = await service.getAppointmentScopeService(auth.organizationId, appointmentId);
    if (!scope) throw new NotFoundError(`Appointment '${appointmentId}' was not found in this organization.`);
    await requirePermission(req, PERMISSIONS.APPOINTMENTS.READ, { facilityId: scope.facility_id, departmentId: scope.department_id });
    const appointment = await service.getAppointmentService(auth.organizationId, appointmentId);
    return successResponse(appointment);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getAppointmentHistoryHandler(req: NextRequest, { appointmentId }: { appointmentId: string }) {
  try {
    const auth = await getAuthContext(req);
    const scope = await service.getAppointmentScopeService(auth.organizationId, appointmentId);
    if (!scope) throw new NotFoundError(`Appointment '${appointmentId}' was not found in this organization.`);
    await requirePermission(req, PERMISSIONS.APPOINTMENTS.READ, { facilityId: scope.facility_id, departmentId: scope.department_id });
    return successResponse(await service.getAppointmentHistoryService(auth.organizationId, appointmentId));
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateAppointmentHandler(req: NextRequest, { appointmentId }: { appointmentId: string }) {
  try {
    const auth = await getAuthContext(req);
    const scope = await service.getAppointmentScopeService(auth.organizationId, appointmentId);
    if (!scope) throw new NotFoundError(`Appointment '${appointmentId}' was not found in this organization.`);
    await requirePermission(req, PERMISSIONS.APPOINTMENTS.UPDATE, { facilityId: scope.facility_id, departmentId: scope.department_id });
    const rawBody = await req.json();
    const parsed = updateAppointmentSchema.safeParse(rawBody);
    if (!parsed.success) throw new ValidationError('Invalid appointment update data.', parsed.error.issues);
    const body = parsed.data;
    const targetFacilityId = body.facilityId ?? scope.facility_id;
    const targetDepartmentId = body.departmentId ?? scope.department_id;
    if (targetFacilityId !== scope.facility_id || targetDepartmentId !== scope.department_id) {
      await requirePermission(req, PERMISSIONS.APPOINTMENTS.UPDATE, { facilityId: targetFacilityId, departmentId: targetDepartmentId });
    }
    const appointment = await service.updateAppointmentService(auth.organizationId, appointmentId, body, auth.userId);
    return successResponse(appointment);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getAvailabilityHandler(req: NextRequest) {
  try {
    const request = Object.fromEntries(req.nextUrl.searchParams.entries());
    const parsed = appointmentAvailabilitySchema.safeParse(request);
    if (!parsed.success) throw new ValidationError('Invalid availability request.', parsed.error.issues);
    const facilityId = parsed.data.facilityId;
    const departmentId = parsed.data.departmentId;
    const { organizationId } = await requireAnyPermission(req, [PERMISSIONS.APPOINTMENTS.CREATE, PERMISSIONS.APPOINTMENTS.UPDATE], { facilityId, departmentId });
    const availability = await service.getAvailabilityService(organizationId, parsed.data);
    return successResponse(availability, 200);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getAppointmentFiltersHandler(req: NextRequest) {
  try {
    const { organizationId } = await requirePermission(req, PERMISSIONS.APPOINTMENTS.READ);
    return successResponse(await service.getAppointmentFiltersService(organizationId));
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
