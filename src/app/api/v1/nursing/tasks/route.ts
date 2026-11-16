import type { NextRequest } from 'next/server';
import { postNursingTask } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingTask(request);
