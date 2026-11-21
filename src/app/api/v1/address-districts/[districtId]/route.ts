import type { NextRequest } from 'next/server';

import { updateEntryHandler } from '@/modules/address-regions/address-regions';

// PATCH: rename, reorder or hide a district.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ districtId: string }> }) {
  const { districtId } = await params;
  return updateEntryHandler(req, 'district', districtId);
}
