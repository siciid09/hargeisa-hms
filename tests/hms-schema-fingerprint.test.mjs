import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canonicalHmsSchemaJson,
  fingerprintHmsSchema,
  HMS_SCHEMA_FINGERPRINT_FORMAT,
} from '../scripts/hms-schema-fingerprint.mjs';

function fixture() {
  return {
    schema: 'hms',
    inventory: {
      schema: [{ name: 'hms', owner: 'owner_a', acl: ['secret-like-acl'] }],
      relations: [
        { name: 'patients', object_type: 'ordinary_table', persistence: 'p', rls_enabled: false, rls_forced: false, oid: 101, owner: 'owner_a', estimated_rows: '42' },
      ],
      columns: [
        { table: 'patients', ordinal_position: 1, name: 'id', data_type: 'uuid', udt_schema: 'pg_catalog', udt_name: 'uuid', domain_schema: null, domain_name: null, is_nullable: 'NO', column_default: 'gen_random_uuid()', is_identity: 'NO', identity_generation: null, is_generated: 'NEVER', generation_expression: null, character_maximum_length: null, numeric_precision: null, numeric_scale: null, datetime_precision: null, comment: null, oid: 22, owner: 'owner_a' },
      ],
      constraints: [{ table: 'patients', name: 'patients_pkey', constraint_type: 'primary_key', definition: 'PRIMARY KEY (id)', deferrable: false, initially_deferred: false, validated: true, parent_constraint_oid: '1', oid: 44 }],
      indexes: [{ table: 'patients', name: 'patients_pkey', unique: true, primary: true, valid: true, ready: true, definition: 'CREATE UNIQUE INDEX patients_pkey ON hms.patients USING btree (id)', access_method: 'btree', oid: 55 }],
      sequences: [{ name: 'patients_id_seq', data_type: 'bigint', start_value: '1', min_value: '1', max_value: '9223372036854775807', increment_by: '1', cycle: false, cache_size: '1', owned_by_table: 'patients', owned_by_column: 'id', current_value: '999', owner: 'owner_a', acl: ['x'] }],
      routines: [{ name: 'touch_row', routine_kind: 'f', arguments: '', return_type: 'trigger', language: 'plpgsql', volatility: 'v', strict: false, security_definer: false, leakproof: false, parallel: 'u', configuration: null, definition: 'CREATE FUNCTION hms.touch_row() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RETURN NEW; END; $fn$', owner: 'owner_a', oid: 77 }],
      triggers: [{ table: 'patients', name: 'touch_row', definition: 'CREATE TRIGGER touch_row BEFORE UPDATE ON hms.patients FOR EACH ROW EXECUTE FUNCTION hms.touch_row()', enabled_state: 'O', function_schema: 'hms', function_name: 'touch_row', is_constraint_trigger: false, deferrable: false, initially_deferred: false, oid: 88 }],
      views: [{ name: 'patient_summary', definition: 'SELECT id FROM hms.patients', owner: 'owner_a', oid: 99 }],
      materializedViews: [],
      policies: [],
      rows: [{ patient_id: 'synthetic-operational-row' }],
    },
  };
}

test('HMS schema fingerprint v1 is repeatable and UTF-8 SHA-256', () => {
  const snapshot = fixture();
  const first = fingerprintHmsSchema(snapshot);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(fingerprintHmsSchema(snapshot), first);
  assert.equal(JSON.parse(canonicalHmsSchemaJson(snapshot)).format, HMS_SCHEMA_FINGERPRINT_FORMAT);
});

test('inventory order, OIDs, owners, estimates, ACLs, sequence values, and operational rows do not affect the digest', () => {
  const original = fixture();
  const altered = structuredClone(original);
  altered.inventory.relations.reverse();
  altered.inventory.columns.reverse();
  altered.inventory.constraints.reverse();
  altered.inventory.indexes.reverse();
  altered.inventory.sequences.reverse();
  altered.inventory.routines.reverse();
  altered.inventory.triggers.reverse();
  altered.inventory.views.reverse();
  altered.inventory.relations[0].oid = 999999;
  altered.inventory.relations[0].owner = 'different_owner';
  altered.inventory.relations[0].estimated_rows = '999999';
  altered.inventory.columns[0].oid = 700;
  altered.inventory.columns[0].owner = 'different_owner';
  altered.inventory.constraints[0].parent_constraint_oid = '800';
  altered.inventory.sequences[0].current_value = '123456789';
  altered.inventory.sequences[0].owner = 'different_owner';
  altered.inventory.rows.push({ patient_id: 'another-synthetic-row' });
  altered.inventory.managedSupabaseSchema = [{ secret: 'ignored' }];
  assert.equal(fingerprintHmsSchema(altered), fingerprintHmsSchema(original));
});

test('record ordering does not affect any structural category digest', () => {
  const original = fixture();
  const duplicateRows = {
    relations: { name: 'z_relation' },
    columns: { table: 'z_table', ordinal_position: 1, name: 'id' },
    constraints: { table: 'z_table', name: 'z_constraint' },
    indexes: { table: 'z_table', name: 'z_index' },
    sequences: { name: 'z_sequence' },
    routines: { name: 'z_routine', arguments: '' },
    triggers: { table: 'z_table', name: 'z_trigger' },
    views: { name: 'z_view' },
    materializedViews: { name: 'z_materialized_view' },
    policies: { table: 'z_table', name: 'z_policy' },
  };
  for (const [category, row] of Object.entries(duplicateRows)) original.inventory[category].push(row);
  const shuffled = structuredClone(original);
  for (const category of Object.keys(duplicateRows)) shuffled.inventory[category].reverse();
  assert.equal(fingerprintHmsSchema(shuffled), fingerprintHmsSchema(original));
});

test('structural changes to columns, RLS, policies, indexes, and routines change the digest', () => {
  const original = fixture();
  const baseline = fingerprintHmsSchema(original);
  const changes = [
    (value) => { value.inventory.columns[0].is_nullable = 'YES'; },
    (value) => { value.inventory.relations[0].rls_enabled = true; },
    (value) => { value.inventory.indexes[0].definition += ' WHERE id IS NOT NULL'; },
    (value) => { value.inventory.routines[0].definition = value.inventory.routines[0].definition.replace('RETURN NEW', 'RETURN NULL'); },
    (value) => { value.inventory.policies.push({ table: 'patients', name: 'patient_scope', permissive: true, roles: ['authenticated'], command: 'r', using_expression: 'true', check_expression: null }); },
  ];
  for (const mutate of changes) {
    const changed = structuredClone(original);
    mutate(changed);
    assert.notEqual(fingerprintHmsSchema(changed), baseline);
  }
});

test('canonical JSON represents absent structural fields explicitly as null', () => {
  const canonical = JSON.parse(canonicalHmsSchemaJson(fixture()));
  assert.equal(canonical.columns[0].generation_expression, null);
  assert.equal(canonical.routines[0].configuration, null);
  assert.equal(canonical.views[0].definition, 'SELECT id FROM hms.patients');
});

test('hms.schema_migrations and its generated catalog objects are excluded, but other relations are fingerprinted', () => {
  const applicationSchema = fixture();
  const withoutLedger = fingerprintHmsSchema(applicationSchema);
  const withLedger = structuredClone(applicationSchema);
  withLedger.inventory.relations.push(
    { name: 'schema_migrations', object_type: 'ordinary_table', persistence: 'p', rls_enabled: false, rls_forced: false },
    { name: 'schema_migrations_id_seq', object_type: 'sequence', persistence: 'p', rls_enabled: false, rls_forced: false },
  );
  withLedger.inventory.columns.push({ table: 'schema_migrations', ordinal_position: 1, name: 'id', data_type: 'bigint' });
  withLedger.inventory.constraints.push({ table: 'schema_migrations', name: 'schema_migrations_pkey', constraint_type: 'primary_key', definition: 'PRIMARY KEY (id)' });
  withLedger.inventory.indexes.push({ table: 'schema_migrations', name: 'schema_migrations_pkey', definition: 'CREATE UNIQUE INDEX schema_migrations_pkey ON hms.schema_migrations USING btree (id)' });
  withLedger.inventory.sequences.push({ name: 'schema_migrations_id_seq', owned_by_table: 'schema_migrations', owned_by_column: 'id' });
  withLedger.inventory.triggers.push({ table: 'schema_migrations', name: 'ledger_trigger', definition: 'CREATE TRIGGER ledger_trigger' });
  withLedger.inventory.policies.push({ table: 'schema_migrations', name: 'ledger_policy', command: 'r' });

  assert.equal(fingerprintHmsSchema(withLedger), withoutLedger);

  const unrelatedRelation = structuredClone(applicationSchema);
  unrelatedRelation.inventory.relations.push({
    name: 'schema_migrations_archive', object_type: 'ordinary_table', persistence: 'p', rls_enabled: false, rls_forced: false,
  });
  assert.notEqual(fingerprintHmsSchema(unrelatedRelation), withoutLedger);
});

test('PostgreSQL deparser parentheses and text-array casts canonicalize without changing structure', () => {
  const captured = fixture();
  captured.inventory.constraints[0] = {
    table: 'patients', name: 'patients_check', constraint_type: 'check',
    definition: 'CHECK (age IS NULL OR age >= 0::numeric)', deferrable: false, initially_deferred: false, validated: true,
  };
  captured.inventory.views[0].definition = "SELECT count(*) FILTER (WHERE severity::text = ANY (ARRAY['high'::character varying, 'critical'::character varying]::text[])) AS count FROM hms.events WHERE status::text <> ALL (ARRAY['rejected'::character varying, 'withdrawn'::character varying]::text[]) GROUP BY severity HAVING count(*) >= 3;";
  const replay = structuredClone(captured);
  replay.inventory.constraints[0].definition = 'CHECK (((age IS NULL) OR (age >= (0)::numeric)))';
  replay.inventory.views[0].definition = "SELECT count(*) FILTER (WHERE ((severity)::text = ANY (ARRAY[('high'::character varying)::text, ('critical'::character varying)::text]))) AS count FROM hms.events WHERE ((status)::text <> ALL (ARRAY[('rejected'::character varying)::text, ('withdrawn'::character varying)::text])) GROUP BY severity HAVING (count(*) >= 3);";
  assert.equal(fingerprintHmsSchema(replay), fingerprintHmsSchema(captured));
});

test('arithmetic parentheses that change expression meaning remain fingerprinted', () => {
  const grouped = fixture();
  grouped.inventory.constraints[0] = {
    table: 'patients', name: 'patients_check', constraint_type: 'check',
    definition: 'CHECK (total = quantity * (unit_price + fee))', deferrable: false, initially_deferred: false, validated: true,
  };
  const ungrouped = structuredClone(grouped);
  ungrouped.inventory.constraints[0].definition = 'CHECK (total = quantity * unit_price + fee)';
  assert.notEqual(fingerprintHmsSchema(grouped), fingerprintHmsSchema(ungrouped));
});
