import type { NextRequest } from 'next/server';
import { handleStaffSchedulingRequest } from '@/modules/staff-scheduling/staff-scheduling.controller';

export const GET = (req: NextRequest) => handleStaffSchedulingRequest(req);
export const POST = (req: NextRequest) => handleStaffSchedulingRequest(req);
