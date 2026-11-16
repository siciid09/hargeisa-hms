import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { createIcuAdmissionCompatibility, getLegacyIcuAdmission, searchLegacyIcuAdmissions, updateIcuAdmissionCompatibility } from '@/modules/icu-workflow/icu-workflow.service';
import { searchIcuAdmissionsSchema, updateIcuAdmissionSchema } from './icu-admission.validation';

const scope = (auth: { organizationId: string; userId: string }) => ({ organizationId: auth.organizationId, authUserId: auth.userId });
const key = (req: NextRequest) => req.headers.get('Idempotency-Key') ?? '';

export async function createIcuAdmissionHandler(req: NextRequest) {
  try {
    const body = await req.json();
    const auth = await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.CREATE, { facilityId: body?.facilityId });
    return successResponse(await createIcuAdmissionCompatibility(scope(auth), body, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function searchIcuAdmissionsHandler(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const parsed = searchIcuAdmissionsSchema.safeParse(Object.fromEntries(url.searchParams.entries()));
    if (!parsed.success) throw new ValidationError('Invalid ICU admission search filters.', parsed.error.flatten());
    const auth = await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.READ, { facilityId: parsed.data.facilityId });
    return successResponse(await searchLegacyIcuAdmissions(scope(auth), parsed.data));
  } catch (error) { return errorResponse(error); }
}

export async function getIcuAdmissionHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.READ);
    return successResponse(await getLegacyIcuAdmission(scope(auth), id));
  } catch (error) { return errorResponse(error); }
}

export async function updateIcuAdmissionHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_ADMISSIONS.UPDATE);
    const parsed = updateIcuAdmissionSchema.safeParse(await req.json());
    if (!parsed.success) throw new ValidationError('Invalid ICU admission update.', parsed.error.flatten());
    return successResponse(await updateIcuAdmissionCompatibility(scope(auth), id, parsed.data, key(req)));
  } catch (error) { return errorResponse(error); }
}
