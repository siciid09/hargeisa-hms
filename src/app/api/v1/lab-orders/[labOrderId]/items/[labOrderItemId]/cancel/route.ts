import { NextRequest } from 'next/server';
import { laboratoryOrderItemCancellationHandler } from '@/modules/laboratory-workflow/workflow.controller';

export async function POST(req: NextRequest, ctx: { params: Promise<{ labOrderId: string; labOrderItemId: string }> }) {
  const { labOrderId, labOrderItemId } = await ctx.params;
  return laboratoryOrderItemCancellationHandler(req, labOrderId, labOrderItemId);
}
