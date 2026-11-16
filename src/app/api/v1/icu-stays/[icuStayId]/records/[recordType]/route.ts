import { NextRequest } from 'next/server';
import { icuStayRecordsHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]/records/[recordType]'>) {
  const { icuStayId, recordType } = await context.params;
  return icuStayRecordsHandler(req, icuStayId, recordType);
}

export async function POST(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]/records/[recordType]'>) {
  const { icuStayId, recordType } = await context.params;
  return icuStayRecordsHandler(req, icuStayId, recordType);
}
