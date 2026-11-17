import type { NextRequest } from 'next/server';

import { staffDirectoryHandler } from '@/modules/staff/staff-directory';

// Any signed-in active staff member; contact fields only.
export async function GET(req: NextRequest) {
  return staffDirectoryHandler(req);
}
