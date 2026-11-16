import type { NextRequest } from 'next/server';
import { getNursingWounds, postNursingWound } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';
export const GET = (request: NextRequest) => getNursingWounds(request);
export const POST = (request: NextRequest) => postNursingWound(request);
