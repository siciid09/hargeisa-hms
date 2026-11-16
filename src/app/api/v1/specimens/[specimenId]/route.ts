import { NextRequest } from 'next/server';

import {
  getSpecimenHandler,
  updateSpecimenHandler,
} from '@/modules/specimens/specimen.controller';

interface RouteContext {
  params: Promise<{
    specimenId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    specimenId,
  } = await context.params;

  return getSpecimenHandler(
    req,
    specimenId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    specimenId,
  } = await context.params;

  return updateSpecimenHandler(
    req,
    specimenId
  );
}