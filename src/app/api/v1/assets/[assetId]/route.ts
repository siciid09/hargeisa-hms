import { NextRequest } from 'next/server';

import {
  getAssetHandler,
  updateAssetHandler,
} from '@/modules/assets/asset.controller';

interface RouteContext {
  params: Promise<{
    assetId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    assetId,
  } = await context.params;

  return getAssetHandler(
    req,
    assetId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    assetId,
  } = await context.params;

  return updateAssetHandler(
    req,
    assetId
  );
}