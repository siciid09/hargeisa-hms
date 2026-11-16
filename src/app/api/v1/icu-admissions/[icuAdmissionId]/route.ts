import { NextRequest } from 'next/server';

import {
  getIcuAdmissionHandler,
  updateIcuAdmissionHandler,
} from '@/modules/icu-admissions/icu-admission.controller';

interface RouteContext {
  params: Promise<{
    icuAdmissionId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuAdmissionId,
  } = await context.params;

  return getIcuAdmissionHandler(
    req,
    icuAdmissionId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuAdmissionId,
  } = await context.params;

  return updateIcuAdmissionHandler(
    req,
    icuAdmissionId
  );
}