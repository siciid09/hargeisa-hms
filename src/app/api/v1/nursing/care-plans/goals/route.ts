import type { NextRequest } from 'next/server';
import { postNursingCarePlanGoal } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingCarePlanGoal(request);
