import { NextRequest } from 'next/server';
import { laboratoryWorkflowHandler } from '@/modules/laboratory-workflow/workflow.controller';

export async function POST(req: NextRequest, ctx: { params: Promise<{ labResultId: string; action: string }> }) {
  const { labResultId, action } = await ctx.params;
  return laboratoryWorkflowHandler(req, 'results', labResultId, action);
}
