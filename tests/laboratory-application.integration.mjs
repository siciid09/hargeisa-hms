import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

const projectRef = 'kncrcyvzyqyzgcsdaoeh';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ts = require('typescript');

registerHooks({
  resolve(specifier, context, nextResolve) {
    let target = null;
    if (specifier.startsWith('@/')) target = path.resolve(repoRoot, 'src', specifier.slice(2));
    else if (specifier.startsWith('.') && context.parentURL?.includes('/src/')) {
      target = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    }
    if (target) {
      if (fs.existsSync(target)) return { url: pathToFileURL(target).href, shortCircuit: true };
      for (const extension of ['.ts', '.tsx', '.js', '.mjs']) {
        if (fs.existsSync(target + extension)) return { url: pathToFileURL(target + extension).href, shortCircuit: true };
      }
      const indexFile = path.join(target, 'index.ts');
      if (fs.existsSync(indexFile)) return { url: pathToFileURL(indexFile).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(pathToFileURL(path.join(repoRoot, 'src')).href) && /\.tsx?$/.test(new URL(url).pathname)) {
      return {
        format: 'module',
        source: ts.transpileModule(fs.readFileSync(fileURLToPath(url), 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

test('Laboratory repositories, workflows, RBAC service, and cross-organization reads use PostgreSQL', async (t) => {
  const configuredConnectionString = process.env.TEST_DATABASE_URL;
  assert.ok(configuredConnectionString, 'Set TEST_DATABASE_URL to the disposable project connection string.');
  const url = new URL(configuredConnectionString);
  assert.equal(url.hostname, 'aws-1-eu-west-1.pooler.supabase.com');
  assert.equal(decodeURIComponent(url.username), `postgres.${projectRef}`);
  assert.equal(url.pathname, '/postgres');
  const caPath = process.env.TEST_DATABASE_SSL_CA || process.env.PRODUCTION_DB_CA_FILE;
  assert.ok(caPath, 'Provide the trusted Supabase PostgreSQL CA in TEST_DATABASE_SSL_CA.');
  const ca = fs.readFileSync(caPath, 'utf8');
  assert.ok(ca.includes('-----BEGIN CERTIFICATE-----'), 'The configured PostgreSQL CA file is not a PEM certificate.');
  const directUrl = new URL(url.href);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl']) directUrl.searchParams.delete(key);
  const connectionString = directUrl.href;
  const ssl = { ca, rejectUnauthorized: true, servername: url.hostname };

  const client = new Client({ connectionString, ssl, connectionTimeoutMillis: 15000 });
  const assertRoute = () => {
    assert.equal(url.hostname, 'aws-1-eu-west-1.pooler.supabase.com');
    assert.equal(decodeURIComponent(url.username), `postgres.${projectRef}`);
    assert.equal(url.pathname, '/postgres');
  };
  const query = async (sql, params) => {
    assertRoute();
    const identity = await client.query('SELECT current_database() AS database, current_user AS role');
    assert.equal(identity.rows[0].database, 'postgres');
    assert.equal(identity.rows[0].role, 'postgres');
    return client.query(sql, params);
  };

  const orgA = 'a0000000-0000-4000-8000-000000000001';
  const orgB = 'a0000000-0000-4000-8000-000000000002';
  const patientA = 'a2000000-0000-4000-8000-000000000001';
  const patientB = 'a2000000-0000-4000-8000-000000000002';
  const encounterA = 'a3000000-0000-4000-8000-000000000001';
  const encounterB = 'a3000000-0000-4000-8000-000000000002';
  let userA;
  let userB;
  let verifierB;
  let unauthorizedB;
  let seniorDoctorA;
  const verifierStaffB = 'a6100000-0000-4000-8000-000000000005';
  const appDatabaseUrl = new URL(connectionString);
  appDatabaseUrl.searchParams.set('sslmode', 'verify-full');
  appDatabaseUrl.searchParams.set('sslrootcert', path.resolve(caPath));
  process.env.DATABASE_URL = appDatabaseUrl.href;
  process.env.SUPABASE_URL = `https://${projectRef}.supabase.co`;
  const catalog = await import(pathToFileURL(path.join(repoRoot, 'src/modules/lab-test-catalog/lab-test-catalog.repository.ts')).href);
  const orders = await import(pathToFileURL(path.join(repoRoot, 'src/modules/lab-orders/lab-order.repository.ts')).href);
  const orderItems = await import(pathToFileURL(path.join(repoRoot, 'src/modules/lab-orders/lab-order-item.service.ts')).href);
  const specimens = await import(pathToFileURL(path.join(repoRoot, 'src/modules/specimens/specimen.repository.ts')).href);
  const results = await import(pathToFileURL(path.join(repoRoot, 'src/modules/lab-results/lab-result.repository.ts')).href);
  const resultItems = await import(pathToFileURL(path.join(repoRoot, 'src/modules/lab-result-items/lab-result-item.repository.ts')).href);
  const workflow = await import(pathToFileURL(path.join(repoRoot, 'src/modules/laboratory-workflow/workflow.service.ts')).href);
  const authorization = await import(pathToFileURL(path.join(repoRoot, 'src/modules/rbac/authorization.service.ts')).href);
  const inventory = await import(pathToFileURL(path.join(repoRoot, 'src/modules/inventory/inventory.repository.ts')).href);

  const db = await import(pathToFileURL(path.join(repoRoot, 'src/lib/database.ts')).href);
  db.pool.options.connectionTimeoutMillis = 15000;

  const appCall = async (operation) => {
    assertRoute();
    const identity = await query('SELECT current_database() AS database, current_user AS role');
    assert.equal(identity.rows[0].database, 'postgres');
    assert.equal(identity.rows[0].role, 'postgres');
    return operation();
  };

  try {
    await client.connect();
    const identity = await client.query('SELECT current_database() AS database, current_user AS role, version() AS version');
    assertRoute();
    assert.equal(identity.rows[0].database, 'postgres');
    assert.equal(identity.rows[0].role, 'postgres');
    t.diagnostic(`Application integration uses verified test route ${projectRef}; ${identity.rows[0].version.split(',')[0]}.`);

    await query(fs.readFileSync(path.join(repoRoot, 'tests/fixtures/laboratory-senior-doctor-role.sql'), 'utf8'));
    const fixtureUsers = await query(`SELECT username,auth_user_id FROM hms.app_users
      WHERE username=ANY($1::text[])`, [[
      'synthetic_admin_a', 'synthetic_lab_b', 'synthetic_verifier_b',
      'synthetic_unauthorized_b', 'synthetic_senior_doctor_a',
    ]]);
    const authIds = new Map(fixtureUsers.rows.map((row) => [row.username, row.auth_user_id]));
    assert.equal(authIds.size, 5, 'The disposable application role fixtures must exist before integration checks.');
    userA = authIds.get('synthetic_admin_a');
    userB = authIds.get('synthetic_lab_b');
    verifierB = authIds.get('synthetic_verifier_b');
    unauthorizedB = authIds.get('synthetic_unauthorized_b');
    seniorDoctorA = authIds.get('synthetic_senior_doctor_a');

    const seniorDoctorFixture = await query(`SELECT r.id AS role_id,u.id AS user_id,s.id AS staff_id
      FROM hms.roles r JOIN hms.user_roles ur ON ur.role_id=r.id
      JOIN hms.app_users u ON u.id=ur.user_id JOIN hms.staff s ON s.user_id=u.id
      WHERE r.organization_id=$1 AND r.code='senior_doctor' AND u.username='synthetic_senior_doctor_a'
        AND s.organization_id=$1`, [orgA]);
    assert.equal(seniorDoctorFixture.rowCount, 1, 'The disposable Senior Doctor fixture must resolve to one organization-scoped role and staff member.');
    assert.equal(seniorDoctorFixture.rows[0].role_id, 'a7100000-0000-4000-8000-000000000007');

    const ordersBefore = await appCall(() => orders.searchLabOrders(orgB, { limit: 20, offset: 0 }));
    assert.ok(ordersBefore.items.some((row) => row.id === 'b1000000-0000-4000-8000-000000000001'));
    assert.ok(ordersBefore.items.some((row) => row.id === 'b1000000-0000-4000-8000-000000000002'));
    assert.ok((await appCall(() => catalog.searchLabTestCatalog(orgB, { limit: 20, offset: 0 }))).items.length >= 3);
    assert.ok((await appCall(() => specimens.searchSpecimens(orgB, { limit: 20, offset: 0 }))).items.length >= 2);
    assert.ok((await appCall(() => results.searchLabResults(orgB, { limit: 20, offset: 0 }))).items.length >= 2);
    assert.ok((await appCall(() => resultItems.searchLabResultItems(orgB, { limit: 20, offset: 0 }))).items.length >= 5);
    assert.equal((await appCall(() => orders.findLabOrderById(orgA, 'b1000000-0000-4000-8000-000000000002'))), null);
    assert.equal((await appCall(() => catalog.findLabTestCatalogById(orgA, 'ab000000-0000-4000-8000-000000000001'))), null);
    assert.equal((await appCall(() => orderItems.getLabOrderItems(orgB, 'b1000000-0000-4000-8000-000000000002'))).length, 1);

    const workflowCodes = [
      'lab_orders.submit', 'specimens.process', 'specimens.reject',
      'lab_results.verify', 'lab_results.correct', 'lab_results.critical_notify',
    ];
    const preMappingGrants = await query(`SELECT count(*)::int AS count FROM hms.role_permissions rp
      JOIN hms.permissions p ON p.id=rp.permission_id WHERE p.code=ANY($1::text[])`, [workflowCodes]);
    assert.equal(preMappingGrants.rows[0].count, 0, 'Run the authenticated baseline suite before applying the six test mappings.');
    const checkPermission = (authUserId, organizationId, permission) => appCall(() => authorization.checkPermissionService({
      auth: { userId: authUserId, organizationId }, permission,
    }));
    assert.equal((await checkPermission(userB, orgB, 'lab_orders.submit')).allowed, false);
    assert.equal((await checkPermission(userB, orgB, 'specimens.process')).allowed, false);
    assert.equal((await checkPermission(userB, orgB, 'specimens.reject')).allowed, false);
    assert.equal((await checkPermission(seniorDoctorA, orgA, 'lab_orders.submit')).allowed, false);
    assert.equal((await checkPermission(userB, orgB, 'lab_results.verify')).allowed, false);
    assert.equal((await checkPermission(userB, orgB, 'lab_results.correct')).allowed, false);
    assert.equal((await checkPermission(userB, orgB, 'lab_results.critical_notify')).allowed, false);
    assert.equal((await checkPermission(verifierB, orgB, 'lab_results.verify')).allowed, false);
    assert.equal((await checkPermission(verifierB, orgB, 'lab_results.correct')).allowed, false);
    assert.equal((await checkPermission(verifierB, orgB, 'lab_results.critical_notify')).allowed, false);
    assert.equal((await checkPermission(userA, orgA, 'lab_orders.submit')).allowed, false);
    assert.equal((await checkPermission(userA, orgA, 'specimens.process')).allowed, false);
    assert.equal((await checkPermission(userA, orgA, 'specimens.reject')).allowed, false);
    assert.equal((await checkPermission(userA, orgA, 'lab_results.verify')).allowed, false);
    assert.equal((await checkPermission(userA, orgA, 'lab_results.correct')).allowed, false);
    assert.equal((await checkPermission(userA, orgA, 'lab_results.critical_notify')).allowed, false);
    assert.equal((await checkPermission(seniorDoctorA, orgA, 'lab_orders.submit')).allowed, false);
    assert.equal((await checkPermission(seniorDoctorA, orgA, 'specimens.process')).allowed, false);
    assert.equal((await checkPermission(seniorDoctorA, orgA, 'specimens.reject')).allowed, false);
    assert.equal((await checkPermission(seniorDoctorA, orgA, 'lab_results.verify')).allowed, false);
    assert.equal((await checkPermission(seniorDoctorA, orgA, 'lab_results.correct')).allowed, false);
    assert.equal((await checkPermission(seniorDoctorA, orgA, 'lab_results.critical_notify')).allowed, false);
    assert.equal((await checkPermission(unauthorizedB, orgB, 'lab_results.correct')).allowed, false);
    assert.equal((await checkPermission(unauthorizedB, orgB, 'specimens.reject')).allowed, false);
    assert.equal((await checkPermission(unauthorizedB, orgB, 'lab_results.critical_notify')).allowed, false);
    assert.equal((await checkPermission(userB, orgA, 'lab_orders.submit')).reason, 'organization_mismatch');
    assert.equal((await checkPermission(userB, orgB, 'lab_orders.create')).allowed, true);
    assert.equal((await checkPermission(userB, orgB, 'specimens.create')).allowed, true);
    assert.equal((await checkPermission(userB, orgB, 'lab_results.create')).allowed, true);
    assert.equal((await checkPermission(userB, orgB, 'lab_test_catalog.update')).allowed, false);
    assert.equal((await checkPermission(verifierB, orgB, 'lab_results.verify')).allowed, false);
    assert.equal((await checkPermission(verifierB, orgB, 'lab_results.correct')).allowed, false);
    assert.equal((await checkPermission(verifierB, orgB, 'lab_orders.create')).allowed, false);
    assert.equal((await checkPermission(unauthorizedB, orgB, 'lab_orders.create')).allowed, false);
    assert.equal((await checkPermission(unauthorizedB, orgB, 'lab_test_catalog.create')).allowed, false);
    assert.equal((await checkPermission(unauthorizedB, orgB, 'lab_results.verify')).allowed, false);
    assert.equal((await checkPermission(userA, orgA, 'lab_test_catalog.create')).allowed, true);
    assert.equal((await checkPermission(userA, orgA, 'lab_test_catalog.delete')).allowed, true);

    const requestB = randomUUID();
    await query(`INSERT INTO hms.service_requests(id,facility_id,patient_id,encounter_id,request_type)
      VALUES($1,'a1000000-0000-4000-8000-000000000002',$2,$3,'laboratory')`, [requestB, patientB, encounterB]);
    const multiOrder = await appCall(() => orders.createLabOrder(orgB, userB, {
      serviceRequestId: requestB, patientId: patientB, encounterId: encounterB,
      testIds: ['ab000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000002', 'ab000000-0000-4000-8000-000000000003'],
    }));
    await appCall(() => workflow.transitionOrder({ organizationId: orgB, authUserId: userB, id: multiOrder.id }, 'submitted'));
    await assert.rejects(appCall(() => workflow.transitionOrder({
      organizationId: orgB, authUserId: userB, id: 'b1000000-0000-4000-8000-000000000001',
    }, 'submitted')));
    const orderedTests = await appCall(() => orderItems.getLabOrderItems(orgB, multiOrder.id));
    assert.equal(orderedTests.length, 3);
    assert.deepEqual(orderedTests.map((item) => item.test_code_snapshot).sort(), ['CBC-P14-001', 'CREAT-TEST-001', 'GLU-TEST-001']);
    const addTestRequest = randomUUID();
    await query(`INSERT INTO hms.service_requests(id,facility_id,patient_id,encounter_id,request_type)
      VALUES($1,'a1000000-0000-4000-8000-000000000002',$2,$3,'laboratory')`, [addTestRequest, patientB, encounterB]);
    const draftOrderForTests = await appCall(() => orders.createLabOrder(orgB, userB, {
      serviceRequestId: addTestRequest, patientId: patientB, encounterId: encounterB, testId: 'ab000000-0000-4000-8000-000000000001',
    }));
    await appCall(() => orderItems.addLabOrderItems(orgB, userB, draftOrderForTests.id, { testIds: ['ab000000-0000-4000-8000-000000000002'] }));
    const cancelledRequest = randomUUID();
    await query(`INSERT INTO hms.service_requests(id,facility_id,patient_id,encounter_id,request_type)
      VALUES($1,'a1000000-0000-4000-8000-000000000002',$2,$3,'laboratory')`, [cancelledRequest, patientB, encounterB]);
    const cancelledOrder = await appCall(() => orders.createLabOrder(orgB, userB, {
      serviceRequestId: cancelledRequest, patientId: patientB, encounterId: encounterB, testId: 'ab000000-0000-4000-8000-000000000001',
    }));
    await appCall(() => workflow.transitionOrder({ organizationId: orgB, authUserId: userB, id: cancelledOrder.id }, 'cancelled', 'Synthetic cancellation reason'));

    const catalogA = await appCall(() => catalog.createLabTestCatalog(orgA, userA, { code: `A-${randomUUID().slice(0, 8)}`, name: 'Synthetic A Test', active: true }));
    const catalogAUpdated = await appCall(() => catalog.updateLabTestCatalog(orgA, userA, catalogA.id, { name: 'Synthetic A Test Updated' }));
    assert.equal(catalogAUpdated.name, 'Synthetic A Test Updated');
    const unownedCode = `NO-ACTOR-${randomUUID().slice(0, 8)}`;
    await assert.rejects(appCall(() => catalog.createLabTestCatalog(orgA, 'ffffffff-ffff-4fff-8fff-ffffffffffff', {
      code: unownedCode, name: 'Must roll back with missing audit actor', active: true,
    })), /AUDIT_ACTOR_NOT_FOUND/);
    assert.equal((await query('SELECT count(*)::int AS count FROM hms.lab_test_catalog WHERE organization_id=$1 AND code=$2', [orgA, unownedCode])).rows[0].count, 0);
    const deleteCatalog = await appCall(() => catalog.createLabTestCatalog(orgA, userA, { code: `DELETE-${randomUUID().slice(0, 8)}`, name: 'Synthetic delete test', active: true }));
    assert.equal(await appCall(() => catalog.deleteLabTestCatalog(orgA, userA, deleteCatalog.id)), true);
    const catalogAudit = await query(`SELECT action,user_id,old_values,new_values FROM hms.audit_logs WHERE entity_id=ANY($1::uuid[]) ORDER BY action`, [[catalogA.id, deleteCatalog.id]]);
    assert.deepEqual(catalogAudit.rows.map((row) => row.action), ['lab_test_catalog.created','lab_test_catalog.created','lab_test_catalog.deleted','lab_test_catalog.updated']);
    assert.ok(catalogAudit.rows.every((row) => row.user_id === 'a4100000-0000-4000-8000-000000000001'));
    assert.ok(catalogAudit.rows.some((row) => row.action === 'lab_test_catalog.updated' && row.old_values.name === 'Synthetic A Test' && row.new_values.name === 'Synthetic A Test Updated'));
    const requestA = randomUUID();
    await query(`INSERT INTO hms.service_requests(id,facility_id,patient_id,encounter_id,request_type)
      VALUES($1,'a1000000-0000-4000-8000-000000000001',$2,$3,'laboratory')`, [requestA, patientA, encounterA]);
    const orderA = await appCall(() => orders.createLabOrder(orgA, userA, {
      serviceRequestId: requestA, patientId: patientA, encounterId: encounterA, testId: catalogA.id,
    }));
    assert.ok(await appCall(() => orders.findLabOrderById(orgA, orderA.id)));
    assert.equal(await appCall(() => orders.findLabOrderById(orgA, multiOrder.id)), null);
    assert.equal(await appCall(() => orders.findLabOrderById(orgB, orderA.id)), null);
    assert.ok(await appCall(() => orders.findLabOrderById(orgB, multiOrder.id)));

    const specimen = await appCall(() => specimens.createSpecimen({
      patientId: patientB, encounterId: encounterB, labOrderId: multiOrder.id,
      accessionNumber: `TEST-${randomUUID()}`, specimenType: 'Whole blood', status: 'pending',
    }));
    const scope = { organizationId: orgB, authUserId: userB, id: '' };
    scope.id = specimen.id;
    for (const status of ['collected', 'received', 'processing', 'processed']) {
      await appCall(() => workflow.transitionSpecimen(scope, status));
    }
    await assert.rejects(appCall(() => workflow.transitionSpecimen(scope, 'received')));
    const rejectedSpecimen = await appCall(() => specimens.createSpecimen({
      patientId: patientB, encounterId: encounterB, labOrderId: multiOrder.id,
      accessionNumber: `TEST-REJECT-${randomUUID()}`, specimenType: 'Serum', status: 'pending',
    }));
    await appCall(() => workflow.transitionSpecimen({ ...scope, id: rejectedSpecimen.id }, 'rejected', 'Synthetic rejection reason'));

    const cbc = orderedTests.find((item) => item.test_code_snapshot === 'CBC-P14-001');
    const createdResult = await appCall(() => results.createLabResult(orgB, userB, {
      labOrderId: multiOrder.id, labOrderItemId: cbc.id, specimenId: specimen.id,
      patientId: patientB, encounterId: encounterB, resultText: 'Synthetic CBC values',
    }));
    await appCall(() => resultItems.createLabResultItem(orgB, userB, {
      labResultId: createdResult.id, analyteCode: 'HGB', analyteName: 'Hemoglobin',
      valueNumeric: 13.2, unit: 'g/dL', sortOrder: 0,
    }));
    const resultScope = { organizationId: orgB, authUserId: userB, id: createdResult.id };
    await appCall(() => workflow.designateCriticalResult(resultScope));
    await appCall(() => workflow.releaseResult(resultScope, 'preliminary'));
    await assert.rejects(appCall(() => workflow.releaseResult(resultScope, 'final')));
    await appCall(() => workflow.recordCriticalNotification(resultScope, {
      recipientStaffId: verifierStaffB, method: 'telephone', notes: 'Synthetic notification test',
    }));
    await appCall(() => workflow.releaseResult({ ...resultScope, authUserId: verifierB }, 'final'));
    const corrected = await appCall(() => workflow.correctFinalResult({ ...resultScope, authUserId: verifierB }, {
      reason: 'Synthetic correction test',
      items: [{ analyteCode: 'HGB', analyteName: 'Hemoglobin', valueNumeric: 12.8, unit: 'g/dL', sortOrder: 0 }],
    }));
    assert.equal(corrected.version_number, 2);
    const versions = await appCall(() => workflow.getResultVersions(orgB, createdResult.id));
    assert.equal(versions.length, 1);
    assert.equal(Number(versions[0].snapshot.items[0].value_numeric), 13.2);
    await assert.rejects(appCall(() => workflow.correctFinalResult({ ...resultScope, authUserId: verifierB }, {
      reason: 'No-op correction', items: [{ analyteCode: 'HGB', analyteName: 'Hemoglobin', valueNumeric: 12.8, unit: 'g/dL', sortOrder: 0 }],
    })));
    await assert.rejects(appCall(() => results.updateLabResult(orgB, verifierB, createdResult.id, { resultText: 'silent overwrite' })), /FINALIZED_RESULT_PROTECTED/);
    await assert.rejects(appCall(() => resultItems.createLabResultItem(orgB, userB, {
      labResultId: createdResult.id, analyteName: 'Late analyte', valueNumeric: 1,
    })));

    const glucose = orderedTests.find((item) => item.test_code_snapshot === 'GLU-TEST-001');
    const pendingResult = await appCall(() => results.createLabResult(orgB, userB, {
      labOrderId: multiOrder.id, labOrderItemId: glucose.id, specimenId: specimen.id,
      patientId: patientB, encounterId: encounterB, resultText: 'Concurrency fixture',
    }));
    const lockClient = new Client({ connectionString, ssl, connectionTimeoutMillis: 15000 });
    await lockClient.connect();
    const lockIdentity = await lockClient.query('SELECT current_database() AS database, current_user AS role');
    assertRoute();
    assert.equal(lockIdentity.rows[0].database, 'postgres');
    assert.equal(lockIdentity.rows[0].role, 'postgres');
    await lockClient.query('BEGIN');
    await lockClient.query('SELECT id FROM hms.lab_results WHERE id=$1 FOR UPDATE', [pendingResult.id]);
    let insertionSettled = false;
    const insertion = appCall(() => resultItems.createLabResultItem(orgB, userB, {
      labResultId: pendingResult.id, analyteName: 'Racing analyte', valueNumeric: 1,
    })).then((value) => { insertionSettled = true; return { value }; }, (error) => { insertionSettled = true; return { error }; });
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(insertionSettled, false, 'result-item insert should wait on the finalization row lock');
    await lockClient.query(`UPDATE hms.lab_results SET result_status='final',verified_by_staff_id=$2,verified_at=now()
      WHERE id=$1`, [pendingResult.id, verifierStaffB]);
    await lockClient.query('COMMIT');
    const insertionOutcome = await insertion;
    assert.ok(insertionOutcome.error, 'item write must be rejected after the finalization lock is released');
    assert.equal((await query('SELECT count(*)::int AS count FROM hms.lab_result_items WHERE lab_result_id=$1', [pendingResult.id])).rows[0].count, 0);
    await lockClient.end();

    const duplicateAccession = `TEST-DUP-${randomUUID()}`;
    const insertSpecimen = async () => {
      const c = new Client({ connectionString, ssl, connectionTimeoutMillis: 15000 });
      try {
        await c.connect();
        assertRoute();
        const i = await c.query('SELECT current_database() database,current_user role');
        assert.equal(i.rows[0].database, 'postgres');
        assert.equal(i.rows[0].role, 'postgres');
        return await c.query(`INSERT INTO hms.specimens(patient_id,encounter_id,lab_order_id,accession_number,specimen_type,status)
          VALUES($1,$2,$3,$4,'Serum','pending')`, [patientB, encounterB, multiOrder.id, duplicateAccession]);
      } finally { await c.end(); }
    };
    const duplicateAttempts = await Promise.allSettled([insertSpecimen(), insertSpecimen()]);
    assert.equal(duplicateAttempts.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(duplicateAttempts.filter((item) => item.status === 'rejected' && item.reason.code === '23505').length, 1);

    const audit = await query(`SELECT action,count(*)::int count FROM hms.audit_logs
      WHERE entity_id=ANY($1::uuid[]) GROUP BY action ORDER BY action`, [[multiOrder.id, draftOrderForTests.id, createdResult.id, specimen.id]]);
    assert.ok(audit.rows.some((row) => row.action === 'lab_order.created'));
    assert.ok(audit.rows.some((row) => row.action === 'lab_order.submitted'));
    assert.ok(audit.rows.some((row) => row.action === 'lab_result.created'));
    assert.ok(audit.rows.some((row) => row.action === 'lab_result.final'));
    assert.ok(audit.rows.some((row) => row.action === 'lab_result.corrected'));
    assert.ok(audit.rows.some((row) => row.action === 'lab_result.critical_notified'));
    assert.ok(audit.rows.some((row) => row.action === 'lab_result.critical_designated'));
    assert.ok(audit.rows.some((row) => row.action === 'lab_order.tests_added'));
    assert.ok((await query('SELECT 1 FROM hms.audit_logs WHERE entity_id=$1 AND action=$2 AND reason=$3', [cancelledOrder.id, 'lab_order.cancelled', 'Synthetic cancellation reason'])).rows.length > 0);
    assert.ok((await query('SELECT 1 FROM hms.audit_logs WHERE entity_id=$1 AND action=$2 AND reason=$3', [rejectedSpecimen.id, 'specimen.rejected', 'Synthetic rejection reason'])).rows.length > 0);
    assert.ok((await query(`SELECT 1 FROM hms.audit_logs WHERE entity_type='lab_result_item' AND action='lab_result_item.created'
      AND new_values->>'lab_result_id'=$1`, [createdResult.id])).rows.length > 0);
    assert.ok((await query(`SELECT 1 FROM hms.audit_logs WHERE entity_id=$1 AND action='lab_result.corrected'
      AND old_values ? 'items' AND reason='Synthetic correction test'`, [createdResult.id])).rows.length > 0);
    const specimenAudit = await query('SELECT action FROM hms.audit_logs WHERE entity_id=$1 ORDER BY action', [specimen.id]);
    assert.deepEqual(specimenAudit.rows.map((row) => row.action).sort(), [
      'specimen.collected', 'specimen.processed', 'specimen.processing', 'specimen.received',
    ]);
    const inventorySearch = { limit: 50, offset: 0 };
    const [itemsA, itemsB, locationsA, locationsB, balancesA, balancesB, transactionsA, transactionsB, requisitionsA, requisitionsB] = await appCall(() => Promise.all([
      inventory.listItems(orgA, inventorySearch), inventory.listItems(orgB, inventorySearch),
      inventory.listLocations(orgA, inventorySearch), inventory.listLocations(orgB, inventorySearch),
      inventory.listBalances(orgA, inventorySearch), inventory.listBalances(orgB, inventorySearch),
      inventory.listTransactions(orgA, inventorySearch), inventory.listTransactions(orgB, inventorySearch),
      inventory.listRequisitions(orgA, inventorySearch), inventory.listRequisitions(orgB, inventorySearch),
    ]));
    assert.equal(itemsA.total, 1);
    assert.equal(itemsB.total, 1);
    assert.equal(locationsA.total, 1);
    assert.equal(locationsB.total, 1);
    assert.equal(balancesA.total, 1);
    assert.equal(balancesB.total, 1);
    assert.equal(transactionsA.total, 1);
    assert.equal(transactionsB.total, 1);
    assert.equal(requisitionsA.total, 1);
    assert.equal(requisitionsB.total, 0);
    t.diagnostic(`Repository reads, mult-test order, specimens, result verification/correction, RBAC service, organization-scoped inventory item/location/balance/transaction/requisition reads, audit, and PostgreSQL concurrency passed.`);
  } finally {
    await db.pool.end().catch(() => {});
    await client.end().catch(() => {});
  }
});
