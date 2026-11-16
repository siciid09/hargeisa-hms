import { NextRequest } from 'next/server';

import {
  searchAdmissionsHandler,
  createAdmissionHandler,
} from '@/modules/admissions/admission.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      encounterId: string;
    }>;
  }
) {
  const {
    encounterId,
  } = await params;

  return searchAdmissionsHandler(
    req,
    encounterId
  );
}

export async function POST(
  req: NextRequest
) {
  return createAdmissionHandler(
    req
  );
}