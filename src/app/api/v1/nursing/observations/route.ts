import type { NextRequest } from 'next/server';
import { postNursingObservation } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingObservation(request);
