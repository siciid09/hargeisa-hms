import type { NextRequest } from 'next/server';

import { surgeryBoardHandler } from '@/modules/surgery/surgery';

export async function GET(req: NextRequest) {
  return surgeryBoardHandler(req);
}
