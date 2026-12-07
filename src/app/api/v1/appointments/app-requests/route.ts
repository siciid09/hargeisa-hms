// GET /api/v1/appointments/app-requests?facilityId= : patient-app requests still waiting for reception,
// oldest first, with the working time they have waited (FIX-LIST item 1).
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { listWaitingAppRequests } from '@/modules/appointments/app-requests';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const facilityId = req.nextUrl.searchParams.get('facilityId');
    const auth = await requirePermission(req, PERMISSIONS.APPOINTMENTS.READ, { facilityId });
    return successResponse(await listWaitingAppRequests(auth.organizationId, facilityId && /^[0-9a-f-]{36}$/i.test(facilityId) ? facilityId : null));
  } catch (error) {
    return errorResponse(error);
  }
}
