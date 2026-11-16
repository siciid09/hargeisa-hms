import { NextRequest } from 'next/server';

import {
  createAssetHandler,
  searchAssetsHandler,
} from '@/modules/assets/asset.controller';

export async function POST(
  req: NextRequest
) {
  return createAssetHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchAssetsHandler(
    req
  );
}