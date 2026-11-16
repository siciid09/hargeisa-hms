import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { errorResponse, successResponse } from '@/lib/response';
import { getReportData } from '@/modules/reports/reporting.service';

type RouteContext = { params: Promise<{ category: string; type: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const auth = await getAuthContext(request);
    const { category, type } = await context.params;
    const response = successResponse(await getReportData(auth, category, type, request.nextUrl.searchParams));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
}
