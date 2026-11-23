// M6 (owner 2026-11-23): a bed freed by a discharge, bed move or transfer needs cleaning before
// the next patient. Its operational status becomes 'cleaning' (shown as "Needs cleaning"); new
// assignments refuse it; Housekeeping marks it clean, which makes it available again.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { requireAnyPermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

export const BED_NEEDS_CLEANING = 'cleaning';

/** Marks freed beds as needing cleaning (only beds that were available; others keep their status). */
export async function markBedsForCleaning(client: PoolClient, bedIds: (string | null | undefined)[]): Promise<string[]> {
  const ids = [...new Set(bedIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return [];
  const updated = await client.query<{ id: string }>(
    `UPDATE hms.beds SET operational_status = $2,
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('cleaningSince', now())
      WHERE id = ANY($1::uuid[]) AND active AND operational_status = 'available'
      RETURNING id`, [ids, BED_NEEDS_CLEANING]);
  return updated.rows.map((r) => r.id);
}

const CLEANING_READERS = [PERMISSIONS.HOUSEKEEPING.READ, PERMISSIONS.BEDS.READ];
const CLEANERS = [PERMISSIONS.HOUSEKEEPING.EXECUTE, PERMISSIONS.BEDS.UPDATE];

/** GET /api/v1/beds/cleaning - beds waiting for housekeeping, oldest first. */
export async function listBedsToCleanHandler(req: NextRequest) {
  try {
    const auth = await requireAnyPermission(req, CLEANING_READERS);
    const { rows } = await query(`
      SELECT b.id, b.bed_number, r.room_number, w.name AS ward_name, f.name AS facility_name,
             (b.metadata->>'cleaningSince') AS cleaning_since
        FROM hms.beds b JOIN hms.wards w ON w.id = b.ward_id JOIN hms.facilities f ON f.id = w.facility_id AND f.organization_id = $1
        LEFT JOIN hms.rooms r ON r.id = b.room_id
       WHERE b.active AND b.operational_status = $2
       ORDER BY (b.metadata->>'cleaningSince') NULLS FIRST, w.name, b.bed_number`, [auth.organizationId, BED_NEEDS_CLEANING]);
    return successResponse(rows.map((r) => ({ id: r.id, bedNumber: r.bed_number, roomNumber: r.room_number, wardName: r.ward_name, facilityName: r.facility_name, cleaningSince: r.cleaning_since })));
  } catch (error) { return errorResponse(error); }
}

/** POST /api/v1/beds/{bedId}/mark-clean - housekeeping finished; the bed is available again. */
export async function markBedCleanHandler(req: NextRequest, bedId: string) {
  try {
    const auth = await requireAnyPermission(req, CLEANERS);
    if (!/^[0-9a-f-]{36}$/i.test(bedId)) throw new ValidationError('Bed id must be a valid identifier.');
    const bed = await transaction(async (client) => {
      const found = await client.query<{ id: string; operational_status: string; bed_number: string }>(`
        SELECT b.id, b.operational_status, b.bed_number FROM hms.beds b JOIN hms.wards w ON w.id = b.ward_id
          JOIN hms.facilities f ON f.id = w.facility_id AND f.organization_id = $2
         WHERE b.id = $1 FOR UPDATE OF b`, [bedId, auth.organizationId]);
      if (!found.rows[0]) throw new NotFoundError('Bed was not found in this organization.');
      if (found.rows[0].operational_status !== BED_NEEDS_CLEANING) throw new ConflictError('This bed is not waiting for cleaning.');
      await client.query(`UPDATE hms.beds SET operational_status = 'available',
          metadata = (COALESCE(metadata, '{}'::jsonb) - 'cleaningSince') || jsonb_build_object('lastCleanedAt', now(), 'lastCleanedBy', $2::text)
        WHERE id = $1`, [bedId, auth.userId]);
      await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'bed.marked_clean', entityType: 'beds', entityId: bedId,
        oldValues: { operationalStatus: BED_NEEDS_CLEANING }, newValues: { operationalStatus: 'available' } });
      return { id: bedId, bedNumber: found.rows[0].bed_number, operationalStatus: 'available' };
    });
    return successResponse(bed);
  } catch (error) { return errorResponse(error); }
}
