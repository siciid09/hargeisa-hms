import { NextRequest } from 'next/server';
import { documentCriticalNotificationHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

type Context = { params: Promise<{ imagingReportId: string }> };
export async function POST(req: NextRequest, context: Context) {
  return documentCriticalNotificationHandler(req, (await context.params).imagingReportId);
}
