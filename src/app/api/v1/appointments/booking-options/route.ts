import type { NextRequest } from 'next/server';

import { bookingOptionsHandler } from '@/modules/appointments/booking-slots';

// Clinics with their bookable doctors (booking panel).
export async function GET(req: NextRequest) {
  return bookingOptionsHandler(req);
}
