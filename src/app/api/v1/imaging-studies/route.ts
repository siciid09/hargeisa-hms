import { NextRequest } from 'next/server';

import {
  createImagingStudyHandler,
  searchImagingStudiesHandler,
} from '@/modules/imaging-studies/imaging-study.controller';

export async function POST(
  req: NextRequest
) {
  return createImagingStudyHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchImagingStudiesHandler(
    req
  );
}