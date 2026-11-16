import { NextRequest } from 'next/server';
import { getSupportTicketHistoryRoute } from '@/modules/support/support.controller';

export function GET(request: NextRequest, context: { params: Promise<{ ticketId: string }> }) {
  return context.params.then(({ ticketId }) => getSupportTicketHistoryRoute(request, ticketId));
}
