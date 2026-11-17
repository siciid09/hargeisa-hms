import type { NextRequest } from 'next/server';

import { registerPregnancyHandler } from '@/modules/maternity/maternity';

export async function POST(req: NextRequest) {
  return registerPregnancyHandler(req);
}
