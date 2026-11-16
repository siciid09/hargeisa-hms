import type { NextRequest } from 'next/server';
import { handleStaffSchedulingRequest } from '@/modules/staff-scheduling/staff-scheduling.controller';

type Context = { params: Promise<{ path: string[] }> };
async function scoped(req: NextRequest, context: Context) {
  const { path } = await context.params;
  return handleStaffSchedulingRequest(req, { params: Promise.resolve({ path: ['leave-requests', ...path] }) });
}
export const GET = scoped;
export const POST = scoped;
