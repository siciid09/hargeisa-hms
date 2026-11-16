import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { createIcuBed, getIcuBed, searchIcuBedsLegacy, updateIcuBed, type IcuScope } from '@/modules/icu-workflow/icu-workflow.service';
import { createIcuBedSchema, searchIcuBedsSchema } from './icu-bed.validation';
import { updateBedCompatibilitySchema } from '@/modules/icu-workflow/icu-workflow.validation';

const scope = (auth: { organizationId: string; userId: string }): IcuScope => ({ organizationId: auth.organizationId, authUserId: auth.userId });
const key = (req: NextRequest) => req.headers.get('Idempotency-Key') ?? '';

export async function createIcuBedHandler(req: NextRequest) {
  try {
    const raw = await req.json() as Record<string, unknown>;
    const legacy = createIcuBedSchema.safeParse(raw);
    if (!legacy.success) throw new ValidationError('Invalid ICU bed data.', legacy.error.flatten());
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.CREATE);
    const actorScope = scope(auth);
    const data = {
      ...legacy.data,
      ...raw,
      icuUnitId: typeof raw.icuUnitId === 'string' ? raw.icuUnitId : undefined,
      isActive: legacy.data.active ?? true,
    };
    return successResponse(await createIcuBed(actorScope, data, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function searchIcuBedsHandler(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const parsed = searchIcuBedsSchema.safeParse(Object.fromEntries(url.searchParams.entries()));
    if (!parsed.success) throw new ValidationError('Invalid ICU bed search filters.', parsed.error.flatten());
    const facilityId = parsed.data.facilityId;
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.READ, { facilityId });
    const filters = Object.fromEntries(Object.entries(parsed.data).map(([name, value]) => [name, value === undefined ? undefined : String(value)]));
    return successResponse(await searchIcuBedsLegacy(scope(auth), filters));
  } catch (error) { return errorResponse(error); }
}

export async function getIcuBedHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.READ);
    return successResponse(await getIcuBed(scope(auth), id));
  } catch (error) { return errorResponse(error); }
}

export async function updateIcuBedHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_BEDS.UPDATE);
    const raw = await req.json() as Record<string, unknown>;
    const parsed = updateBedCompatibilitySchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError('Invalid ICU bed update.', parsed.error.flatten());
    const data: Record<string, unknown> = { ...parsed.data, ...(typeof parsed.data.active === 'boolean' ? { isActive: parsed.data.active } : {}) };
    delete data.active;
    return successResponse(await updateIcuBed(scope(auth), id, data, key(req)));
  } catch (error) { return errorResponse(error); }
}
