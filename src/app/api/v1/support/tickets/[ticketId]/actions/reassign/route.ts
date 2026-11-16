import { NextRequest } from 'next/server';
import { postSupportTicketAction } from '@/modules/support/support.controller';

export function POST(request: NextRequest, context: { params: Promise<{ ticketId: string }> }) {
  return context.params.then(({ ticketId }) => postSupportTicketAction(request, ticketId, 'reassign'));
}
