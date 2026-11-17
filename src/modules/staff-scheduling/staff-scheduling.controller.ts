import type { NextRequest } from 'next/server';
import { errorResponse, successResponse } from '@/lib/response';
import { getAuthorizationContext, requireAnyPermission, requirePermission } from '@/lib/authorization';
import type { PermissionCode } from '@/lib/authorization.types';
import { ValidationError } from '@/lib/errors';
import * as scheduling from './staff-scheduling.service';

type RouteContext = { params?: Promise<{ path?: string[] }> };
// First path segments that are collections, not shift ids. The /attendance and /leave-requests
// routes reach this controller as path ['attendance'] / ['leave-requests']; without this guard the
// shift-by-id branch below caught them and answered 400 'shiftId must be a valid identifier'.
const COLLECTION_SEGMENTS = new Set(['attendance', 'leave-requests', 'assignees', 'context']);
const P = {
  scheduleRead: 'staff_scheduling.read', scheduleCreate: 'staff_scheduling.create', scheduleAssign: 'staff_scheduling.assign', scheduleUpdate: 'staff_scheduling.update', scheduleCancel: 'staff_scheduling.cancel',
  attendanceRead: 'attendance.read', attendanceClock: 'attendance.clock', correctionRequest: 'attendance.correction_request', correctionReview: 'attendance.correction_review',
  leaveRead: 'leave_requests.read', leaveCreate: 'leave_requests.create', leaveReview: 'leave_requests.review', leaveApprove: 'leave_requests.approve', leaveReject: 'leave_requests.reject', leaveCancel: 'leave_requests.cancel',
} as const;

async function readBody(req: NextRequest) {
  try {
    const value: unknown = await req.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Request body must be a JSON object.');
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Request body must contain valid JSON.');
  }
}
function requiredId(value: string | undefined, name: string) {
  if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new ValidationError(`${name} must be a valid identifier.`);
  return value;
}
function facility(value: string | null) { return requiredId(value ?? undefined, 'facilityId'); }
function department(value: unknown) { return requiredId(typeof value === 'string' ? value : undefined, 'departmentId'); }
async function authorize(req: NextRequest, permission: string, facilityId: string, departmentId?: string | null) {
  return requirePermission(req, permission as PermissionCode, { facilityId, departmentId: departmentId ?? null });
}

export async function handleStaffSchedulingRequest(req: NextRequest, context?: RouteContext) {
  try {
    const path = (await context?.params)?.path ?? [];
    const method = req.method.toUpperCase();
    const [first, second, third] = path;
    const key = req.headers.get('Idempotency-Key');
    const base = await getAuthorizationContext(req);

    if (!first && method === 'GET') {
      const facilityId = facility(req.nextUrl.searchParams.get('facilityId'));
      const departmentId=req.nextUrl.searchParams.get('departmentId');
      const auth = await authorize(req, P.scheduleRead, facilityId, departmentId?requiredId(departmentId,'departmentId'):null);
      return successResponse(await scheduling.listShifts(auth, req.nextUrl.searchParams));
    }
    if (!first && method === 'POST') {
      const body = await readBody(req); const facilityId = requiredId(typeof body.facilityId === 'string' ? body.facilityId : undefined, 'facilityId'); const departmentId = department(body.departmentId);
      const auth = await authorize(req, P.scheduleCreate, facilityId, departmentId);
      return successResponse(await scheduling.createShift(auth, body, key), 201);
    }
    if (first === 'assignees' && !second && method === 'GET') {
      const facilityId=facility(req.nextUrl.searchParams.get('facilityId'));const departmentId=requiredId(req.nextUrl.searchParams.get('departmentId')??undefined,'departmentId');
      const auth=await requireAnyPermission(req,[P.scheduleRead as PermissionCode,P.scheduleCreate as PermissionCode,P.scheduleAssign as PermissionCode],{facilityId,departmentId});
      return successResponse(await scheduling.listAssignableStaff(auth,req.nextUrl.searchParams));
    }
    if (first === 'context' && !second && method === 'GET') {
      const facilityId=facility(req.nextUrl.searchParams.get('facilityId'));const departmentValue=req.nextUrl.searchParams.get('departmentId');const departmentId=departmentValue?requiredId(departmentValue,'departmentId'):null;const auth=await requireAnyPermission(req,[P.scheduleRead as PermissionCode,P.scheduleCreate as PermissionCode,P.scheduleAssign as PermissionCode,P.scheduleUpdate as PermissionCode,P.scheduleCancel as PermissionCode],{facilityId,departmentId});
      return successResponse(await scheduling.schedulingContext(auth,facilityId,departmentId));
    }
    if (first && !second && method === 'GET' && !COLLECTION_SEGMENTS.has(first)) {
      const scope = await scheduling.findShiftScope(base.organizationId, first); const auth = await authorize(req, P.scheduleRead, scope.facility_id, scope.department_id);
      return successResponse(await scheduling.getShift(auth, first));
    }
    if (first && second && !third && method === 'POST' && ['reschedule','reassign','cancel','missed'].includes(second)) {
      const scope = await scheduling.findShiftScope(base.organizationId, first);
      const action = second === 'missed' ? 'mark_missed' : second as 'reschedule'|'reassign'|'cancel';
      const permission = action === 'reassign' ? P.scheduleAssign : action === 'reschedule' ? P.scheduleUpdate : P.scheduleCancel;
      const auth = await authorize(req, permission, scope.facility_id, scope.department_id);
      return successResponse(await scheduling.shiftAction(auth, first, action, await readBody(req), key));
    }

    if (first === 'attendance' && !second && method === 'GET') {
      const facilityId = facility(req.nextUrl.searchParams.get('facilityId'));const departmentValue=req.nextUrl.searchParams.get('departmentId');const departmentId=departmentValue?requiredId(departmentValue,'departmentId'):null;const auth = await authorize(req, P.attendanceRead, facilityId,departmentId);
      return successResponse(await scheduling.listAttendance(auth, req.nextUrl.searchParams));
    }
    if (first === 'attendance' && second === 'shifts' && !third && method === 'GET') {
      const facilityId=facility(req.nextUrl.searchParams.get('facilityId'));const auth=await authorize(req,P.attendanceClock,facilityId);
      return successResponse(await scheduling.listOwnClockableShifts(auth,req.nextUrl.searchParams));
    }
    if (first === 'attendance' && second === 'corrections' && !third && method === 'GET') {
      const facilityId=facility(req.nextUrl.searchParams.get('facilityId'));const departmentValue=req.nextUrl.searchParams.get('departmentId');const departmentId=departmentValue?requiredId(departmentValue,'departmentId'):null;const auth=await authorize(req,P.correctionReview,facilityId,departmentId);
      return successResponse(await scheduling.listAttendanceCorrections(auth,req.nextUrl.searchParams));
    }
    if (first === 'attendance' && second && !third && method === 'GET') {
      const scope=await scheduling.findAttendanceScope(base.organizationId,second);const auth=await authorize(req,P.attendanceRead,scope.facility_id,scope.department_id);
      return successResponse(await scheduling.getAttendance(auth,second));
    }
    if (first === 'attendance' && (second === 'clock-in' || second === 'clock-out') && !third && method === 'POST') {
      const body=await readBody(req);const shiftId=requiredId(typeof body.shiftId==='string'?body.shiftId:undefined,'shiftId');const scope=await scheduling.findShiftScope(base.organizationId,shiftId);
      const auth=await authorize(req,P.attendanceClock,scope.facility_id,scope.department_id);return successResponse(await scheduling.clock(auth,second==='clock-in'?'clock_in':'clock_out',body,key));
    }
    if (first === 'attendance' && second && third === 'correction-request' && method === 'POST') {
      const scope=await scheduling.findAttendanceScope(base.organizationId,second);const auth=await authorize(req,P.correctionRequest,scope.facility_id);
      return successResponse(await scheduling.requestAttendanceCorrection(auth,second,await readBody(req),key),201);
    }
    if (first === 'attendance' && second === 'corrections' && third && path[3] === 'review' && method === 'POST') {
      const actionData=await readBody(req);const action=actionData.action;
      if(action!=='approve'&&action!=='reject')throw new ValidationError('Correction review action must be approve or reject.');
      const scope=await scheduling.findCorrectionScope(base.organizationId,third);const auth=await authorize(req,P.correctionReview,scope.facility_id,scope.department_id);
      return successResponse(await scheduling.reviewAttendanceCorrection(auth,third,action,actionData,key));
    }

    if (first === 'leave-requests' && !second && method === 'GET') {
      const facilityId=facility(req.nextUrl.searchParams.get('facilityId'));const auth=await authorize(req,P.leaveRead,facilityId);return successResponse(await scheduling.listLeaveRequests(auth,req.nextUrl.searchParams));
    }
    if (first === 'leave-requests' && !second && method === 'POST') {
      const body=await readBody(req);const facilityId=requiredId(typeof body.facilityId==='string'?body.facilityId:undefined,'facilityId');const auth=await authorize(req,P.leaveCreate,facilityId);return successResponse(await scheduling.createLeaveRequest(auth,body,key),201);
    }
    if (first === 'leave-requests' && second && !third && method === 'GET') {
      const scope=await scheduling.findLeaveScope(base.organizationId,second);const auth=await authorize(req,P.leaveRead,scope.facility_id);return successResponse(await scheduling.getLeaveRequest(auth,second));
    }
    if (first === 'leave-requests' && second && third && !path[3] && method === 'POST' && ['review','approve','reject','cancel'].includes(third)) {
      const scope=await scheduling.findLeaveScope(base.organizationId,second);const permission=third==='review'?P.leaveReview:third==='approve'?P.leaveApprove:third==='reject'?P.leaveReject:P.leaveCancel;const auth=await authorize(req,permission,scope.facility_id);
      return successResponse(await scheduling.leaveAction(auth,second,third as 'review'|'approve'|'reject'|'cancel',await readBody(req),key));
    }
    throw new ValidationError('Unknown Staff Scheduling endpoint.');
  } catch (error) { return errorResponse(error); }
}
