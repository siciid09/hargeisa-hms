// Patient app: request an ambulance and follow it (backlog 2026-11-21 item 8).
//   POST /api/v1/patients/me/ambulance-requests   Idempotency-Key header required
//        { reason, pickupLocation?, pickupLatitude?, pickupLongitude?, callerPhone?, priority?, notes? }
//        -> 201 { id, requestNumber, status: 'requested' }   (shows up in Ambulance / Transport → Requests)
//   GET  /api/v1/patients/me/ambulance-requests  -> the patient's last 20 requests with dispatch and trip times
// The caller is the signed-in patient-app user linked to a patient record (patient_user_links,
// relationship 'self'); the request is filed at the facility that runs the ambulances.
import { NextRequest, NextResponse } from 'next/server';

import { getAuthenticatedUserId } from '@/lib/auth';
import { errorResponse, successResponse } from '@/lib/response';
import { createPatientAppRequest, listPatientAppRequests } from '@/modules/ambulance/ambulance.service';
import { findPatientForAuthUser } from '@/modules/patient-health/patient-health.repository';

export const dynamic = 'force-dynamic';

async function identity(req: NextRequest) {
  const authUserId = await getAuthenticatedUserId(req);
  return findPatientForAuthUser(authUserId);
}

const notLinked = () => NextResponse.json({ success: false, data: null, error: { code: 'PATIENT_ACCOUNT_NOT_LINKED', message: 'This account is not linked to a patient record.' } }, { status: 404 });

export async function GET(req: NextRequest) {
  try {
    const patient = await identity(req);
    if (!patient) return notLinked();
    return successResponse(await listPatientAppRequests(patient));
  } catch (error) { return errorResponse(error); }
}

export async function POST(req: NextRequest) {
  try {
    const patient = await identity(req);
    if (!patient) return notLinked();
    let body: unknown;
    try { body = await req.json(); } catch { body = null; }
    return successResponse(await createPatientAppRequest(patient, req.headers.get('Idempotency-Key') ?? '', body), 201);
  } catch (error) { return errorResponse(error); }
}
