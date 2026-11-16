import { NextRequest } from 'next/server';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import { getAuthContext } from '@/lib/auth';
import {
  createSupportTicket,
  getSupportTicket,
  getSupportTicketHistory,
  listSupportAssignees,
  listSupportOptions,
  listSupportTickets,
  performSupportAction,
} from './support.service';
import type { SupportAction } from './support.validation';

async function requestBody(request: NextRequest) {
  try { return await request.json() as unknown; }
  catch { throw new ValidationError('Request body must contain valid JSON.'); }
}

async function respond<T>(work: () => Promise<T>, status = 200) {
  try { return successResponse(await work(), status); }
  catch (error) { return errorResponse(error); }
}

export function getSupportOptions(request: NextRequest) {
  return respond(async () => listSupportOptions(await getAuthContext(request)));
}

export function getSupportAssignees(request: NextRequest) {
  return respond(async () => {
    const auth = await getAuthContext(request);
    return listSupportAssignees(
      auth,
      request.nextUrl.searchParams.get('facilityId'),
      request.nextUrl.searchParams.get('departmentId'),
    );
  });
}

export function getSupportTickets(request: NextRequest) {
  return respond(async () => {
    const auth = await getAuthContext(request);
    return listSupportTickets(auth, Object.fromEntries(request.nextUrl.searchParams.entries()));
  });
}

export function postSupportTicket(request: NextRequest) {
  return respond(async () => {
    const auth = await getAuthContext(request);
    return createSupportTicket(auth, await requestBody(request), request.headers.get('Idempotency-Key'));
  }, 201);
}

export function getSupportTicketDetail(request: NextRequest, ticketId: string) {
  return respond(async () => getSupportTicket(await getAuthContext(request), ticketId));
}

export function getSupportTicketHistoryRoute(request: NextRequest, ticketId: string) {
  return respond(async () => getSupportTicketHistory(await getAuthContext(request), ticketId));
}

export function postSupportTicketAction(
  request: NextRequest,
  ticketId: string,
  action: SupportAction,
) {
  return respond(async () => {
    const auth = await getAuthContext(request);
    return performSupportAction(auth, ticketId, action, await requestBody(request), request.headers.get('Idempotency-Key'));
  });
}
