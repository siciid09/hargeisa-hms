import { NextRequest } from 'next/server';
import { getSupportTickets, postSupportTicket } from '@/modules/support/support.controller';

export function GET(request: NextRequest) {
  return getSupportTickets(request);
}

export function POST(request: NextRequest) {
  return postSupportTicket(request);
}
