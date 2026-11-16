import type { NextRequest } from 'next/server';
import { postNursingNoteAmendment } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingNoteAmendment(request);
