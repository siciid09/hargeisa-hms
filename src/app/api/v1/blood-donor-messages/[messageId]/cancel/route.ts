import type { NextRequest } from 'next/server';

import { cancelHandler } from '@/modules/blood-donor-messages/blood-donor-messages';

// Cancel a queued donor message.
export async function POST(req: NextRequest, { params }: { params: Promise<{ messageId: string }> }) {
  return cancelHandler(req, (await params).messageId);
}
