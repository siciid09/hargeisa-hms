import { NextRequest } from 'next/server';
import { laboratoryWorkflowHandler } from '@/modules/laboratory-workflow/workflow.controller';

export async function POST(req: NextRequest, ctx: { params: Promise<{ labOrderId: string; action: string }> }) {
  const { labOrderId, action } = await ctx.params;
  return laboratoryWorkflowHandler(req, 'orders', labOrderId, action);
}
