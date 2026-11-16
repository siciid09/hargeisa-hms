import { NextRequest } from 'next/server';
import { performImagingOrderHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

type Context = { params: Promise<{ imagingOrderId: string }> };
export async function POST(req: NextRequest, context: Context) {
  return performImagingOrderHandler(req, (await context.params).imagingOrderId);
}
