import type { NextRequest } from 'next/server';
import { getNursingQueues } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';
export const GET = (request: NextRequest) => getNursingQueues(request);
