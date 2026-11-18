// Bed board (C11, owner feedback 2026-11-18): every ward and bed, free or occupied, and which
// patient is in which bed. GET /api/v1/beds/board?facilityId=<uuid>
// Needs beds.read. Patient names/MRNs are included only for staff who can read patients or
// admissions; others see "Occupied".
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { checkPermission, requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';

const boardSchema = z.object({ facilityId: z.uuid().optional() }).strict();

export type BoardBed = {
  id: string; bedNumber: string; bedType: string | null; operationalStatus: string; active: boolean;
  roomId: string | null; roomNumber: string | null;
  occupied: boolean; assignedAt: string | null;
  patientId: string | null; patientName: string | null; patientMrn: string | null; admissionId: string | null; admissionNumber: string | null;
};
export type BoardWard = {
  id: string; name: string; code: string | null; wardType: string | null; facilityId: string; facilityName: string;
  totals: { beds: number; occupied: number; free: number; unavailable: number }; beds: BoardBed[];
};

/** Bed state shown on the board: occupied wins; otherwise free only when active and available. */
export function bedState(bed: Pick<BoardBed, 'occupied' | 'active' | 'operationalStatus'>): 'occupied' | 'free' | 'unavailable' {
  if (bed.occupied) return 'occupied';
  return bed.active && (bed.operationalStatus ?? 'available') === 'available' ? 'free' : 'unavailable';
}

export function groupBoard(rows: Array<Record<string, unknown>>, showPatients: boolean): BoardWard[] {
  const wards = new Map<string, BoardWard>();
  for (const r of rows) {
    const wardId = String(r.ward_id);
    let ward = wards.get(wardId);
    if (!ward) {
      ward = { id: wardId, name: String(r.ward_name), code: (r.ward_code as string) ?? null, wardType: (r.ward_type as string) ?? null, facilityId: String(r.facility_id), facilityName: String(r.facility_name), totals: { beds: 0, occupied: 0, free: 0, unavailable: 0 }, beds: [] };
      wards.set(wardId, ward);
    }
    if (!r.bed_id) continue;
    const occupied = Boolean(r.assignment_id);
    const bed: BoardBed = {
      id: String(r.bed_id), bedNumber: String(r.bed_number), bedType: (r.bed_type as string) ?? null, operationalStatus: String(r.operational_status ?? 'available'), active: Boolean(r.bed_active),
      roomId: (r.room_id as string) ?? null, roomNumber: (r.room_number as string) ?? null,
      occupied, assignedAt: r.assigned_at ? new Date(r.assigned_at as string).toISOString() : null,
      patientId: occupied ? (r.patient_id as string) : null,
      patientName: occupied && showPatients ? String(r.patient_name || 'Patient') : occupied ? 'Occupied' : null,
      patientMrn: occupied && showPatients ? (r.patient_mrn as string) ?? null : null,
      admissionId: occupied ? (r.admission_id as string) ?? null : null,
      admissionNumber: occupied && showPatients ? (r.admission_number as string) ?? null : null,
    };
    if (!showPatients) bed.patientId = null;
    ward.beds.push(bed);
    ward.totals.beds++; ward.totals[bedState(bed)]++;
  }
  return [...wards.values()];
}

export async function getBedBoard(organizationId: string, raw: unknown, showPatients: boolean): Promise<BoardWard[]> {
  const parsed = boardSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError('Invalid bed board filters.', parsed.error.issues);
  const { rows } = await query(
    `SELECT w.id AS ward_id, w.name AS ward_name, w.code AS ward_code, w.ward_type, f.id AS facility_id, f.name AS facility_name,
            b.id AS bed_id, b.bed_number, b.bed_type, b.operational_status, b.active AS bed_active,
            r.id AS room_id, r.room_number,
            ba.id AS assignment_id, ba.starts_at AS assigned_at, ba.patient_id, ba.admission_id, a.admission_number,
            NULLIF(concat_ws(' ', p.first_name, p.middle_name, p.last_name), '') AS patient_name, p.medical_record_number AS patient_mrn
       FROM hms.wards w
       JOIN hms.facilities f ON f.id = w.facility_id AND f.organization_id = $1
       LEFT JOIN hms.beds b ON b.ward_id = w.id AND b.active
       LEFT JOIN hms.rooms r ON r.id = b.room_id
       LEFT JOIN LATERAL (SELECT ba.* FROM hms.bed_assignments ba
                           WHERE ba.bed_id = b.id AND ba.status = 'active' AND ba.ends_at IS NULL
                           ORDER BY ba.starts_at DESC, ba.id DESC LIMIT 1) ba ON true
       LEFT JOIN hms.admissions a ON a.id = ba.admission_id
       LEFT JOIN hms.patients p ON p.id = ba.patient_id AND p.organization_id = $1
      WHERE w.active AND ($2::uuid IS NULL OR w.facility_id = $2)
      ORDER BY f.name, w.name, r.room_number NULLS LAST, b.bed_number`,
    [organizationId, parsed.data.facilityId ?? null],
  );
  return groupBoard(rows, showPatients);
}

export async function bedBoardHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, 'beds.read');
    const showPatients = (await checkPermission(req, 'patients.read')).allowed || (await checkPermission(req, 'admissions.read')).allowed;
    const params = Object.fromEntries(new URL(req.url).searchParams.entries());
    return successResponse(await getBedBoard(auth.organizationId, params, showPatients));
  } catch (error) {
    return errorResponse(error);
  }
}
