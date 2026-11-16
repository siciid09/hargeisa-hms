import { NextRequest } from 'next/server';

import {
  getAssetMaintenanceHandler,
  updateAssetMaintenanceHandler,
} from '@/modules/asset-maintenance/asset-maintenance.controller';

interface RouteContext {
  params: Promise<{
    assetMaintenanceId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    assetMaintenanceId,
  } = await context.params;

  return getAssetMaintenanceHandler(
    req,
    assetMaintenanceId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    assetMaintenanceId,
  } = await context.params;

  return updateAssetMaintenanceHandler(
    req,
    assetMaintenanceId
  );
}