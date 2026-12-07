// Patient app, Step 1 (owner decisions 2026-12-05, PATIENT-APP-PLAN.md section 7):
//   GET  /api/v1/patients/me/appointments                    own appointments, newest first
//   GET  /api/v1/patients/me/booking-options                 clinics and their doctors
//   GET  /api/v1/patients/me/free-slots?departmentId=&from=&days=   free times (at least 2 hours ahead)
//   POST /api/v1/patients/me/appointment-requests            ask for a free time; reception confirms
//   POST /api/v1/patients/me/appointments/{id}/cancel        until 2 hours before
//   GET  /api/v1/patients/me/receipts                        payment receipts (no bills in version 1)
// The patient is always the one linked to the login (patient_user_links); an ID sent by the app is
// never trusted. A request holds its time like a booking, so two people cannot ask for the same slot.
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { getAuthenticatedUserId } from '@/lib/auth';
import { query, transaction } from '@/lib/database';
import { HOSPITAL_TZ } from '@/lib/dates';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { appointmentReference, findFreeSlots, listBookingOptions } from '@/modules/appointments/booking-slots';
import { acquireProviderAppointmentLock, writeAppointmentAuditLog } from '@/modules/appointments/appointment.repository';
import { insideWorkingHours, notifyReceptionOfNewRequest, workingHoursForDepartment } from '@/modules/appointments/app-requests';
import { findPatientForAuthUser, type PortalPatientIdentity } from '@/modules/patient-health/patient-health.repository';

/** Owner decision 2026-12-05: the patient may cancel until 2 hours before; requests also need 2 hours. */
export const PATIENT_NOTICE_MS = 2 * 3600_000;
/** Open requests a patient may have waiting for reception at one time. */
export const MAX_OPEN_REQUESTS = 3;
const CANCELLABLE = ['requested', 'booked', 'confirmed', 'rescheduled'];

class NotLinkedError extends Error {}
async function identity(req: NextRequest): Promise<PortalPatientIdentity> {
  const patient = await findPatientForAuthUser(await getAuthenticatedUserId(req));
  if (!patient) throw new NotLinkedError();
  return patient;
}
function fail(error: unknown) {
  if (error instanceof NotLinkedError) return NextResponse.json({ success: false, data: null, error: { code: 'PATIENT_ACCOUNT_NOT_LINKED', message: 'This account is not linked to a patient record. Ask reception for an app code.' } }, { status: 404 });
  return errorResponse(error);
}
async function body(req: NextRequest) { try { return await req.json(); } catch { return {}; } }
const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: HOSPITAL_TZ }).format(new Date(iso));

export async function listMyAppointments(me: PortalPatientIdentity, now = Date.now()) {
  const result = await query<{ id: string; status: string; scheduled_start: Date | string; scheduled_end: Date | string | null; appointment_type: string | null; reason: string | null;
    department_name: string | null; facility_name: string | null; provider_name: string | null; cancellation_reason: string | null }>(`
    SELECT a.id, a.status, a.scheduled_start, a.scheduled_end, a.appointment_type, a.reason, a.cancellation_reason, d.name AS department_name, f.name AS facility_name,
      (SELECT COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) FROM hms.staff s WHERE s.id = a.provider_staff_id) AS provider_name
    FROM hms.appointments a JOIN hms.facilities f ON f.id = a.facility_id AND f.organization_id = $2
    LEFT JOIN hms.departments d ON d.id = a.department_id
    WHERE a.patient_id = $1 ORDER BY a.scheduled_start DESC LIMIT 100`, [me.patientId, me.organizationId]);
  return result.rows.map((a) => {
    const start = new Date(a.scheduled_start).toISOString();
    return { id: a.id, reference: appointmentReference(a.id), status: a.status, waitingForReception: a.status === 'requested', start, end: a.scheduled_end ? new Date(a.scheduled_end).toISOString() : null,
      clinic: a.department_name, facility: a.facility_name, doctor: a.provider_name, reason: a.reason, cancellationReason: a.cancellation_reason,
      canCancel: CANCELLABLE.includes(a.status) && new Date(start).valueOf() - now >= PATIENT_NOTICE_MS };
  });
}

const slotsSchema = z.object({ departmentId: z.uuid(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.coerce.number().int().min(1).max(14).default(7) });
export async function myFreeSlots(me: PortalPatientIdentity, raw: unknown, now = Date.now()) {
  const parsed = slotsSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError('Choose a clinic and a start day.');
  const found = await findFreeSlots(me.organizationId, { ...parsed.data, providerStaffId: undefined });
  const wh = await workingHoursForDepartment(parsed.data.departmentId); // note 134: no night times for patients
  return { timezone: found.timezone, days: found.days.map((d) => ({ date: d.date, slots: d.slots.filter((s) => new Date(s.start).valueOf() - now >= PATIENT_NOTICE_MS && insideWorkingHours(new Date(s.start), new Date(s.end), wh))
    .map((s) => ({ start: s.start, end: s.end, providerStaffId: s.providerStaffId, doctor: s.providerName, room: s.locationName })) })) };
}

const requestSchema = z.object({
  departmentId: z.uuid(), providerStaffId: z.uuid(), start: z.iso.datetime({ offset: true }),
  reason: z.string().trim().max(500).optional(),
}).strict();
export async function requestAppointment(me: PortalPatientIdentity, raw: unknown, now = Date.now()) {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError('Choose a clinic, a doctor and a free time.', parsed.error.issues);
  const data = parsed.data;
  if (new Date(data.start).valueOf() - now < PATIENT_NOTICE_MS) throw new ValidationError('Choose a time at least 2 hours from now.');
  // The slot must be one the clinic really offers.
  const offered = await findFreeSlots(me.organizationId, { departmentId: data.departmentId, providerStaffId: data.providerStaffId, from: dayOf(data.start), days: 1 });
  const slot = offered.days.flatMap((d) => d.slots).find((s) => new Date(s.start).valueOf() === new Date(data.start).valueOf());
  if (!slot) throw new ConflictError('This time is no longer free. Choose another time.');
  if (!insideWorkingHours(new Date(slot.start), new Date(slot.end), await workingHoursForDepartment(data.departmentId))) throw new ValidationError('Choose a time inside the working hours of the clinic.');
  return transaction(async (client) => {
    const dept = await client.query<{ facility_id: string }>(`SELECT d.facility_id FROM hms.departments d JOIN hms.facilities f ON f.id = d.facility_id AND f.organization_id = $2 WHERE d.id = $1 AND d.active`, [data.departmentId, me.organizationId]);
    if (!dept.rows[0]) throw new NotFoundError('This clinic was not found.');
    await acquireProviderAppointmentLock(me.organizationId, data.providerStaffId, client);
    const open = await client.query<{ n: string }>(`SELECT count(*) AS n FROM hms.appointments WHERE patient_id = $1 AND status = 'requested' AND scheduled_start > now()`, [me.patientId]);
    if (Number(open.rows[0].n) >= MAX_OPEN_REQUESTS) throw new ConflictError(`You already have ${MAX_OPEN_REQUESTS} requests waiting for reception. Wait for an answer or cancel one.`);
    const clash = await client.query(`SELECT 1 FROM hms.appointments a WHERE a.provider_staff_id = $1 AND LOWER(a.status) <> 'cancelled' AND a.cancelled_at IS NULL
      AND a.scheduled_start < $3::timestamptz AND COALESCE(a.scheduled_end, a.scheduled_start + interval '1 minute') > $2::timestamptz LIMIT 1`, [data.providerStaffId, slot.start, slot.end]);
    if (clash.rowCount) throw new ConflictError('This time is no longer free. Choose another time.');
    const inserted = await client.query<{ id: string }>(`INSERT INTO hms.appointments (facility_id, patient_id, department_id, provider_staff_id, location_id, appointment_type, reason, status, scheduled_start, scheduled_end, created_by, metadata)
      VALUES ($1, $2, $3, $4, $5, 'patient_app_request', $6, 'requested', $7, $8, $9, $10::jsonb) RETURNING id`,
      [dept.rows[0].facility_id, me.patientId, data.departmentId, data.providerStaffId, slot.locationId, data.reason || null, slot.start, slot.end, me.appUserId, JSON.stringify({ source: 'patient_app' })]);
    const id = inserted.rows[0].id;
    await client.query(`UPDATE hms.appointments SET metadata = metadata || jsonb_build_object('appointmentReference', $2::text) WHERE id = $1`, [id, appointmentReference(id)]);
    await writeAppointmentAuditLog(client, { organizationId: me.organizationId, appUserId: me.appUserId, appointmentId: id, patientId: me.patientId, action: 'APPOINTMENT_REQUESTED_BY_PATIENT',
      oldValues: null, newValues: { status: 'requested', scheduledStart: slot.start, providerStaffId: data.providerStaffId, source: 'patient_app' } });
    const clinic = await client.query<{ name: string }>('SELECT name FROM hms.departments WHERE id = $1', [data.departmentId]);
    await notifyReceptionOfNewRequest(client, { organizationId: me.organizationId, facilityId: dept.rows[0].facility_id, departmentId: data.departmentId, appointmentId: id, start: slot.start, clinic: clinic.rows[0]?.name });
    return { id, reference: appointmentReference(id), status: 'requested', start: slot.start, end: slot.end, doctor: slot.providerName, message: 'Your request was sent. Reception will confirm it.' };
  });
}

const cancelSchema = z.object({ reason: z.string().trim().max(300).optional() }).strict();
export async function cancelMyAppointment(me: PortalPatientIdentity, appointmentId: string, raw: unknown, now = Date.now()) {
  if (!z.uuid().safeParse(appointmentId).success) throw new NotFoundError('Appointment not found.');
  const parsed = cancelSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ValidationError('The reason is too long.');
  return transaction(async (client) => {
    const found = await client.query<{ status: string; scheduled_start: Date | string }>(`SELECT a.status, a.scheduled_start FROM hms.appointments a JOIN hms.facilities f ON f.id = a.facility_id AND f.organization_id = $3
      WHERE a.id = $1 AND a.patient_id = $2 FOR UPDATE OF a`, [appointmentId, me.patientId, me.organizationId]);
    const row = found.rows[0];
    if (!row) throw new NotFoundError('Appointment not found.'); // also for another patient's appointment
    if (!CANCELLABLE.includes(row.status)) throw new ConflictError('This appointment cannot be cancelled.');
    if (new Date(row.scheduled_start).valueOf() - now < PATIENT_NOTICE_MS) throw new ConflictError('It is less than 2 hours before the appointment. Please call the hospital to cancel.');
    const reason = `Cancelled by the patient in the app${parsed.data.reason ? `: ${parsed.data.reason}` : ''}`;
    await client.query(`UPDATE hms.appointments SET status = 'cancelled', cancelled_at = now(), cancellation_reason = $2, updated_at = now() WHERE id = $1`, [appointmentId, reason]);
    await writeAppointmentAuditLog(client, { organizationId: me.organizationId, appUserId: me.appUserId, appointmentId, patientId: me.patientId, action: 'APPOINTMENT_CANCELLED_BY_PATIENT',
      oldValues: { status: row.status }, newValues: { status: 'cancelled', reason } });
    return { id: appointmentId, status: 'cancelled' };
  });
}

/** Owner decision 2026-12-05: receipts first, bills later. */
export async function listMyReceipts(me: PortalPatientIdentity) {
  const result = await query<{ id: string; payment_number: string; paid_at: Date | string; amount: string; currency: string; payment_method: string; status: string; reversed_at: Date | string | null; invoice_number: string | null; facility_name: string | null }>(`
    SELECT p.id, p.payment_number, p.paid_at, p.amount, p.currency, p.payment_method, p.status, p.reversed_at, i.invoice_number, f.name AS facility_name
    FROM hms.payments p LEFT JOIN hms.invoices i ON i.id = p.invoice_id LEFT JOIN hms.facilities f ON f.id = p.facility_id
    WHERE p.patient_id = $1 AND p.organization_id = $2 ORDER BY p.paid_at DESC LIMIT 200`, [me.patientId, me.organizationId]);
  return result.rows.map((r) => ({ id: r.id, receiptNumber: r.payment_number, paidAt: new Date(r.paid_at).toISOString(), amount: Number(r.amount), currency: r.currency,
    method: r.payment_method, cancelled: r.status === 'reversed', cancelledAt: r.reversed_at ? new Date(r.reversed_at).toISOString() : null, invoiceNumber: r.invoice_number, facility: r.facility_name }));
}

export const myAppointmentsHandler = async (req: NextRequest) => { try { return successResponse(await listMyAppointments(await identity(req))); } catch (e) { return fail(e); } };
export const myBookingOptionsHandler = async (req: NextRequest) => { try { const me = await identity(req); return successResponse((await listBookingOptions(me.organizationId)).map((c) => ({ id: c.id, name: c.name, facility: c.facilityName, doctors: c.doctors.map((d) => ({ id: d.id, name: d.name, title: d.title })) }))); } catch (e) { return fail(e); } };
export const myFreeSlotsHandler = async (req: NextRequest) => { try { return successResponse(await myFreeSlots(await identity(req), Object.fromEntries(req.nextUrl.searchParams.entries()))); } catch (e) { return fail(e); } };
export const requestAppointmentHandler = async (req: NextRequest) => { try { const me = await identity(req); return successResponse(await requestAppointment(me, await body(req)), 201); } catch (e) { return fail(e); } };
export const cancelMyAppointmentHandler = async (req: NextRequest, appointmentId: string) => { try { const me = await identity(req); return successResponse(await cancelMyAppointment(me, appointmentId, await body(req))); } catch (e) { return fail(e); } };
export const myReceiptsHandler = async (req: NextRequest) => { try { return successResponse(await listMyReceipts(await identity(req))); } catch (e) { return fail(e); } };
