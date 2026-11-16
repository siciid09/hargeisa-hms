import { NextRequest } from 'next/server';

import {
  getImagingStudyHandler,
  updateImagingStudyHandler,
} from '@/modules/imaging-studies/imaging-study.controller';

interface RouteContext {
  params: Promise<{
    imagingStudyId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    imagingStudyId,
  } = await context.params;

  return getImagingStudyHandler(
    req,
    imagingStudyId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    imagingStudyId,
  } = await context.params;

  return updateImagingStudyHandler(
    req,
    imagingStudyId
  );
}