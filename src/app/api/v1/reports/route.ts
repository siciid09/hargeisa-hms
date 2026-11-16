import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { errorResponse, successResponse } from '@/lib/response';
import { getReportsCatalog } from '@/modules/reports/reporting.service';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    const response = successResponse(await getReportsCatalog(auth));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
}
