import type { NextRequest } from 'next/server';

import { possibleDuplicatesHandler } from '@/modules/patients/patient-duplicates';

// Existing patients that look like the one being registered, with the reasons.
export async function GET(req: NextRequest) {
  return possibleDuplicatesHandler(req);
}
