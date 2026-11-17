import type { NextRequest } from 'next/server';

import { maternityBoardHandler } from '@/modules/maternity/maternity';

export async function GET(req: NextRequest) {
  return maternityBoardHandler(req);
}
