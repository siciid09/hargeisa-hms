import type { NextRequest } from 'next/server';
import { postNursingAssessment } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingAssessment(request);
