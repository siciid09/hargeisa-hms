import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { createLegacyMonitoringRecord, getIcuRecord, searchLegacyIcuMonitoring, updateLegacyMonitoringRecord, type IcuScope } from '@/modules/icu-workflow/icu-workflow.service';
import { createIcuMonitoringSchema, searchIcuMonitoringSchema, updateIcuMonitoringSchema } from './icu-monitoring.validation';

const scope = (auth: { organizationId: string; userId: string }): IcuScope => ({ organizationId: auth.organizationId, authUserId: auth.userId });
const key = (req: NextRequest) => req.headers.get('Idempotency-Key') ?? '';

export async function createIcuMonitoringHandler(req: NextRequest) {
  try {
    const raw = await req.json() as Record<string, unknown>;
    const parsed = createIcuMonitoringSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError('Invalid ICU monitoring data.', parsed.error.flatten());
    const auth = await requirePermission(req, PERMISSIONS.ICU_MONITORING.CREATE);
    return successResponse(await createLegacyMonitoringRecord(scope(auth), { ...parsed.data, ...raw }, key(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function searchIcuMonitoringHandler(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const parsed = searchIcuMonitoringSchema.safeParse(Object.fromEntries(url.searchParams.entries()));
    if (!parsed.success) throw new ValidationError('Invalid ICU monitoring search filters.', parsed.error.flatten());
    const facilityId = parsed.data.facilityId;
    const auth = await requirePermission(req, PERMISSIONS.ICU_MONITORING.READ, { facilityId });
    return successResponse(await searchLegacyIcuMonitoring(scope(auth), parsed.data));
  } catch (error) { return errorResponse(error); }
}

export async function getIcuMonitoringHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_MONITORING.READ);
    return successResponse(await getIcuRecord(scope(auth), 'monitoring', id));
  } catch (error) { return errorResponse(error); }
}

export async function updateIcuMonitoringHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ICU_MONITORING.UPDATE);
    const raw = await req.json() as Record<string, unknown>;
    const parsed = updateIcuMonitoringSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError('Invalid ICU monitoring update.', parsed.error.flatten());
    return successResponse(await updateLegacyMonitoringRecord(scope(auth), id, { ...parsed.data, ...raw }, key(req)));
  }
  catch (error) { return errorResponse(error); }
}
