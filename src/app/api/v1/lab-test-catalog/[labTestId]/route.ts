import { NextRequest } from 'next/server';

import {
  deleteLabTestCatalogHandler,
  getLabTestCatalogHandler,
  updateLabTestCatalogHandler,
} from '@/modules/lab-test-catalog/lab-test-catalog.controller';

interface RouteContext {
  params: Promise<{
    labTestId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const { labTestId } =
    await context.params;

  return getLabTestCatalogHandler(
    req,
    labTestId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const { labTestId } =
    await context.params;

  return updateLabTestCatalogHandler(
    req,
    labTestId
  );
}

export async function DELETE(
  req: NextRequest,
  context: RouteContext
) {
  const { labTestId } =
    await context.params;

  return deleteLabTestCatalogHandler(
    req,
    labTestId
  );
}