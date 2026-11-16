import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { errorResponse } from '@/lib/response';
import { exportReportCsv } from '@/modules/reports/reporting.service';

type RouteContext = { params: Promise<{ category: string; type: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const auth = await getAuthContext(request);
    const { category, type } = await context.params;
    const result = await exportReportCsv(
      auth,
      category,
      type,
      request.nextUrl.searchParams,
      request.headers.get('x-request-id'),
    );
    return new NextResponse(result.csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Report-Row-Count': String(result.rowCount),
      },
    });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
}
