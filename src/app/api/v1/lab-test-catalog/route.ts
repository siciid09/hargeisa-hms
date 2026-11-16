import { NextRequest } from 'next/server';

import {
  createLabTestCatalogHandler,
  searchLabTestCatalogHandler,
} from '@/modules/lab-test-catalog/lab-test-catalog.controller';

export async function POST(
  req: NextRequest
) {
  return createLabTestCatalogHandler(req);
}

export async function GET(
  req: NextRequest
) {
  return searchLabTestCatalogHandler(req);
}