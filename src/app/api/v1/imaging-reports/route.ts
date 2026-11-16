import { NextRequest } from 'next/server';

import {
  createImagingReportHandler,
  searchImagingReportsHandler,
} from '@/modules/imaging-reports/imaging-report.controller';

export async function POST(
  req: NextRequest
) {
  return createImagingReportHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchImagingReportsHandler(
    req
  );
}