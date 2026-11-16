import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { getResultVersions } from '@/modules/laboratory-workflow/workflow.service';

export async function GET(req: NextRequest, ctx: { params: Promise<{ labResultId: string }> }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.LAB_RESULTS.READ);
    const { labResultId } = await ctx.params;
    return successResponse(await getResultVersions(auth.organizationId, labResultId));
  } catch (error) { return errorResponse(error); }
}
