import type { NextRequest } from 'next/server';

import { myScheduleHandler } from '@/modules/me/my-schedule';

// The signed-in staff member's own clinic hours, shifts and leave.
export async function GET(req: NextRequest) {
  return myScheduleHandler(req);
}
