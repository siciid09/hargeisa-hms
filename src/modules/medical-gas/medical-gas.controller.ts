import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { requirePermission } from '@/lib/authorization';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { PERMISSIONS } from '@/lib/permission-codes';
import {
  amendInspection,
  authorizeMaintenanceRequirement,
  cancelMaintenanceRequirement,
  createComponent,
  createCylinder,
  createFault,
  createInspection,
  createMaintenanceRequirement,
  createService,
  createSystem,
  createTemplate,
  facilityForResource,
  finalizeInspection,
  getMedicalGasSnapshot,
  listGasTypes,
  moveCylinder,
  transitionComponent,
  transitionCylinder,
  transitionFault,
  transitionSystem,
  verifyService,
  updateInspectionDraft,
} from './medical-gas.service';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const resourceTypes: Record<string, 'service'|'system'|'component'|'template'|'inspection'|'fault'|'maintenance'|'cylinder'> = {
  services: 'service', systems: 'system', components: 'component', templates: 'template', inspections: 'inspection',
  faults: 'fault', 'maintenance-requirements': 'maintenance', cylinders: 'cylinder',
};
type Permission = (typeof PERMISSIONS.MEDICAL_GAS)[keyof typeof PERMISSIONS.MEDICAL_GAS];

function pathId(value: string) {
  if (!ID.test(value)) throw new ValidationError('Resource id must be a valid UUID.');
  return value;
}
function facilityId(value: string | null) {
  if (!value || !ID.test(value)) throw new ValidationError('facilityId must be a valid UUID.');
  return value;
}
async function body(req: NextRequest) {
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ValidationError('A JSON object is required.');
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Request body must contain valid JSON.');
  }
}
function key(req: NextRequest) { return req.headers.get('Idempotency-Key') ?? ''; }

async function authorizeResource(req: NextRequest, collection: string, id: string, permission: Permission) {
  const kind = resourceTypes[collection];
  if (!kind) throw new ValidationError('Medical Gas resource is not supported.');
  const context = await getAuthContext(req);
  const selectedFacility = await facilityForResource(context.organizationId, kind, pathId(id));
  if (!selectedFacility) throw new NotFoundError('Medical Gas resource was not found in this organization.');
  const auth = await requirePermission(req, permission, { facilityId: selectedFacility });
  return { auth, facilityId: selectedFacility };
}
async function authorizeFacility(req: NextRequest, id: string, permission: Permission) {
  const selectedFacility = facilityId(id);
  const auth = await requirePermission(req, permission, { facilityId: selectedFacility });
  return { auth, facilityId: selectedFacility };
}

export async function getMedicalGasHandler(req: NextRequest, segments: string[]) {
  try {
    const facility = facilityId(new URL(req.url).searchParams.get('facilityId'));
    const { auth, facilityId: scopedFacility } = await authorizeFacility(req, facility, PERMISSIONS.MEDICAL_GAS.READ);
    if (segments.length > 1 || (segments.length === 1 && !['snapshot','services','systems','components','templates','inspections','faults','cylinders','maintenance-requirements','gas-types'].includes(segments[0]))) throw new NotFoundError('Medical Gas route was not found.');
    if (segments[0] === 'gas-types') return successResponse(await listGasTypes(auth));
    const snapshot = await getMedicalGasSnapshot(auth, scopedFacility);
    const section = segments[0];
    const collection = section === 'maintenance-requirements' ? 'maintenance' : section;
    const result = !section || section === 'snapshot' ? snapshot : snapshot[collection as keyof typeof snapshot];
    return successResponse(result);
  } catch (error) { return errorResponse(error); }
}

export async function postMedicalGasHandler(req: NextRequest, segments: string[]) {
  try {
    const authContext = await getAuthContext(req);
    const data = await body(req);
    let permission: Permission;
    let resourceFacility: string | null = null;
    let itemId: string | null = null;
    const [collection, maybeId, maybeActions, maybeAction] = segments;
    if (segments.length === 1) {
      resourceFacility = facilityId(new URL(req.url).searchParams.get('facilityId') ?? (typeof data.facilityId === 'string' ? data.facilityId : null));
      permission = collection === 'services' || collection === 'systems' || collection === 'components' || collection === 'templates'
        ? PERMISSIONS.MEDICAL_GAS.CONFIGURE : collection === 'inspections' ? PERMISSIONS.MEDICAL_GAS.RECORD
        : collection === 'faults' || collection === 'cylinders' ? PERMISSIONS.MEDICAL_GAS.RECORD
        : collection === 'maintenance-requirements' ? PERMISSIONS.MEDICAL_GAS.RECORD : PERMISSIONS.MEDICAL_GAS.RECORD;
    } else {
      itemId = pathId(maybeId ?? '');
      const resolved = await facilityForResource(authContext.organizationId, resourceTypes[collection] ?? 'system', itemId);
      if (!resolved) throw new NotFoundError('Medical Gas resource was not found in this organization.');
      resourceFacility = resolved;
      const action = maybeActions === 'actions' ? maybeAction : maybeActions === 'move' ? 'move' : null;
      if (!action || segments.length !== (maybeActions === 'actions' ? 4 : 3)) throw new NotFoundError('Medical Gas action route was not found.');
      if (collection === 'systems' || collection === 'components') permission = PERMISSIONS.MEDICAL_GAS.APPROVE;
      else if (collection === 'services' && action === 'verify') permission = PERMISSIONS.MEDICAL_GAS.APPROVE;
      else if (collection === 'cylinders' && ['release','retire'].includes(action)) permission = PERMISSIONS.MEDICAL_GAS.APPROVE;
      else if (collection === 'cylinders') permission = PERMISSIONS.MEDICAL_GAS.RECORD;
      else if (collection === 'inspections' && ['finalize','amend'].includes(action)) permission = PERMISSIONS.MEDICAL_GAS.INSPECT;
      else if (collection === 'faults' && ['acknowledge','resolve','close'].includes(action)) permission = PERMISSIONS.MEDICAL_GAS.ACKNOWLEDGE;
      else if (collection === 'maintenance-requirements' && action === 'authorize') permission = PERMISSIONS.MEDICAL_GAS.APPROVE;
      else permission = PERMISSIONS.MEDICAL_GAS.CONFIGURE;
    }
    // Reporting a fault: staff with the full "record" permission, or with "report a gas fault" only.
    const { auth, facilityId: scopedFacility } = segments.length === 1 && collection === 'faults'
      ? await authorizeFacility(req, resourceFacility!, permission).catch((error: unknown) => {
        if (error instanceof ForbiddenError) return authorizeFacility(req, resourceFacility!, PERMISSIONS.MEDICAL_GAS.REPORT_FAULT);
        throw error;
      })
      : await authorizeFacility(req, resourceFacility!, permission);
    let result: unknown;
    if (segments.length === 1) {
      if (collection === 'services') result = await createService(auth, key(req), { ...data, facilityId: scopedFacility });
      else if (collection === 'systems') result = await createSystem(auth, scopedFacility, key(req), data);
      else if (collection === 'components') result = await createComponent(auth, scopedFacility, key(req), data);
      else if (collection === 'templates') result = await createTemplate(auth, scopedFacility, key(req), data);
      else if (collection === 'inspections') result = await createInspection(auth, scopedFacility, key(req), data);
      else if (collection === 'faults') result = await createFault(auth, scopedFacility, key(req), data);
      else if (collection === 'cylinders') result = await createCylinder(auth, scopedFacility, key(req), data);
      else if (collection === 'maintenance-requirements') result = await createMaintenanceRequirement(auth, scopedFacility, key(req), data);
      else throw new NotFoundError('Medical Gas route was not found.');
    } else {
      const action = maybeActions === 'actions' ? maybeAction! : 'move';
      if (collection === 'services' && action === 'verify') result = await verifyService(auth, scopedFacility, itemId!, key(req), data);
      else if (collection === 'systems') result = await transitionSystem(auth, scopedFacility, itemId!, action, key(req), data);
      else if (collection === 'components') result = await transitionComponent(auth, scopedFacility, itemId!, action, key(req), data);
      else if (collection === 'inspections' && action === 'finalize') result = await finalizeInspection(auth, scopedFacility, itemId!, key(req), data);
      else if (collection === 'inspections' && action === 'amend') result = await amendInspection(auth, scopedFacility, itemId!, key(req), data);
      else if (collection === 'faults') result = await transitionFault(auth, scopedFacility, itemId!, action, key(req), data);
      else if (collection === 'maintenance-requirements' && action === 'authorize') result = await authorizeMaintenanceRequirement(auth, scopedFacility, itemId!, key(req), data);
      else if (collection === 'maintenance-requirements' && action === 'cancel') result = await cancelMaintenanceRequirement(auth, scopedFacility, itemId!, key(req), data);
      else if (collection === 'cylinders' && action === 'move') result = await moveCylinder(auth, scopedFacility, itemId!, key(req), data);
      else if (collection === 'cylinders') result = await transitionCylinder(auth, scopedFacility, itemId!, action, key(req), data);
      else throw new NotFoundError('Medical Gas action route was not found.');
    }
    return successResponse(result, 201);
  } catch (error) { return errorResponse(error); }
}

export async function patchMedicalGasHandler(req: NextRequest, segments: string[]) {
  try {
    if (segments.length !== 2 || segments[0] !== 'inspections') throw new ConflictError('Only draft Medical Gas inspection updates are supported.');
    const id = pathId(segments[1]);
    const { auth, facilityId: scopedFacility } = await authorizeResource(req, 'inspections', id, PERMISSIONS.MEDICAL_GAS.RECORD);
    const result = await updateInspectionDraft(auth, scopedFacility, id, key(req), await body(req));
    return successResponse(result);
  } catch (error) { return errorResponse(error); }
}
