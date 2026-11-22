import type { NextRequest } from 'next/server';

import { messagesHandler } from '@/modules/blood-donor-messages/blood-donor-messages';

// Donor message outbox (GET) and blood-type appeals (POST; preview: true only counts recipients).
export async function GET(req: NextRequest) {
  return messagesHandler(req);
}

export async function POST(req: NextRequest) {
  return messagesHandler(req);
}
