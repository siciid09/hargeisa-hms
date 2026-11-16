import type { NextRequest } from 'next/server';
import { postNursingCarePlan } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingCarePlan(request);
