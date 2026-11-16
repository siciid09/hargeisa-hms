import type { NextRequest } from 'next/server';
import { postNursingNote } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingNote(request);
