import { NextRequest } from 'next/server';

import {
  createLabResultHandler,
  searchLabResultsHandler,
} from '@/modules/lab-results/lab-result.controller';

export async function POST(
  req: NextRequest
) {
  return createLabResultHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchLabResultsHandler(
    req
  );
}