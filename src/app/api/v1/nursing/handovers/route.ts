import type { NextRequest } from 'next/server';
import { postNursingHandover } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingHandover(request);
