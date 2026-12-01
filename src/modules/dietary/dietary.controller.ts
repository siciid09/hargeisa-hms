import { hospitalToday } from '@/lib/dates';
import { NextRequest } from 'next/server';
import { requireAnyPermission, requirePermission } from '@/lib/authorization';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { PERMISSIONS } from '@/lib/permission-codes';
import { getAuthContext } from '@/lib/auth';
import {
  addDietaryEligibleWard,
  changeDietaryOrderVersion,
  clarifyDietaryService,
  correctDietaryOrder,
  createDietaryCatalogItem,
  createDietaryClinicalHold,
  createDietaryMealWindow,
  createDietaryOrder,
  discontinueDietaryOrder,
  getDietaryAdmissionScope,
  getDietaryOrderHistory,
  getDietaryResourceScope,
  getDietaryServiceHistory,
  listDietaryAccessScopes,
  listDietaryAdmissionCandidates,
  listDietaryHolds,
  listDietaryOptions,
  listDietaryOrders,
  listDietaryQueue,
  listDietaryServices,
  prepareDietaryMeal,
  releaseDietaryClinicalHold,
  saveDietaryConfiguration,
  transitionDietaryMealService,
  holdOrNotServeDueMeal,
  updateDietaryCatalogItem,
  updateDietaryEligibleWard,
  updateDietaryMealWindow,
} from './dietary.service';

type Body = Record<string, unknown>;

async function parseBody(req: NextRequest): Promise<Body> {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('object');
    return body as Body;
  } catch { throw new ValidationError('Request body must be a valid JSON object.'); }
}

function uuid(value: string | null, label: string, optional = false): string | undefined {
  if (optional && !value) return undefined;
  if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new ValidationError(`${label} must be a valid identifier.`);
  return value;
}

function pageNumber(value: string | null, fallback: number) {
  if (value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new ValidationError('Page and limit must be positive whole numbers.');
  return number;
}

function dateValue(value: string | null, label: string, fallbackToday = false) {
  const candidate = value ?? (fallbackToday ? hospitalToday() : null);
  if (!candidate || !/^\d{4}-\d{2}-\d{2}$/.test(candidate) || Number.isNaN(Date.parse(`${candidate}T00:00:00Z`))) throw new ValidationError(`${label} must use YYYY-MM-DD.`);
  return candidate;
}

function idempotency(req: NextRequest) {
  const key = req.headers.get('Idempotency-Key');
  if (!key || key.trim().length < 8 || key.trim().length > 200) throw new ValidationError('Idempotency-Key is required and must contain 8 to 200 characters.');
  return { idempotencyKey: key.trim(), requestId: req.headers.get('X-Request-Id')?.slice(0, 160) };
}

async function resourcePermission(req: NextRequest, kind: 'order'|'service'|'hold'|'catalog'|'meal-window'|'eligible-ward', id: string, permission: typeof PERMISSIONS.DIETARY[keyof typeof PERMISSIONS.DIETARY]) {
  const auth = await getAuthContext(req);
  const scope = await getDietaryResourceScope(auth.organizationId, kind, id);
  return requirePermission(req, permission, { facilityId: scope.facilityId, departmentId: scope.departmentId });
}

async function execute(work: () => Promise<Response>) {
  try { return await work(); } catch (error) { return errorResponse(error); }
}

export function dietaryQueueHandler(req: NextRequest) {
  return execute(async () => {
    const params = new URL(req.url).searchParams;
    const facilityId = uuid(req.headers.get('X-Facility-Id') ?? params.get('facilityId'), 'Facility ID')!;
    const departmentId = uuid(params.get('departmentId'), 'Department ID', true);
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.READ, { facilityId, departmentId });
    const mealWindowId = uuid(params.get('mealWindowId'), 'Meal window ID')!;
    const result = await listDietaryQueue(auth.organizationId, {
      facilityId, mealWindowId, serviceDate: dateValue(params.get('serviceDate'), 'Service date', true),
      page: pageNumber(params.get('page'), 1), limit: pageNumber(params.get('limit'), 25),
      search: params.get('search')?.trim().slice(0, 120) || undefined, departmentId,
      state: params.get('state') || undefined, holdsOnly: params.get('holdsOnly') === 'true', clarificationOnly: params.get('clarificationOnly') === 'true',
    });
    return successResponse(result, 200, { total: result.total, page: result.page, limit: result.limit, totalPages: result.totalPages });
  });
}

export function dietaryAccessScopesHandler(req: NextRequest) {
  return execute(async()=>{const auth=await getAuthContext(req);return successResponse(await listDietaryAccessScopes(auth.organizationId,auth.userId));});
}

export function dietaryAdmissionCandidatesHandler(req: NextRequest) {
  return execute(async()=>{
    const params=new URL(req.url).searchParams;const facilityId=uuid(req.headers.get('X-Facility-Id')??params.get('facilityId'),'Facility ID')!;
    const departmentId=uuid(params.get('departmentId'),'Department ID',true);const auth=await requireAnyPermission(req,[PERMISSIONS.DIETARY.READ,PERMISSIONS.DIETARY.ORDER_CREATE],{facilityId,departmentId});
    return successResponse(await listDietaryAdmissionCandidates(auth.organizationId,facilityId,{page:pageNumber(params.get('page'),1),limit:pageNumber(params.get('limit'),25),search:params.get('search')?.trim().slice(0,120)||undefined,departmentId}));
  });
}

export function dietaryOrdersHandler(req: NextRequest) {
  return execute(async () => {
    if (req.method === 'GET') {
      const params = new URL(req.url).searchParams;
      const facilityId = uuid(req.headers.get('X-Facility-Id') ?? params.get('facilityId'), 'Facility ID')!;
      const departmentId=uuid(params.get('departmentId'),'Department ID',true);
      const auth = await requirePermission(req, PERMISSIONS.DIETARY.READ, { facilityId,departmentId });
      return successResponse(await listDietaryOrders(auth.organizationId, facilityId, pageNumber(params.get('page'), 1), pageNumber(params.get('limit'), 25),departmentId));
    }
    const body = await parseBody(req);
    const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const admissionId=uuid(typeof body.admissionId==='string'?body.admissionId:null,'Admission ID')!;
    const organizationId=(await getAuthContext(req)).organizationId;const scope=await getDietaryAdmissionScope(organizationId,admissionId);
    if(scope.facility_id!==facilityId)throw new NotFoundError('The active admission was not found in this facility.');
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.ORDER_CREATE, { facilityId,departmentId:scope.department_id });
    return successResponse(await createDietaryOrder(auth.organizationId, auth.userId, body, idempotency(req)), 201);
  });
}

export function dietaryOrderHistoryHandler(req: NextRequest, orderId: string) {
  return execute(async () => {
    const auth = await resourcePermission(req, 'order', orderId, PERMISSIONS.DIETARY.READ);
    return successResponse(await getDietaryOrderHistory(auth.organizationId, orderId));
  });
}

export function dietaryOrderActionHandler(req: NextRequest, orderId: string, action: string) {
  return execute(async () => {
    const permission = action === 'change' || action === 'correct' ? PERMISSIONS.DIETARY.ORDER_UPDATE : action === 'discontinue' ? PERMISSIONS.DIETARY.ORDER_DISCONTINUE : null;
    if (!permission) throw new ValidationError('Unsupported diet-order action.');
    const auth = await resourcePermission(req, 'order', orderId, permission);
    const body = await parseBody(req); const meta = idempotency(req);
    if (action === 'change') return successResponse(await changeDietaryOrderVersion(auth.organizationId, auth.userId, orderId, body, meta));
    if (action === 'correct') return successResponse(await correctDietaryOrder(auth.organizationId, auth.userId, orderId, body, meta));
    return successResponse(await discontinueDietaryOrder(auth.organizationId, auth.userId, orderId, body, meta));
  });
}

export function dietaryHoldsHandler(req: NextRequest) {
  return execute(async () => {
    if (req.method === 'GET') {
      const params = new URL(req.url).searchParams;
      const facilityId = uuid(req.headers.get('X-Facility-Id') ?? params.get('facilityId'), 'Facility ID')!;
      const departmentId=uuid(params.get('departmentId'),'Department ID',true);
      const auth = await requirePermission(req, PERMISSIONS.DIETARY.HOLD_READ, { facilityId,departmentId });
      return successResponse(await listDietaryHolds(auth.organizationId, facilityId, uuid(params.get('admissionId'), 'Admission ID', true),departmentId));
    }
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const admissionId=uuid(typeof body.admissionId==='string'?body.admissionId:null,'Admission ID')!;const organizationId=(await getAuthContext(req)).organizationId;
    const scope=await getDietaryAdmissionScope(organizationId,admissionId);if(scope.facility_id!==facilityId)throw new NotFoundError('The active admission was not found in this facility.');
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.HOLD_MANAGE, { facilityId,departmentId:scope.department_id });
    return successResponse(await createDietaryClinicalHold(auth.organizationId, auth.userId, body, idempotency(req)), 201);
  });
}

export function dietaryHoldReleaseHandler(req: NextRequest, holdId: string) {
  return execute(async () => {
    const auth = await resourcePermission(req, 'hold', holdId, PERMISSIONS.DIETARY.HOLD_RELEASE);
    return successResponse(await releaseDietaryClinicalHold(auth.organizationId, auth.userId, holdId, await parseBody(req), idempotency(req)));
  });
}

export function dietaryClarificationsHandler(req: NextRequest) {
  return execute(async () => {
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const admissionId=uuid(typeof body.admissionId==='string'?body.admissionId:null,'Admission ID')!;const organizationId=(await getAuthContext(req)).organizationId;
    const scope=await getDietaryAdmissionScope(organizationId,admissionId);if(scope.facility_id!==facilityId)throw new NotFoundError('The active admission was not found in this facility.');
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.CLINICAL_REVIEW, { facilityId,departmentId:scope.department_id });
    return successResponse(await clarifyDietaryService(auth.organizationId, auth.userId, body, idempotency(req)), 201);
  });
}

export function dietaryServicePrepareHandler(req: NextRequest) {
  return execute(async () => {
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const admissionId=uuid(typeof body.admissionId==='string'?body.admissionId:null,'Admission ID')!;const organizationId=(await getAuthContext(req)).organizationId;
    const scope=await getDietaryAdmissionScope(organizationId,admissionId);if(scope.facility_id!==facilityId)throw new NotFoundError('The active admission was not found in this facility.');
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.SERVICE_PREPARE, { facilityId,departmentId:scope.department_id });
    return successResponse(await prepareDietaryMeal(auth.organizationId, auth.userId, body, idempotency(req)), 201);
  });
}

export function dietaryDueOutcomeHandler(req: NextRequest, action: string) {
  return execute(async () => {
    const state = action === 'hold' ? 'held' : action === 'not-served' ? 'not_served' : null;
    if (!state) throw new ValidationError('Unsupported due-meal action.');
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const admissionId=uuid(typeof body.admissionId==='string'?body.admissionId:null,'Admission ID')!;const organizationId=(await getAuthContext(req)).organizationId;
    const scope=await getDietaryAdmissionScope(organizationId,admissionId);if(scope.facility_id!==facilityId)throw new NotFoundError('The active admission was not found in this facility.');
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.SERVICE_HOLD, { facilityId,departmentId:scope.department_id });
    return successResponse(await holdOrNotServeDueMeal(auth.organizationId, auth.userId, body, idempotency(req), state), 201);
  });
}

export function dietaryServiceListHandler(req: NextRequest) {
  return execute(async () => {
    const params = new URL(req.url).searchParams;
    const facilityId = uuid(req.headers.get('X-Facility-Id') ?? params.get('facilityId'), 'Facility ID')!;
    const departmentId=uuid(params.get('departmentId'),'Department ID',true);
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.READ, { facilityId,departmentId });
    return successResponse(await listDietaryServices(auth.organizationId, facilityId, uuid(params.get('admissionId'), 'Admission ID', true),departmentId,pageNumber(params.get('page'),1),pageNumber(params.get('limit'),25)));
  });
}

export function dietaryServiceActionHandler(req: NextRequest, serviceId: string, action: string) {
  return execute(async () => {
    const permission = ({ dispatch: PERMISSIONS.DIETARY.SERVICE_DISPATCH, deliver: PERMISSIONS.DIETARY.SERVICE_DELIVER,
      hold: PERMISSIONS.DIETARY.SERVICE_HOLD, 'not-served': PERMISSIONS.DIETARY.SERVICE_HOLD,
      refused: PERMISSIONS.DIETARY.SERVICE_HOLD, absent: PERMISSIONS.DIETARY.SERVICE_HOLD,
      correct: PERMISSIONS.DIETARY.SERVICE_CORRECT, acknowledge: PERMISSIONS.DIETARY.SERVICE_ACKNOWLEDGE,
      resume: PERMISSIONS.DIETARY.HOLD_RELEASE } as const)[action as 'dispatch'|'deliver'|'hold'|'not-served'|'refused'|'absent'|'correct'|'acknowledge'|'resume'];
    if (!permission) throw new ValidationError('Unsupported meal-service action.');
    const auth = await resourcePermission(req, 'service', serviceId, permission);
    return successResponse(await transitionDietaryMealService(auth.organizationId, auth.userId, serviceId, action as 'dispatch'|'deliver'|'hold'|'not-served'|'refused'|'absent'|'correct'|'acknowledge'|'resume', await parseBody(req), idempotency(req)));
  });
}

export function dietaryServiceHistoryHandler(req: NextRequest, serviceId: string) {
  return execute(async () => {
    const auth = await resourcePermission(req, 'service', serviceId, PERMISSIONS.DIETARY.READ);
    return successResponse(await getDietaryServiceHistory(auth.organizationId, serviceId));
  });
}

export function dietaryOptionsHandler(req: NextRequest) {
  return execute(async () => {
    const params = new URL(req.url).searchParams; const facilityId = uuid(req.headers.get('X-Facility-Id') ?? params.get('facilityId'), 'Facility ID')!;
    const departmentId=uuid(params.get('departmentId'),'Department ID',true);
    const auth = await requireAnyPermission(req, [PERMISSIONS.DIETARY.READ,PERMISSIONS.DIETARY.ORDER_CREATE,PERMISSIONS.DIETARY.HOLD_READ,PERMISSIONS.DIETARY.CATALOG_READ,PERMISSIONS.DIETARY.CATALOG_MANAGE,PERMISSIONS.DIETARY.CONFIG_MANAGE], { facilityId,departmentId });
    return successResponse(await listDietaryOptions(auth.organizationId, facilityId,departmentId));
  });
}

export function dietaryCatalogHandler(req: NextRequest) {
  return execute(async () => {
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.CATALOG_MANAGE, { facilityId });
    return successResponse(await createDietaryCatalogItem(auth.organizationId, auth.userId, body, idempotency(req)), 201);
  });
}

export function dietaryCatalogUpdateHandler(req: NextRequest, catalogId: string) {
  return execute(async () => {
    const auth = await resourcePermission(req, 'catalog', catalogId, PERMISSIONS.DIETARY.CATALOG_MANAGE);
    return successResponse(await updateDietaryCatalogItem(auth.organizationId, auth.userId, catalogId, await parseBody(req), idempotency(req)));
  });
}

export function dietaryConfigurationHandler(req: NextRequest) {
  return execute(async () => {
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.CONFIG_MANAGE, { facilityId });
    return successResponse(await saveDietaryConfiguration(auth.organizationId, auth.userId, body, idempotency(req)));
  });
}

export function dietaryMealWindowHandler(req: NextRequest) {
  return execute(async () => {
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.CONFIG_MANAGE, { facilityId });
    return successResponse(await createDietaryMealWindow(auth.organizationId, auth.userId, body, idempotency(req)), 201);
  });
}

export function dietaryEligibleWardHandler(req: NextRequest) {
  return execute(async () => {
    const body = await parseBody(req); const facilityId = uuid(typeof body.facilityId === 'string' ? body.facilityId : null, 'Facility ID')!;
    const auth = await requirePermission(req, PERMISSIONS.DIETARY.CONFIG_MANAGE, { facilityId });
    return successResponse(await addDietaryEligibleWard(auth.organizationId, auth.userId, body, idempotency(req)), 201);
  });
}

export function dietaryMealWindowUpdateHandler(req:NextRequest,id:string){
  return execute(async()=>{const auth=await resourcePermission(req,'meal-window',id,PERMISSIONS.DIETARY.CONFIG_MANAGE);return successResponse(await updateDietaryMealWindow(auth.organizationId,auth.userId,id,await parseBody(req),idempotency(req)));});
}

export function dietaryEligibleWardUpdateHandler(req:NextRequest,id:string){
  return execute(async()=>{const auth=await resourcePermission(req,'eligible-ward',id,PERMISSIONS.DIETARY.CONFIG_MANAGE);return successResponse(await updateDietaryEligibleWard(auth.organizationId,auth.userId,id,await parseBody(req),idempotency(req)));});
}

