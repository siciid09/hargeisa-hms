import type { NextRequest } from 'next/server';
import { getNursingFluidEntries, postNursingFluidEntry } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';
export const GET = (request: NextRequest) => getNursingFluidEntries(request);
export const POST = (request: NextRequest) => postNursingFluidEntry(request);
