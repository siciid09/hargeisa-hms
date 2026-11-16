import { z } from 'zod';
import { transaction, query } from '@/lib/database';
import { NotFoundError, ConflictError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

const inputSchema = z.object({ testIds: z.array(z.uuid()).min(1).max(50) }).superRefine((value, ctx) => {
  if (new Set(value.testIds).size !== value.testIds.length) ctx.addIssue({ code: 'custom', path: ['testIds'], message: 'Test IDs must be unique.' });
});

export async function getLabOrderItems(organizationId: string, labOrderId: string) {
  const result = await query(`
    SELECT oi.* FROM hms.lab_order_items oi JOIN hms.lab_orders lo ON lo.id=oi.lab_order_id
    JOIN hms.patients p ON p.id=lo.patient_id WHERE lo.id=$1 AND p.organization_id=$2
    ORDER BY oi.created_at,oi.id
  `, [labOrderId, organizationId]);
  const exists = await query('SELECT 1 FROM hms.lab_orders lo JOIN hms.patients p ON p.id=lo.patient_id WHERE lo.id=$1 AND p.organization_id=$2', [labOrderId, organizationId]);
  if (!exists.rows.length) throw new NotFoundError('Laboratory order not found.');
  return result.rows;
}

export async function addLabOrderItems(organizationId: string, authUserId: string, labOrderId: string, input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid laboratory order test list.', parsed.error.flatten());
  return transaction(async (client) => {
    const found = await client.query<Record<string, unknown>>(`
      SELECT lo.* FROM hms.lab_orders lo JOIN hms.patients p ON p.id=lo.patient_id
      WHERE lo.id=$1 AND p.organization_id=$2 FOR UPDATE
    `, [labOrderId, organizationId]);
    const order = found.rows[0];
    if (!order) throw new NotFoundError('Laboratory order not found.');
    if (order.status !== 'draft') throw new ConflictError('Tests can only be added to a draft laboratory order.');
    const tests = await client.query<Record<string, unknown>>(`
      SELECT id,code,name,specimen_type,reference_range_text,unit FROM hms.lab_test_catalog
      WHERE organization_id=$1 AND active=true AND id=ANY($2::uuid[])
    `, [organizationId, parsed.data.testIds]);
    if (tests.rows.length !== parsed.data.testIds.length) throw new NotFoundError('One or more tests were not found in this organization.');
    const added = [];
    for (const test of tests.rows) {
      const row = await client.query(`
        INSERT INTO hms.lab_order_items(lab_order_id,test_id,test_code_snapshot,test_name_snapshot,specimen_type_snapshot,reference_range_snapshot,unit_snapshot,status)
        VALUES($1,$2,$3,$4,$5,$6,$7,'draft') ON CONFLICT DO NOTHING RETURNING *
      `, [labOrderId,test.id,test.code,test.name,test.specimen_type,test.reference_range_text,test.unit]);
      if (row.rows[0]) added.push(row.rows[0]);
    }
    await writeAuditEvent(client, { organizationId, authUserId, patientId: String(order.patient_id),
      encounterId: order.encounter_id ? String(order.encounter_id) : undefined,
      action: 'lab_order.tests_added', entityType: 'lab_order', entityId: labOrderId,
      newValues: { testIds: added.map((item) => item.test_id) } });
    return added;
  });
}
