// Appointment requests from the patient app (owner decisions 2026-12-07, FIX-LIST item 1):
// - reception is told when a request arrives and sees a "Waiting app requests" box on Appointments;
// - after 2 working hours without an answer: a reminder to reception (owner, note 130);
// - after 4 working hours: the clinic's department head and the administrators are told;
// - still unanswered 2 hours before the appointment: it is cancelled, the time is freed, and the patient's
//   app shows "Not confirmed in time. Please choose another time."
// Working hours: facility metadata.workingHours { days: [0-6, 0 = Sunday], start: 'HH:MM', end: 'HH:MM' };
// until a facility sets them, DEFAULT_WORKING_HOURS. Each step is marked in the appointment's metadata in the
// same statement that selects it, so it happens once even with two servers.
import type { PoolClient } from 'pg';
import { query, transaction } from '@/lib/database';

export type WorkingHours = { days: number[]; start: string; end: string };
/** Saturday to Thursday, 08:00 to 17:00, Hargeisa time (to be confirmed by the owner). */
export const DEFAULT_WORKING_HOURS: WorkingHours = { days: [6, 0, 1, 2, 3, 4], start: '08:00', end: '17:00' };
export const REMIND_RECEPTION_AFTER_MIN = 120; // owner 7 Dec 2026 (note 130): 2 working hours
export const ESCALATE_AFTER_MIN = 240;
export const AUTO_CANCEL_BEFORE_MS = 2 * 3600_000;
export const NOT_CONFIRMED_TEXT = 'Not confirmed in time. Please choose another time.';
const HOSPITAL_OFFSET_MIN = 180; // Africa/Mogadishu, UTC+3 all year

const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0); };

export function workingHoursOf(metadata: unknown): WorkingHours {
  const wh = (metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).workingHours : null) as Partial<WorkingHours> | null;
  const ok = wh && Array.isArray(wh.days) && wh.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    && typeof wh.start === 'string' && typeof wh.end === 'string' && /^\d{2}:\d{2}$/.test(wh.start) && /^\d{2}:\d{2}$/.test(wh.end) && minutesOf(wh.end) > minutesOf(wh.start);
  return ok ? { days: wh.days as number[], start: wh.start as string, end: wh.end as string } : DEFAULT_WORKING_HOURS;
}

/** Working minutes between two moments, counting only the facility's working days and hours (Hargeisa time). */
export function workingMinutesBetween(from: Date, to: Date, wh: WorkingHours = DEFAULT_WORKING_HOURS): number {
  if (to <= from) return 0;
  const local = (d: Date) => new Date(d.valueOf() + HOSPITAL_OFFSET_MIN * 60_000);
  const a = local(from); const b = local(to);
  const open = minutesOf(wh.start); const close = minutesOf(wh.end);
  let total = 0;
  const day = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  for (let i = 0; i < 400 && day <= b; i += 1, day.setUTCDate(day.getUTCDate() + 1)) {
    if (!wh.days.includes(day.getUTCDay())) continue;
    const s = new Date(day.valueOf() + open * 60_000); const e = new Date(day.valueOf() + close * 60_000);
    const from2 = a > s ? a : s; const to2 = b < e ? b : e;
    if (to2 > from2) total += (to2.valueOf() - from2.valueOf()) / 60_000;
  }
  return Math.floor(total);
}

/** Note 134: patients may only ask for times inside the facility's working hours (whole slot inside one day). */
export function insideWorkingHours(start: Date, end: Date, wh: WorkingHours = DEFAULT_WORKING_HOURS): boolean {
  const local = (d: Date) => new Date(d.valueOf() + HOSPITAL_OFFSET_MIN * 60_000);
  const s = local(start); const e = local(end);
  if (s.getUTCFullYear() !== e.getUTCFullYear() || s.getUTCMonth() !== e.getUTCMonth() || s.getUTCDate() !== e.getUTCDate()) return false;
  if (!wh.days.includes(s.getUTCDay())) return false;
  const sm = s.getUTCHours() * 60 + s.getUTCMinutes(); const em = e.getUTCHours() * 60 + e.getUTCMinutes();
  return sm >= minutesOf(wh.start) && em <= minutesOf(wh.end) && em > sm;
}

/** Working hours of the facility that runs a clinic (department). */
export async function workingHoursForDepartment(departmentId: string): Promise<WorkingHours> {
  const r = await query<{ metadata: unknown }>('SELECT f.metadata FROM hms.departments d JOIN hms.facilities f ON f.id = d.facility_id WHERE d.id = $1::uuid', [departmentId]);
  return workingHoursOf(r.rows[0]?.metadata);
}

type Target = { organizationId: string; facilityId: string; departmentId: string | null; roles: string[]; departmentScoped?: boolean };

/** In-app notification to the active staff with one of the roles, in this facility (or organization-wide). */
async function notifyRoles(db: Pick<PoolClient, 'query'>, t: Target, n: { type: string; title: string; body: string; priority: 'normal' | 'high' | 'urgent'; appointmentId: string }) {
  await db.query(`
    INSERT INTO hms.notifications (organization_id, facility_id, recipient_user_id, recipient_staff_id, notification_type, title, body, priority, channel, status,
      source_domain, source_entity_type, source_entity_id, action_path, action_label, metadata)
    SELECT DISTINCT ON (s.user_id) $1::uuid, $2::uuid, s.user_id, s.id, $5, left($6, 180), left($7, 2000), $8, 'in_app', 'unread',
      'appointments', 'appointment', $9::uuid, '/appointments?open=' || $9::text, 'Open the request', '{}'::jsonb
    FROM hms.roles ro
    JOIN hms.user_roles ur ON ur.role_id = ro.id AND ur.active AND (ur.starts_at IS NULL OR ur.starts_at <= now()) AND (ur.ends_at IS NULL OR ur.ends_at > now())
      AND (ur.facility_id IS NULL OR ur.facility_id = $2::uuid)
      AND (NOT $4::boolean OR ro.code <> 'department-head' OR ur.department_id IS NULL OR ur.department_id = $3::uuid)
    JOIN hms.staff s ON s.user_id = ur.user_id AND s.organization_id = $1::uuid AND lower(btrim(s.employment_status)) = 'active'
    WHERE ro.organization_id = $1::uuid AND ro.active AND ro.code = ANY($10::text[])`,
  [t.organizationId, t.facilityId, t.departmentId, Boolean(t.departmentScoped), n.type, n.title, n.body, n.priority, n.appointmentId, t.roles]);
}

const when = (d: Date | string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Mogadishu' }).format(new Date(d));

/** Called in the same transaction that saves a new request from the app. */
export async function notifyReceptionOfNewRequest(client: PoolClient, a: { organizationId: string; facilityId: string; departmentId: string; appointmentId: string; start: string; clinic?: string | null }) {
  await notifyRoles(client, { organizationId: a.organizationId, facilityId: a.facilityId, departmentId: a.departmentId, roles: ['receptionist'] }, {
    type: 'appointments.app_request_new', priority: 'normal', appointmentId: a.appointmentId,
    title: 'New appointment request from the patient app',
    body: `A patient asked for ${when(a.start)}${a.clinic ? ` in ${a.clinic}` : ''}. Accept or decline it on Appointments (Waiting app requests).`,
  });
}

export type WaitingRequest = { id: string; patientId: string; patientName: string; medicalRecordNumber: string | null; clinic: string | null; doctor: string | null;
  start: string; askedAt: string; waitedWorkingMinutes: number; remindedAt: string | null; escalatedAt: string | null; facilityId: string };

/** Requests still waiting for reception, oldest first. */
export async function listWaitingAppRequests(organizationId: string, facilityId?: string | null, now = new Date()): Promise<WaitingRequest[]> {
  const rows = await query<{ id: string; patient_id: string; patient_name: string; mrn: string | null; clinic: string | null; doctor: string | null; scheduled_start: Date; created_at: Date; metadata: Record<string, unknown> | null; facility_id: string; f_meta: unknown }>(`
    SELECT a.id, a.patient_id, NULLIF(concat_ws(' ', p.first_name, p.middle_name, p.last_name), '') AS patient_name, p.medical_record_number AS mrn,
      d.name AS clinic, NULLIF(concat_ws(' ', s.first_name, s.last_name), '') AS doctor, a.scheduled_start, a.created_at, a.metadata, a.facility_id, f.metadata AS f_meta
    FROM hms.appointments a JOIN hms.facilities f ON f.id = a.facility_id AND f.organization_id = $1::uuid
    JOIN hms.patients p ON p.id = a.patient_id LEFT JOIN hms.departments d ON d.id = a.department_id LEFT JOIN hms.staff s ON s.id = a.provider_staff_id
    WHERE a.status = 'requested' AND a.scheduled_start > now() AND ($2::uuid IS NULL OR a.facility_id = $2::uuid)
    ORDER BY a.created_at ASC LIMIT 100`, [organizationId, facilityId || null]);
  return rows.rows.map((r) => ({
    id: r.id, patientId: r.patient_id, patientName: r.patient_name ?? 'Patient', medicalRecordNumber: r.mrn, clinic: r.clinic, doctor: r.doctor,
    start: new Date(r.scheduled_start).toISOString(), askedAt: new Date(r.created_at).toISOString(), facilityId: r.facility_id,
    waitedWorkingMinutes: workingMinutesBetween(new Date(r.created_at), now, workingHoursOf(r.f_meta)),
    remindedAt: typeof r.metadata?.receptionRemindedAt === 'string' ? r.metadata.receptionRemindedAt : null,
    escalatedAt: typeof r.metadata?.escalatedAt === 'string' ? r.metadata.escalatedAt : null,
  }));
}

/** One run of the background job; returns what it did. Tests pass onlyAppointmentIds so they touch only their own TEST- requests. */
export async function sweepAppRequests(now = new Date(), options: { onlyAppointmentIds?: string[] } = {}) {
  const done = { reminded: 0, escalated: 0, cancelled: 0 };
  const rows = await query<{ id: string; organization_id: string; facility_id: string; department_id: string | null; patient_id: string; scheduled_start: Date; created_at: Date; metadata: Record<string, unknown> | null; f_meta: unknown; clinic: string | null }>(`
    SELECT a.id, f.organization_id, a.facility_id, a.department_id, a.patient_id, a.scheduled_start, a.created_at, a.metadata, f.metadata AS f_meta, d.name AS clinic
    FROM hms.appointments a JOIN hms.facilities f ON f.id = a.facility_id LEFT JOIN hms.departments d ON d.id = a.department_id
    WHERE a.status = 'requested' AND a.cancelled_at IS NULL AND ($1::uuid[] IS NULL OR a.id = ANY($1::uuid[])) LIMIT 500`, [options.onlyAppointmentIds ?? null]);
  for (const r of rows.rows) {
    const meta = r.metadata ?? {};
    const startMs = new Date(r.scheduled_start).valueOf();
    if (startMs - now.valueOf() <= AUTO_CANCEL_BEFORE_MS) {
      const cancelled = await transaction(async (client) => {
        const u = await client.query(`UPDATE hms.appointments SET status = 'cancelled', cancelled_at = now(), cancellation_reason = $2, updated_at = now(),
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('autoCancelledAt', now(), 'autoCancelReason', 'not_confirmed_in_time')
          WHERE id = $1::uuid AND status = 'requested' RETURNING id`, [r.id, NOT_CONFIRMED_TEXT]);
        if (!u.rowCount) return false;
        await client.query(`INSERT INTO hms.audit_logs (organization_id, user_id, patient_id, action, entity_type, entity_id, old_values, new_values)
          VALUES ($1, NULL, $2, 'APPOINTMENT_REQUEST_AUTO_CANCELLED', 'appointments', $3, $4::jsonb, $5::jsonb)`,
        [r.organization_id, r.patient_id, r.id, JSON.stringify({ status: 'requested' }), JSON.stringify({ status: 'cancelled', reason: NOT_CONFIRMED_TEXT, by: 'system: not answered 2 hours before the time' })]);
        await notifyRoles(client, { organizationId: r.organization_id, facilityId: r.facility_id, departmentId: r.department_id, roles: ['receptionist'] }, {
          type: 'appointments.app_request_auto_cancelled', priority: 'normal', appointmentId: r.id,
          title: 'App request cancelled: not answered in time',
          body: `A patient's request for ${when(r.scheduled_start)}${r.clinic ? ` in ${r.clinic}` : ''} was not answered 2 hours before the time. It was cancelled, the time is free again, and the patient was asked to choose another time.`,
        });
        return true;
      });
      if (cancelled) done.cancelled += 1;
      continue;
    }
    const waited = workingMinutesBetween(new Date(r.created_at), now, workingHoursOf(r.f_meta));
    if (waited >= ESCALATE_AFTER_MIN && !meta.escalatedAt) {
      const ok = await transaction(async (client) => {
        const u = await client.query(`UPDATE hms.appointments SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('escalatedAt', now())
          WHERE id = $1::uuid AND status = 'requested' AND NOT (COALESCE(metadata, '{}'::jsonb) ? 'escalatedAt') RETURNING id`, [r.id]);
        if (!u.rowCount) return false;
        await notifyRoles(client, { organizationId: r.organization_id, facilityId: r.facility_id, departmentId: r.department_id, roles: ['department-head', 'admin'], departmentScoped: true }, {
          type: 'appointments.app_request_waiting_long', priority: 'high', appointmentId: r.id,
          title: 'App request waiting more than 4 working hours',
          body: `A patient's request for ${when(r.scheduled_start)}${r.clinic ? ` in ${r.clinic}` : ''} has waited ${Math.floor(waited / 60)} working hours for reception. Please make sure it is answered.`,
        });
        return true;
      });
      if (ok) done.escalated += 1;
    } else if (waited >= REMIND_RECEPTION_AFTER_MIN && !meta.receptionRemindedAt && !meta.escalatedAt) {
      const ok = await transaction(async (client) => {
        const u = await client.query(`UPDATE hms.appointments SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('receptionRemindedAt', now())
          WHERE id = $1::uuid AND status = 'requested' AND NOT (COALESCE(metadata, '{}'::jsonb) ? 'receptionRemindedAt') RETURNING id`, [r.id]);
        if (!u.rowCount) return false;
        await notifyRoles(client, { organizationId: r.organization_id, facilityId: r.facility_id, departmentId: r.department_id, roles: ['receptionist'] }, {
          type: 'appointments.app_request_reminder', priority: 'high', appointmentId: r.id,
          title: 'Reminder: an app request is waiting',
          body: `A patient's request for ${when(r.scheduled_start)}${r.clinic ? ` in ${r.clinic}` : ''} has waited over 2 working hours. Accept or decline it on Appointments.`,
        });
        return true;
      });
      if (ok) done.reminded += 1;
    }
  }
  return done;
}
