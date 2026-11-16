import { NextRequest } from 'next/server';

import {
  createAnesthesiaRecoveryHandler,
  searchAnesthesiaRecoveriesHandler,
} from '@/modules/anesthesia-recoveries/anesthesia-recovery.controller';

export async function POST(
  req: NextRequest
) {
  return createAnesthesiaRecoveryHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchAnesthesiaRecoveriesHandler(
    req
  );
}