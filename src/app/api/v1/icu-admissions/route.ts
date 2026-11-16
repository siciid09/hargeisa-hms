import { NextRequest } from 'next/server';

import {
  createIcuAdmissionHandler,
  searchIcuAdmissionsHandler,
} from '@/modules/icu-admissions/icu-admission.controller';

export async function POST(
  req: NextRequest
) {
  return createIcuAdmissionHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchIcuAdmissionsHandler(
    req
  );
}