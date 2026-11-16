import { NextRequest } from 'next/server';
import { laboratoryOrderCompletionReadinessHandler } from '@/modules/laboratory-workflow/workflow.controller';

export async function GET(req: NextRequest, ctx: { params: Promise<{ labOrderId: string }> }) {
  const { labOrderId } = await ctx.params;
  return laboratoryOrderCompletionReadinessHandler(req, labOrderId);
}
