import type { NextRequest } from 'next/server';

import { requestSurgeryHandler } from '@/modules/surgery/surgery';

export async function POST(req: NextRequest) {
  return requestSurgeryHandler(req);
}
