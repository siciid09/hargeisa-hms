import type { NextRequest } from 'next/server';

import { freeSlotsHandler } from '@/modules/appointments/booking-slots';

// Free appointment slots per day for a clinic (and optionally one doctor).
export async function GET(req: NextRequest) {
  return freeSlotsHandler(req);
}
