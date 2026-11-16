import { NextRequest } from 'next/server';

import {
  getImagingReportHandler,
  updateImagingReportHandler,
} from '@/modules/imaging-reports/imaging-report.controller';

interface RouteContext {
  params: Promise<{
    imagingReportId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    imagingReportId,
  } = await context.params;

  return getImagingReportHandler(
    req,
    imagingReportId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    imagingReportId,
  } = await context.params;

  return updateImagingReportHandler(
    req,
    imagingReportId
  );
}

/**
 * POST /api/v1/imaging-reports/[imagingReportId]/verify
 *
 * Note:
 * This file itself does not receive the /verify suffix.
 * The endpoint is handled by the nested route below.
 */
