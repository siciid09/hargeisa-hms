import type { NextRequest } from 'next/server';
import { postNursingCarePlanIntervention } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingCarePlanIntervention(request);
