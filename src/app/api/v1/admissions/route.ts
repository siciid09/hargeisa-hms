import { NextRequest } from 'next/server';

import {
  createAdmissionHandler,
  searchAdmissionsHandler,
} from '@/modules/admissions/admission.controller';

export async function GET(
  req: NextRequest
) {
  return searchAdmissionsHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createAdmissionHandler(
    req
  );
}