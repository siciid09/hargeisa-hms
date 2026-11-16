import { NextRequest } from 'next/server';
import { scheduleImagingOrderHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

type Context = { params: Promise<{ imagingOrderId: string }> };
export async function POST(req: NextRequest, context: Context) {
  return scheduleImagingOrderHandler(req, (await context.params).imagingOrderId);
}
