// Admin-editable region / district lists for patient addresses (backlog 2026-11-21 item 6,
// migration 20261122_address_regions).
//   GET   /api/v1/address-regions[?all=1]          patients.read | patients.create | organizations.read
//   POST  /api/v1/address-regions                  organizations.update  { name }
//   PATCH /api/v1/address-regions/{regionId}       organizations.update  { name?, active?, sortOrder? }
//   POST  /api/v1/address-regions/{regionId}       organizations.update  { name }  adds a district
//   PATCH /api/v1/address-districts/{districtId}   organizations.update  { name?, active?, sortOrder? }
// Addresses store the region / district text, so renaming or hiding an entry never changes
// existing patient records.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requireAnyPermission, requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

type Auth = { userId: string; organizationId: string };
export type District = { id: string; name: string; active: boolean; sortOrder: number };
export type Region = District & { districts: District[] };

const uuid = z.uuid();
const name = z.string().trim().min(1, 'Enter a name.').max(120);
const createSchema = z.object({ name }).strict();
const updateSchema = z.object({ name: name.optional(), active: z.boolean().optional(), sortOrder: z.number().int().min(0).max(10_000).optional() })
  .strict().refine((value) => Object.keys(value).length > 0, 'Nothing to change.');

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid request.', parsed.error.issues);
  return parsed.data;
}
function uniqueViolation(error: unknown) {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}

export async function listRegions(organizationId: string, includeInactive: boolean): Promise<Region[]> {
  const result = await query<{ id: string; name: string; active: boolean; sort_order: number; districts: District[] | null }>(`
    SELECT r.id, r.name, r.active, r.sort_order,
      (SELECT json_agg(json_build_object('id', d.id, 'name', d.name, 'active', d.active, 'sortOrder', d.sort_order) ORDER BY d.sort_order, d.name)
       FROM hms.address_districts d WHERE d.region_id = r.id AND ($2 OR d.active)) AS districts
    FROM hms.address_regions r
    WHERE r.organization_id = $1 AND ($2 OR r.active)
    ORDER BY r.sort_order, r.name
  `, [organizationId, includeInactive]);
  return result.rows.map((row) => ({ id: row.id, name: row.name, active: row.active, sortOrder: row.sort_order, districts: row.districts ?? [] }));
}

export async function createRegion(auth: Auth, body: unknown) {
  const data = parse(createSchema, body);
  return transaction(async (client) => {
    try {
      const next = await client.query<{ n: number }>('SELECT coalesce(max(sort_order), 0) + 1 AS n FROM hms.address_regions WHERE organization_id = $1', [auth.organizationId]);
      const row = (await client.query<{ id: string }>('INSERT INTO hms.address_regions (organization_id, name, sort_order) VALUES ($1, $2, $3) RETURNING id', [auth.organizationId, data.name, next.rows[0].n])).rows[0];
      await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'address_region.created', entityType: 'address_regions', entityId: row.id, newValues: { name: data.name } });
      return { id: row.id, name: data.name };
    } catch (error) { if (uniqueViolation(error)) throw new ConflictError(`A region called "${data.name}" already exists.`); throw error; }
  });
}

export async function addDistrict(auth: Auth, regionId: string, body: unknown) {
  if (!uuid.safeParse(regionId).success) throw new ValidationError('Region id must be a valid identifier.');
  const data = parse(createSchema, body);
  return transaction(async (client) => {
    const region = await client.query('SELECT 1 FROM hms.address_regions WHERE id = $1 AND organization_id = $2 FOR UPDATE', [regionId, auth.organizationId]);
    if (!region.rowCount) throw new NotFoundError('Region was not found.');
    try {
      const next = await client.query<{ n: number }>('SELECT coalesce(max(sort_order), 0) + 1 AS n FROM hms.address_districts WHERE region_id = $1', [regionId]);
      const row = (await client.query<{ id: string }>('INSERT INTO hms.address_districts (region_id, name, sort_order) VALUES ($1, $2, $3) RETURNING id', [regionId, data.name, next.rows[0].n])).rows[0];
      await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'address_district.created', entityType: 'address_districts', entityId: row.id, newValues: { regionId, name: data.name } });
      return { id: row.id, name: data.name };
    } catch (error) { if (uniqueViolation(error)) throw new ConflictError(`This region already has a district called "${data.name}".`); throw error; }
  });
}

export async function updateEntry(auth: Auth, kind: 'region' | 'district', id: string, body: unknown) {
  if (!uuid.safeParse(id).success) throw new ValidationError('Id must be a valid identifier.');
  const data = parse(updateSchema, body);
  const table = kind === 'region' ? 'hms.address_regions' : 'hms.address_districts';
  const scope = kind === 'region' ? 't.organization_id = $2' : 'EXISTS (SELECT 1 FROM hms.address_regions r WHERE r.id = t.region_id AND r.organization_id = $2)';
  return transaction(async (client) => {
    const current = (await client.query<{ name: string; active: boolean; sort_order: number }>(`SELECT t.name, t.active, t.sort_order FROM ${table} t WHERE t.id = $1 AND ${scope} FOR UPDATE`, [id, auth.organizationId])).rows[0];
    if (!current) throw new NotFoundError(`${kind === 'region' ? 'Region' : 'District'} was not found.`);
    const next = { name: data.name ?? current.name, active: data.active ?? current.active, sort_order: data.sortOrder ?? current.sort_order };
    try {
      await client.query(`UPDATE ${table} SET name = $2, active = $3, sort_order = $4, updated_at = now() WHERE id = $1`, [id, next.name, next.active, next.sort_order]);
    } catch (error) { if (uniqueViolation(error)) throw new ConflictError(`"${next.name}" already exists here.`); throw error; }
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: `address_${kind}.updated`, entityType: `address_${kind}s`, entityId: id,
      oldValues: { name: current.name, active: current.active, sortOrder: current.sort_order }, newValues: { name: next.name, active: next.active, sortOrder: next.sort_order } });
    return { id, name: next.name, active: next.active, sortOrder: next.sort_order };
  });
}

async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}

export async function listRegionsHandler(req: NextRequest) {
  try {
    const auth = await requireAnyPermission(req, [PERMISSIONS.PATIENTS.READ, PERMISSIONS.PATIENTS.CREATE, PERMISSIONS.ORGANIZATIONS.READ]);
    return successResponse(await listRegions(auth.organizationId, req.nextUrl.searchParams.get('all') === '1'));
  } catch (error) { return errorResponse(error); }
}
export async function createRegionHandler(req: NextRequest) {
  try { const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE); return successResponse(await createRegion(auth, await readBody(req)), 201); }
  catch (error) { return errorResponse(error); }
}
export async function addDistrictHandler(req: NextRequest, regionId: string) {
  try { const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE); return successResponse(await addDistrict(auth, regionId, await readBody(req)), 201); }
  catch (error) { return errorResponse(error); }
}
export async function updateEntryHandler(req: NextRequest, kind: 'region' | 'district', id: string) {
  try { const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE); return successResponse(await updateEntry(auth, kind, id, await readBody(req))); }
  catch (error) { return errorResponse(error); }
}
