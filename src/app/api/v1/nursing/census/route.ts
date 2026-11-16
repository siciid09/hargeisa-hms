import type { NextRequest } from 'next/server';
import { getNursingCensus } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';
export const GET = (request: NextRequest) => getNursingCensus(request);
