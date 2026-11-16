import type { NextRequest } from 'next/server';
import { getNursingStaff } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';
export const GET = (request: NextRequest) => getNursingStaff(request);
