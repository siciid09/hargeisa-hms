import { NextRequest } from 'next/server';
import { laboratoryWorkflowHandler } from '@/modules/laboratory-workflow/workflow.controller';

export async function POST(req: NextRequest, ctx: { params: Promise<{ specimenId: string; action: string }> }) {
  const { specimenId, action } = await ctx.params;
  return laboratoryWorkflowHandler(req, 'specimens', specimenId, action);
}
