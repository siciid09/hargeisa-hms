import type { NextRequest } from 'next/server';

import { addDistrictHandler, updateEntryHandler } from '@/modules/address-regions/address-regions';

type Ctx = { params: Promise<{ regionId: string }> };

// PATCH: rename, reorder or hide a region.
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { regionId } = await params;
  return updateEntryHandler(req, 'region', regionId);
}

// POST: add a district to this region.
export async function POST(req: NextRequest, { params }: Ctx) {
  const { regionId } = await params;
  return addDistrictHandler(req, regionId);
}
