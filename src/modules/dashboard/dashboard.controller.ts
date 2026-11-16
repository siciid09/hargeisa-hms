import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { errorResponse, successResponse } from '@/lib/response';
import { getDashboardSummary } from './dashboard.service';

export async function getDashboardSummaryHandler(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const result = await getDashboardSummary(auth);
    return successResponse(result);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
