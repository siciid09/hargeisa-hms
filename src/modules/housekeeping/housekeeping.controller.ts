import { NextRequest } from 'next/server';
import { getAuthorizationContext, requirePermission } from '@/lib/authorization';
import type { PermissionCode } from '@/lib/permission-codes';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import {
  assignTask,
  cancelTask,
  completeTask,
  createTask,
  findTaskScope,
  getTaskDetail,
  listEligibleAssignees,
  listOptions,
  listTasks,
  reassignTask,
  resolveCreateTaskScope,
  returnTaskForRework,
  scheduleTask,
  startTask,
  verifyTask,
} from './housekeeping.service';
import {
  HousekeepingInputError,
  parseCreateTaskInput,
  parseHousekeepingListInput,
  parseHousekeepingScopeInput,
} from './housekeeping.validation';

function validationError(error: unknown): never {
  if (error instanceof HousekeepingInputError) throw new ValidationError(error.message);
  throw error;
}

async function readJson(req: NextRequest) {
  try { return await req.json() as unknown; }
  catch { throw new ValidationError('Request body must contain valid JSON.'); }
}

export async function createHousekeepingTaskHandler(req: NextRequest) {
  try {
    const base = await getAuthorizationContext(req);
    let input: ReturnType<typeof parseCreateTaskInput>;
    try { input = parseCreateTaskInput(await readJson(req)); }
    catch (error) { validationError(error); }
    const scope = await resolveCreateTaskScope(base, input);
    const auth = await requirePermission(req, PERMISSIONS.HOUSEKEEPING.CREATE, scope);
    return successResponse(await createTask(auth, input, req.headers.get('Idempotency-Key')), 201);
  } catch (error) { return errorResponse(error); }
}

export async function listHousekeepingTasksHandler(req: NextRequest) {
  try {
    const auth = await getAuthorizationContext(req);
    let input: ReturnType<typeof parseHousekeepingListInput>;
    try { input = parseHousekeepingListInput(req.nextUrl.searchParams); }
    catch (error) { validationError(error); }
    return successResponse(await listTasks(auth, input));
  } catch (error) { return errorResponse(error); }
}

export async function housekeepingOptionsHandler(req: NextRequest) {
  try {
    const auth = await getAuthorizationContext(req);
    return successResponse(await listOptions(auth));
  } catch (error) { return errorResponse(error); }
}

export async function housekeepingAssigneesHandler(req: NextRequest) {
  try {
    const auth = await getAuthorizationContext(req);
    let requestedScope: ReturnType<typeof parseHousekeepingScopeInput>;
    try { requestedScope = parseHousekeepingScopeInput(req.nextUrl.searchParams); }
    catch (error) { validationError(error); }
    const { facilityId: scopedFacilityId, departmentId: scopedDepartmentId } = await resolveCreateTaskScope(auth, {
      ...requestedScope,
      locationId: null,
      taskType: 'routine_cleaning',
      title: 'Assignee scope lookup',
      description: null,
      priority: 'standard',
    });
    const scopedAuth = await requirePermission(req, PERMISSIONS.HOUSEKEEPING.ASSIGN, {
      facilityId: scopedFacilityId,
      departmentId: scopedDepartmentId,
    });
    return successResponse(await listEligibleAssignees(scopedAuth, scopedFacilityId, scopedDepartmentId));
  } catch (error) { return errorResponse(error); }
}

export async function getHousekeepingTaskHandler(req: NextRequest, taskId: string) {
  try {
    const base = await getAuthorizationContext(req);
    const scope = await findTaskScope(base.organizationId, taskId);
    const auth = await requirePermission(req, PERMISSIONS.HOUSEKEEPING.READ, scope);
    return successResponse(await getTaskDetail(auth, taskId));
  } catch (error) { return errorResponse(error); }
}

type HousekeepingAction = 'schedule' | 'assign' | 'reassign' | 'start' | 'complete' | 'verify' | 'rework' | 'cancel';

function permissionForAction(action: HousekeepingAction): PermissionCode {
  switch (action) {
    case 'schedule': return PERMISSIONS.HOUSEKEEPING.SCHEDULE;
    case 'assign':
    case 'reassign': return PERMISSIONS.HOUSEKEEPING.ASSIGN;
    case 'start':
    case 'complete': return PERMISSIONS.HOUSEKEEPING.EXECUTE;
    case 'verify':
    case 'rework': return PERMISSIONS.HOUSEKEEPING.VERIFY;
    case 'cancel': return PERMISSIONS.HOUSEKEEPING.CANCEL;
  }
}

export async function housekeepingTaskActionHandler(req: NextRequest, taskId: string, action: HousekeepingAction) {
  try {
    const base = await getAuthorizationContext(req);
    const scope = await findTaskScope(base.organizationId, taskId);
    const auth = await requirePermission(req, permissionForAction(action), scope);
    const body = await readJson(req);
    let result;
    const key = req.headers.get('Idempotency-Key');
    switch (action) {
      case 'schedule': result = await scheduleTask(auth, taskId, body, key); break;
      case 'assign': result = await assignTask(auth, taskId, body, key); break;
      case 'reassign': result = await reassignTask(auth, taskId, body, key); break;
      case 'start': result = await startTask(auth, taskId, body, key); break;
      case 'complete': result = await completeTask(auth, taskId, body, key); break;
      case 'verify': result = await verifyTask(auth, taskId, body, key); break;
      case 'rework': result = await returnTaskForRework(auth, taskId, body, key); break;
      case 'cancel': result = await cancelTask(auth, taskId, body, key); break;
    }
    return successResponse(result);
  } catch (error) { return errorResponse(error); }
}
