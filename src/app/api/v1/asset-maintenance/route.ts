import { NextRequest } from 'next/server';

import {
  createAssetMaintenanceHandler,
  searchAssetMaintenanceHandler,
} from '@/modules/asset-maintenance/asset-maintenance.controller';

export async function POST(
  req: NextRequest
) {
  return createAssetMaintenanceHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchAssetMaintenanceHandler(
    req
  );
}