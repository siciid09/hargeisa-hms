import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { query } from '@/lib/database';
import { errorResponse } from '@/lib/response';
import { buildImportTemplate } from '@/modules/data-import/import-template';

export const runtime = 'nodejs';
// GET /api/v1/data-import/template - the Excel template (role list from this organization).
export async function GET(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE);
    const roles = await query<{ code: string }>(`SELECT code FROM hms.roles WHERE (organization_id = $1 OR organization_id IS NULL) AND code NOT LIKE 'b-%' ORDER BY code`, [auth.organizationId]);
    const file = buildImportTemplate(roles.rows.map((r) => r.code));
    return new Response(new Uint8Array(file), { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="HMS-import-template.xlsx"', 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(error); }
}
