import type { NextRequest } from 'next/server';

import { createRegionHandler, listRegionsHandler } from '@/modules/address-regions/address-regions';

// Region and district lists for patient addresses (admin-editable).
export async function GET(req: NextRequest) {
  return listRegionsHandler(req);
}

export async function POST(req: NextRequest) {
  return createRegionHandler(req);
}
