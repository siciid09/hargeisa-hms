import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { errorResponse, successResponse } from '@/lib/response';
import { getAnalyticsOverview } from '@/modules/analytics/analytics.service';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    const response = successResponse(await getAnalyticsOverview(auth, request.nextUrl.searchParams));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
}
