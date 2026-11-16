import type { NextRequest } from 'next/server';
import { handleStaffSchedulingRequest } from '@/modules/staff-scheduling/staff-scheduling.controller';

const context = { params: Promise.resolve({ path: ['leave-requests'] }) };
export const GET = (req: NextRequest) => handleStaffSchedulingRequest(req, context);
export const POST = (req: NextRequest) => handleStaffSchedulingRequest(req, context);
