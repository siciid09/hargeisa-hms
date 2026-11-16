import type { NextRequest } from 'next/server';
import { handleStaffSchedulingRequest } from '@/modules/staff-scheduling/staff-scheduling.controller';

type Context = { params: Promise<{ path: string[] }> };
export const GET = (req: NextRequest, context: Context) => handleStaffSchedulingRequest(req, context);
export const POST = (req: NextRequest, context: Context) => handleStaffSchedulingRequest(req, context);
