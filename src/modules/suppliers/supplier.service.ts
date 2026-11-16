import type { PoolClient, QueryResultRow } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { normalizeSupplierId, parseSupplierFilters, parseSupplierInput } from './supplier-rules.mjs';
import type { SupplierInput, SupplierStatus } from './supplier-rules.mjs';

type DbRow = QueryResultRow & Record<string, unknown>;
type SupplierRow = DbRow & {
  id: string;
  organization_id: string;
  code: string | null;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  tax_number: string | null;
  status: SupplierStatus;
  metadata: Record<string, unknown> | null;
};
type Actor = { appUserId: string };
type SupplierPatch = Partial<SupplierInput>;

const supplierSelect = `
  SELECT s.*,
    coalesce(nullif(btrim(created_staff.display_name),''), nullif(btrim(concat_ws(' ',created_staff.first_name,created_staff.last_name)),'')) AS created_by_name,
    coalesce(nullif(btrim(updated_staff.display_name),''), nullif(btrim(concat_ws(' ',updated_staff.first_name,updated_staff.last_name)),'')) AS updated_by_name
  FROM hms.suppliers s
  LEFT JOIN hms.app_users created_user ON created_user.id=s.created_by
  LEFT JOIN hms.staff created_staff ON created_staff.user_id=created_user.id AND created_staff.organization_id=s.organization_id
  LEFT JOIN hms.app_users updated_user ON updated_user.id=s.updated_by
  LEFT JOIN hms.staff updated_staff ON updated_staff.user_id=updated_user.id AND updated_staff.organization_id=s.organization_id
`;

function validated<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError(error instanceof Error ? error.message : 'Supplier input is invalid.');
  }
}

function asSupplier(row: DbRow | undefined): SupplierRow {
  return row as unknown as SupplierRow;
}

function toSupplier(row: SupplierRow | undefined) {
  if (!row) return null;
  const { metadata: rawMetadata, ...fields } = row;
  const metadata = rawMetadata && typeof rawMetadata === 'object' && !Array.isArray(rawMetadata)
    ? rawMetadata
    : {};
  return {
    ...fields,
    notes: typeof metadata.notes === 'string' ? metadata.notes : null,
  };
}

function supplierSnapshot(row: SupplierRow) {
  return { code: row.code, name: row.name, status: row.status };
}

async function resolveActor(client: PoolClient, auth: AuthContext): Promise<Actor> {
  const result = await client.query<{ id: string }>(
    `SELECT u.id
     FROM hms.app_users u
     JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2
     WHERE u.auth_user_id=$1 AND u.status='active'
     LIMIT 1`,
    [auth.userId, auth.organizationId],
  );
  if (!result.rows[0]) throw new NotFoundError('Authenticated staff account is unavailable in this organization.');
  return { appUserId: result.rows[0].id };
}

async function withSupplierTransaction<T>(
  auth: AuthContext,
  work: (client: PoolClient, actor: Actor) => Promise<T>,
): Promise<T> {
  return transaction(async (client) => work(client, await resolveActor(client, auth)));
}

async function auditSupplier(
  client: PoolClient,
  auth: AuthContext,
  action: string,
  supplierId: string,
  oldValues?: unknown,
  newValues?: unknown,
) {
  await writeAuditEvent(client, {
    organizationId: auth.organizationId,
    authUserId: auth.userId,
    action,
    entityType: 'supplier',
    entityId: supplierId,
    oldValues,
    newValues,
  });
}

function translateUniqueViolation(error: unknown): never {
  if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
    const constraint = 'constraint' in error ? String(error.constraint) : '';
    if (constraint.includes('normalized_name')) throw new ConflictError('A supplier with this name already exists in this organization.');
    if (constraint.includes('normalized_code')) throw new ConflictError('A supplier with this code already exists in this organization.');
    throw new ConflictError('This supplier conflicts with an existing organization record.');
  }
  throw error;
}

export async function listSuppliers(auth: AuthContext, searchParams: URLSearchParams) {
  const filters = validated(() => parseSupplierFilters(searchParams));
  const values: unknown[] = [auth.organizationId];
  const predicates = ['s.organization_id=$1'];
  if (filters.status) {
    values.push(filters.status);
    predicates.push(`s.status=$${values.length}`);
  }
  if (filters.search) {
    values.push(filters.search.toLocaleLowerCase());
    predicates.push(`position($${values.length}::text in lower(concat_ws(' ',s.code,s.name,s.contact_person,s.phone,s.email,s.tax_number)))>0`);
  }
  const where = predicates.join(' AND ');
  const count = await query<{ total: number }>(`SELECT count(*)::int AS total FROM hms.suppliers s WHERE ${where}`, values);
  const pageValues = [...values, filters.limit, filters.offset];
  const result = await query<DbRow>(
    `${supplierSelect} WHERE ${where} ORDER BY lower(s.name),s.id LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
    pageValues,
  );
  return {
    items: result.rows.map((row) => toSupplier(asSupplier(row))),
    total: count.rows[0]?.total ?? 0,
    limit: filters.limit,
    offset: filters.offset,
  };
}

export async function getSupplierSummary(auth: AuthContext) {
  const result = await query<DbRow>(`
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE status='active')::int AS active,
      count(*) FILTER (WHERE status='inactive')::int AS inactive,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM hms.expenses e WHERE e.organization_id=s.organization_id AND e.supplier_id=s.id))::int AS with_expenses,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM hms.inventory_batches b JOIN hms.inventory_items i ON i.id=b.item_id
        WHERE i.organization_id=s.organization_id AND b.supplier_id=s.id
      ))::int AS referenced_by_inventory,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM hms.purchase_orders po WHERE po.organization_id=s.organization_id AND po.supplier_id=s.id
      ))::int AS referenced_by_purchase_orders,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM hms.goods_receipts gr JOIN hms.inventory_locations il ON il.id=gr.inventory_location_id
        JOIN hms.facilities f ON f.id=il.facility_id
        WHERE f.organization_id=s.organization_id AND gr.supplier_id=s.id
      ))::int AS referenced_by_goods_receipts
    FROM hms.suppliers s
    WHERE s.organization_id=$1
  `, [auth.organizationId]);
  return result.rows[0];
}

export async function getSupplier(auth: AuthContext, rawId: string) {
  const supplierId = validated(() => normalizeSupplierId(rawId));
  const result = await query<DbRow>(`${supplierSelect} WHERE s.organization_id=$1 AND s.id=$2`, [auth.organizationId, supplierId]);
  if (!result.rows[0]) throw new NotFoundError('Supplier was not found in this organization.');
  const [references, history] = await Promise.all([
    query<DbRow>(`
      SELECT
        (SELECT count(*)::int FROM hms.expenses e WHERE e.organization_id=$1 AND e.supplier_id=$2) AS expenses,
        (SELECT count(*)::int FROM hms.inventory_batches b JOIN hms.inventory_items i ON i.id=b.item_id WHERE i.organization_id=$1 AND b.supplier_id=$2) AS inventory_batches,
        (SELECT count(*)::int FROM hms.purchase_orders po WHERE po.organization_id=$1 AND po.supplier_id=$2) AS purchase_orders,
        (SELECT count(*)::int FROM hms.goods_receipts gr JOIN hms.inventory_locations il ON il.id=gr.inventory_location_id JOIN hms.facilities f ON f.id=il.facility_id WHERE f.organization_id=$1 AND gr.supplier_id=$2) AS goods_receipts
    `, [auth.organizationId, supplierId]),
    query<DbRow>(`
      SELECT a.action,a.old_values,a.new_values,a.reason,a.occurred_at,
        coalesce(nullif(btrim(st.display_name),''),nullif(btrim(concat_ws(' ',st.first_name,st.last_name)),'')) AS actor_name
      FROM hms.audit_logs a
      LEFT JOIN hms.staff st ON st.user_id=a.user_id AND st.organization_id=a.organization_id
      WHERE a.organization_id=$1 AND a.entity_type='supplier' AND a.entity_id=$2
      ORDER BY a.occurred_at DESC,a.id DESC LIMIT 25
    `, [auth.organizationId, supplierId]),
  ]);
  return {
    supplier: toSupplier(asSupplier(result.rows[0])),
    references: references.rows[0],
    history: history.rows,
  };
}

export async function createSupplier(auth: AuthContext, input: unknown) {
  const values = validated(() => parseSupplierInput(input)) as SupplierInput;
  try {
    return await withSupplierTransaction(auth, async (client, actor) => {
      const metadata = values.notes ? JSON.stringify({ notes: values.notes }) : '{}';
      const inserted = await client.query<DbRow>(`
        INSERT INTO hms.suppliers (
          organization_id,code,name,contact_person,phone,email,address,tax_number,status,metadata,created_by,updated_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9::jsonb,$10,$10)
        RETURNING *
      `, [auth.organizationId, values.code, values.name, values.contactPerson, values.phone, values.email,
        values.address, values.taxNumber, metadata, actor.appUserId]);
      const created = asSupplier(inserted.rows[0]);
      await auditSupplier(client, auth, 'supplier.created', created.id, undefined, supplierSnapshot(created));
      const detail = await client.query<DbRow>(`${supplierSelect} WHERE s.organization_id=$1 AND s.id=$2`, [auth.organizationId, created.id]);
      return toSupplier(asSupplier(detail.rows[0]));
    });
  } catch (error) {
    translateUniqueViolation(error);
  }
}

export async function updateSupplier(auth: AuthContext, rawId: string, input: unknown) {
  const supplierId = validated(() => normalizeSupplierId(rawId));
  const patch = validated(() => parseSupplierInput(input, { partial: true })) as SupplierPatch;
  try {
    return await withSupplierTransaction(auth, async (client, actor) => {
      const selected = await client.query<DbRow>(`${supplierSelect} WHERE s.organization_id=$1 AND s.id=$2 FOR UPDATE OF s`, [auth.organizationId, supplierId]);
      if (!selected.rows[0]) throw new NotFoundError('Supplier was not found in this organization.');
      const existing = asSupplier(selected.rows[0]);
      const assignments: string[] = [];
      const params: unknown[] = [auth.organizationId, supplierId];
      const fields: Record<keyof Omit<SupplierInput, 'notes'>, string> = {
        code: 'code', name: 'name', contactPerson: 'contact_person', phone: 'phone', email: 'email', address: 'address', taxNumber: 'tax_number',
      };
      for (const [key, column] of Object.entries(fields)) {
        if (!Object.hasOwn(patch, key)) continue;
        params.push(patch[key as keyof SupplierInput]);
        assignments.push(`${column}=$${params.length}`);
      }
      if (Object.hasOwn(patch, 'notes')) {
        const metadata = existing.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)
          ? { ...existing.metadata }
          : {};
        if (patch.notes) metadata.notes = patch.notes;
        else delete metadata.notes;
        params.push(JSON.stringify(metadata));
        assignments.push(`metadata=$${params.length}::jsonb`);
      }
      if (assignments.length === 0) throw new ValidationError('At least one Supplier field must be provided.');
      params.push(actor.appUserId);
      assignments.push(`updated_by=$${params.length}`);
      const updated = await client.query<DbRow>(`
        UPDATE hms.suppliers SET ${assignments.join(', ')}
        WHERE organization_id=$1 AND id=$2 RETURNING *
      `, params);
      const changed = asSupplier(updated.rows[0]);
      await auditSupplier(client, auth, 'supplier.updated', supplierId, supplierSnapshot(existing), {
        ...supplierSnapshot(changed),
        changedFields: Object.keys(patch).sort(),
      });
      const detail = await client.query<DbRow>(`${supplierSelect} WHERE s.organization_id=$1 AND s.id=$2`, [auth.organizationId, supplierId]);
      return toSupplier(asSupplier(detail.rows[0]));
    });
  } catch (error) {
    translateUniqueViolation(error);
  }
}

export async function setSupplierStatus(auth: AuthContext, rawId: string, status: SupplierStatus) {
  const supplierId = validated(() => normalizeSupplierId(rawId));
  return withSupplierTransaction(auth, async (client, actor) => {
    const selected = await client.query<DbRow>(`${supplierSelect} WHERE s.organization_id=$1 AND s.id=$2 FOR UPDATE OF s`, [auth.organizationId, supplierId]);
    if (!selected.rows[0]) throw new NotFoundError('Supplier was not found in this organization.');
    const existing = asSupplier(selected.rows[0]);
    if (existing.status === status) return toSupplier(existing);
    const updated = await client.query<DbRow>(`
      UPDATE hms.suppliers SET status=$3,updated_by=$4
      WHERE organization_id=$1 AND id=$2 RETURNING *
    `, [auth.organizationId, supplierId, status, actor.appUserId]);
    const changed = asSupplier(updated.rows[0]);
    await auditSupplier(client, auth, status === 'active' ? 'supplier.activated' : 'supplier.deactivated', supplierId,
      supplierSnapshot(existing), supplierSnapshot(changed));
    const detail = await client.query<DbRow>(`${supplierSelect} WHERE s.organization_id=$1 AND s.id=$2`, [auth.organizationId, supplierId]);
    return toSupplier(asSupplier(detail.rows[0]));
  });
}

