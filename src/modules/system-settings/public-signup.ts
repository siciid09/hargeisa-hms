// Admin switch for public sign-up (owner request 2026-11-24: build the switch, keep it ON).
// Stored per organization as system setting 'auth.public_signup' = { enabled: boolean }.
// No setting = ON (today's behaviour). Sign-up through this app is refused when any
// organization has turned it off. Supabase Auth's own sign-up (used by the patient app)
// is a separate setting in the Supabase dashboard.
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { query, transaction } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

export const PUBLIC_SIGNUP_KEY = 'auth.public_signup';

/** True unless an organization has switched public sign-up off. */
export async function isPublicSignupEnabled(): Promise<boolean> {
  const r = await query<{ off: boolean }>(`SELECT EXISTS (SELECT 1 FROM hms.system_settings WHERE setting_key = $1 AND facility_id IS NULL
      AND (setting_value->>'enabled')::boolean IS FALSE) AS off`, [PUBLIC_SIGNUP_KEY]);
  return !r.rows[0]?.off;
}

async function readSetting(organizationId: string) {
  const r = await query<{ enabled: string | null; updated_at: Date | null }>(`SELECT setting_value->>'enabled' AS enabled, updated_at FROM hms.system_settings
    WHERE organization_id = $1 AND facility_id IS NULL AND setting_key = $2`, [organizationId, PUBLIC_SIGNUP_KEY]);
  const row = r.rows[0];
  return { enabled: row ? row.enabled !== 'false' : true, updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null };
}

/** GET /api/v1/settings/public-signup */
export async function getPublicSignupHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.READ);
    return successResponse(await readSetting(auth.organizationId));
  } catch (error) { return errorResponse(error); }
}

const bodySchema = z.object({ enabled: z.boolean() }).strict();

/** PUT /api/v1/settings/public-signup { enabled } */
export async function setPublicSignupHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE);
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ValidationError('Send { "enabled": true } or { "enabled": false }.');
    await transaction(async (client) => {
      const before = await readSetting(auth.organizationId);
      const updated = await client.query(`UPDATE hms.system_settings SET setting_value = jsonb_build_object('enabled', $3::boolean), updated_at = now()
        WHERE organization_id = $1 AND facility_id IS NULL AND setting_key = $2`, [auth.organizationId, PUBLIC_SIGNUP_KEY, parsed.data.enabled]);
      if (!updated.rowCount) await client.query(`INSERT INTO hms.system_settings (id, organization_id, facility_id, setting_key, setting_value, updated_at)
        VALUES (gen_random_uuid(), $1, NULL, $2, jsonb_build_object('enabled', $3::boolean), now())`, [auth.organizationId, PUBLIC_SIGNUP_KEY, parsed.data.enabled]);
      await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'settings.public_signup', entityType: 'system_settings', entityId: auth.organizationId,
        oldValues: { enabled: before.enabled }, newValues: { enabled: parsed.data.enabled } });
    });
    return successResponse(await readSetting(auth.organizationId));
  } catch (error) { return errorResponse(error); }
}
