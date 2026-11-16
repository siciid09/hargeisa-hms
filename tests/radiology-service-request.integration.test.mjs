import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const configured = Boolean(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);
const ids = {
  organizationA: '00000000-0000-4000-8000-000000005101',
  organizationB: '00000000-0000-4000-8000-000000005102',
  facilityA: '00000000-0000-4000-8000-000000005201',
  facilityB: '00000000-0000-4000-8000-000000005202',
  patientA: '00000000-0000-4000-8000-000000005301',
  patientA2: '00000000-0000-4000-8000-000000005302',
  patientB: '00000000-0000-4000-8000-000000005303',
  encounterA: '00000000-0000-4000-8000-000000005401',
  encounterA2: '00000000-0000-4000-8000-000000005402',
  encounterB: '00000000-0000-4000-8000-000000005403',
};

test('Imaging service requests persist patient/encounter links and stay organization-scoped', {
  skip: !configured && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const oldDatabaseUrl = process.env.DATABASE_URL;
  const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, adminIdentity }) => {
    assert.equal(target.host, '127.0.0.1');
    assert.equal(target.port, adminIdentity.port);
    assert.match(adminIdentity.serverVersion, /^17\./);

    await client.query('CREATE SCHEMA hms');
    await client.query('CREATE TABLE hms.organizations (id uuid PRIMARY KEY, name text NOT NULL)');
    await client.query(`CREATE TABLE hms.facilities (
      id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES hms.organizations(id), name text NOT NULL
    )`);
    await client.query(`CREATE TABLE hms.patients (
      id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES hms.organizations(id)
    )`);
    await client.query(`CREATE TABLE hms.encounters (
      id uuid PRIMARY KEY, patient_id uuid NOT NULL REFERENCES hms.patients(id),
      facility_id uuid NOT NULL REFERENCES hms.facilities(id)
    )`);
    await client.query(`CREATE TABLE hms.number_sequences (
      organization_id uuid NOT NULL, facility_id uuid NOT NULL, sequence_key text NOT NULL,
      prefix text, next_value integer NOT NULL, padding integer NOT NULL, reset_period text NOT NULL,
      PRIMARY KEY (organization_id, facility_id, sequence_key)
    )`);
    await client.query(`CREATE TABLE hms.service_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      facility_id uuid NOT NULL REFERENCES hms.facilities(id),
      patient_id uuid NOT NULL REFERENCES hms.patients(id),
      encounter_id uuid REFERENCES hms.encounters(id),
      request_number text NOT NULL,
      request_type text NOT NULL,
      category text,
      service_code text,
      service_name text NOT NULL,
      status text NOT NULL,
      intent text NOT NULL,
      priority text,
      requested_by_staff_id uuid,
      requested_department_id uuid,
      performer_department_id uuid,
      performer_staff_id uuid,
      requested_at timestamptz NOT NULL,
      scheduled_at timestamptz,
      reason text,
      clinical_information text,
      instructions text,
      completed_at timestamptz,
      cancelled_at timestamptz,
      cancellation_reason text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await client.query('INSERT INTO hms.organizations(id,name) VALUES ($1,$2),($3,$4)', [ids.organizationA,'Synthetic Radiology A',ids.organizationB,'Synthetic Radiology B']);
    await client.query('INSERT INTO hms.facilities(id,organization_id,name) VALUES ($1,$2,$3),($4,$5,$6)', [ids.facilityA,ids.organizationA,'Facility A',ids.facilityB,ids.organizationB,'Facility B']);
    await client.query('INSERT INTO hms.patients(id,organization_id) VALUES ($1,$2),($3,$4),($5,$6)', [ids.patientA,ids.organizationA,ids.patientA2,ids.organizationA,ids.patientB,ids.organizationB]);
    await client.query('INSERT INTO hms.encounters(id,patient_id,facility_id) VALUES ($1,$2,$3),($4,$5,$6),($7,$8,$9)', [ids.encounterA,ids.patientA,ids.facilityA,ids.encounterA2,ids.patientA2,ids.facilityA,ids.encounterB,ids.patientB,ids.facilityB]);

    process.env.DATABASE_URL = targetUrl;
    let pool;
    try {
      const database = await import('../src/lib/database.ts');
      pool = database.pool;
      const service = await import('../src/modules/service-requests/service-request.service.ts');
      const eligibility = await import('../src/modules/imaging-workflow/workflow-rules.ts');
      const imagingInput = {
        facilityId: ids.facilityA, patientId: ids.patientA, encounterId: ids.encounterA,
        requestType: 'imaging', category: 'imaging', serviceName: 'CT head', status: 'active',
        intent: 'order', priority: 'urgent', reason: 'Synthetic integration request.',
      };

      const requestA = await service.createServiceRequestService(ids.organizationA, imagingInput);
      assert.equal(requestA.requestType, 'imaging');
      assert.equal(requestA.patientId, ids.patientA);
      assert.equal(requestA.encounterId, ids.encounterA);
      assert.equal(requestA.facilityId, ids.facilityA);
      const stored = await client.query(`
        SELECT sr.patient_id,sr.encounter_id,sr.facility_id,f.organization_id,sr.request_type,sr.status
        FROM hms.service_requests sr JOIN hms.facilities f ON f.id=sr.facility_id WHERE sr.id=$1
      `, [requestA.id]);
      assert.deepEqual(stored.rows[0], {
        patient_id: ids.patientA, encounter_id: ids.encounterA, facility_id: ids.facilityA,
        organization_id: ids.organizationA, request_type: 'imaging', status: 'active',
      });

      await assert.rejects(
        service.createServiceRequestService(ids.organizationA, {
          ...imagingInput, facilityId: ids.facilityB, patientId: ids.patientB, encounterId: ids.encounterB,
        }),
        { statusCode: 404 },
        'a request cannot be created through organization A using organization B records',
      );
      await assert.rejects(
        service.createServiceRequestService(ids.organizationA, { ...imagingInput, encounterId: ids.encounterA2 }),
        { statusCode: 400 },
        'an encounter belonging to another patient is rejected',
      );
      await assert.rejects(
        service.createServiceRequestService(ids.organizationA, { ...imagingInput, patientId: 'not-a-uuid' }),
        { statusCode: 400 },
        'malformed patient identifiers are rejected before insertion',
      );

      const requestB = await service.createServiceRequestService(ids.organizationB, {
        ...imagingInput, facilityId: ids.facilityB, patientId: ids.patientB, encounterId: ids.encounterB,
      });
      const cancelled = await service.createServiceRequestService(ids.organizationA, {
        ...imagingInput, status: 'cancelled', cancelledAt: new Date().toISOString(),
      });
      const completed = await service.createServiceRequestService(ids.organizationA, {
        ...imagingInput, status: 'completed', completedAt: new Date().toISOString(),
      });

      const searchA = await service.searchServiceRequestsService(ids.organizationA, { requestType: 'imaging', limit: 100 });
      const searchB = await service.searchServiceRequestsService(ids.organizationB, { requestType: 'imaging', limit: 100 });
      assert.deepEqual(new Set(searchA.data.map((item) => item.id)), new Set([requestA.id,cancelled.id,completed.id]));
      assert.deepEqual(searchB.data.map((item) => item.id), [requestB.id]);
      const eligible = eligibility.eligibleImagingServiceRequests(searchA.data, new Set());
      assert.deepEqual(eligible.map((item) => item.id), [requestA.id]);
      assert.deepEqual(eligibility.eligibleImagingServiceRequests(searchA.data, new Set([requestA.id])), []);

      return { requestsCreated: 4, organizationAResults: searchA.data.length, organizationBResults: searchB.data.length };
    } finally {
      if (pool) await pool.end();
      if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDatabaseUrl;
    }
  }});
  assert.equal(replay.cleaned, true, 'the disposable database is removed after the integration run');
  assert.equal(replay.result.requestsCreated, 4);
  assert.equal(replay.result.organizationAResults, 3);
  assert.equal(replay.result.organizationBResults, 1);
});
