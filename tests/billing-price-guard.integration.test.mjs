// Migration 20261128: only the price of an unbilled needs-price charge may be set (workflow
// price_charge). Runs against the development database inside a transaction that is ROLLED BACK,
// using an existing TEST- patient; nothing is kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';

const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]));

test('price_charge prices a needs-price charge and refuses anything else', { skip: !env.DATABASE_URL }, async () => {
  const client = new pg.Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('BEGIN');
    const ctx = (await client.query(`SELECT p.id AS patient_id, p.organization_id, c.id AS charge_id FROM hms.patients p
      JOIN hms.charge_catalog c ON c.organization_id = p.organization_id WHERE p.first_name LIKE 'TEST-%' LIMIT 1`)).rows[0];
    assert.ok(ctx, 'needs a TEST- patient and a catalog service');
    const charge = (await client.query(`INSERT INTO hms.encounter_charges (organization_id, patient_id, charge_id, description, quantity, unit_price, total_amount, currency, status, needs_price)
      VALUES ($1, $2, $3, 'TEST- needs price', 2, 0, 0, 'USD', 'unbilled', true) RETURNING id`, [ctx.organization_id, ctx.patient_id, ctx.charge_id])).rows[0];

    await client.query(`SELECT set_config('hms.billing_workflow', 'price_charge', true)`);
    await client.query('SAVEPOINT s1');
    await assert.rejects(client.query(`UPDATE hms.encounter_charges SET unit_price = 5, total_amount = 10, needs_price = false, quantity = 3 WHERE id = $1`, [charge.id]), /Only the price/);
    await client.query('ROLLBACK TO SAVEPOINT s1');
    const priced = await client.query(`UPDATE hms.encounter_charges SET unit_price = 5, total_amount = 10, needs_price = false WHERE id = $1 RETURNING total_amount::text`, [charge.id]);
    assert.equal(priced.rows[0].total_amount, '10.00');
    await client.query('SAVEPOINT s2');
    await assert.rejects(client.query(`UPDATE hms.encounter_charges SET unit_price = 7, total_amount = 14 WHERE id = $1`, [charge.id]), /Only the price/); // no longer needs a price
    await client.query('ROLLBACK TO SAVEPOINT s2');
    await client.query(`SELECT set_config('hms.billing_workflow', '', true)`);
    await assert.rejects(client.query(`UPDATE hms.encounter_charges SET unit_price = 9 WHERE id = $1`, [charge.id]), /immutable/);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
