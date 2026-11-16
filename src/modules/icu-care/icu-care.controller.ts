import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { createLegacyAssessment, getIcuRecord, searchLegacyIcuCare, updateLegacyAssessment, type IcuScope } from '@/modules/icu-workflow/icu-workflow.service';
import { createIcuCareSchema, searchIcuCareSchema, updateIcuCareSchema } from './icu-care.validation';

const scope = (auth: { organizationId: string; userId: string }): IcuScope => ({ organizationId: auth.organizationId, authUserId: auth.userId });
const key = (req: NextRequest) => req.headers.get('Idempotency-Key') ?? '';

export async function createIcuCareHandler(req: NextRequest) {
  try {
    const raw = await req.json() as Record<string, unknown>;
    const parsed = createIcuCareSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError('Invalid ICU care assessment data.', parsed.error.flatten());
    const auth = await requirePermission(req, PERMISSIONS.ICU_CARE.CREATE);
    return successResponse(await createLegacyAssessment(scope(auth), { ...parsed.data, ...raw }, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function searchIcuCareHandler(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const parsed = searchIcuCareSchema.safeParse(Object.fromEntries(url.searchParams.entries()));
    if (!parsed.success) throw new ValidationError('Invalid ICU care search filters.', parsed.error.flatten());
    const facilityId = parsed.data.facilityId;
    const auth = await requirePermission(req, PERMISSIONS.ICU_CARE.READ, { facilityId });
    return successResponse(await searchLegacyIcuCare(scope(auth), parsed.data));
  } catch (error) { return errorResponse(error); }
}

export async function getIcuCareHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_CARE.READ);
    return successResponse(await getIcuRecord(scope(auth), 'assessments', id));
  } catch (error) { return errorResponse(error); }
}

export async function updateIcuCareHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_CARE.UPDATE);
    const raw = await req.json() as Record<string, unknown>;
    const parsed = updateIcuCareSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError('Invalid ICU care update.', parsed.error.flatten());
    return successResponse(await updateLegacyAssessment(scope(auth), id, { ...parsed.data, ...raw }, key(req)));
  }
  catch (error) { return errorResponse(error); }
}
