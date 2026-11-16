import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { applyMigrations, discoverCleanInstallSeeds, discoverMigrations, readBaseline, recordCleanInstallBaseline } from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';
import { TRANSFUSION_CHECKS } from '../src/modules/blood-workflow/blood-workflow.rules.mjs';

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

const future = (days = 900) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
const past = (days = 2) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

test('Blood Bank complete workflow, audit, tenant isolation, idempotency and concurrent inventory actions', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const discovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${discovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
    await client.query('BEGIN');
    try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    const cleanInstallSeeds = discovery.seeds;
    await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds, provisionerRunId: runId });
    await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds, targetProjectRef: 'local-test' });

    const orgA = 'be000000-0000-4000-8000-000000000001';
    const orgB = 'be000000-0000-4000-8000-000000000002';
    const facilityA = 'be000000-0000-4000-8000-000000000011';
    const facilityA2 = 'be000000-0000-4000-8000-000000000012';
    const facilityB = 'be000000-0000-4000-8000-000000000013';
    const appA = 'be000000-0000-4000-8000-000000000021';
    const authA = 'be000000-0000-4000-8000-000000000022';
    const staffA = 'be000000-0000-4000-8000-000000000031';
    const appB = 'be000000-0000-4000-8000-000000000023';
    const authB = 'be000000-0000-4000-8000-000000000024';
    const staffB = 'be000000-0000-4000-8000-000000000032';
    const patientA = 'be000000-0000-4000-8000-000000000041';
    const patientB = 'be000000-0000-4000-8000-000000000042';
    await client.query(`INSERT INTO hms.organizations(id,name) VALUES($1::uuid,'Blood workflow tenant A'),($2::uuid,'Blood workflow tenant B')`, [orgA, orgB]);
    await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1::uuid,$2::uuid,'BB-WF-A','Blood workflow A'),($3::uuid,$2::uuid,'BB-WF-A2','Blood workflow A2'),($4::uuid,$5::uuid,'BB-WF-B','Blood workflow B')`, [facilityA, orgA, facilityA2, facilityB, orgB]);
    await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1::uuid,$2::uuid,'blood-workflow-a','active'),($3::uuid,$4::uuid,'blood-workflow-b','active')`, [appA, authA, appB, authB]);
    await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES($1::uuid,$2::uuid,$3::uuid,'BB-WF-A','Workflow','Actor A','active'),($4::uuid,$5::uuid,$6::uuid,'BB-WF-B','Workflow','Actor B','active')`, [staffA, orgA, appA, staffB, orgB, appB]);
    await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name) VALUES($1::uuid,$2::uuid,'BB-MRN-A','Synthetic','Patient A'),($3::uuid,$4::uuid,'BB-MRN-B','Synthetic','Patient B')`, [patientA, orgA, patientB, orgB]);

    process.env.DATABASE_URL = targetUrl;
    process.env.DATABASE_CA_FILE = path.resolve('.local-certs/prod-ca-2021.crt');
    const { pool } = await import('../src/lib/database.ts');
    const blood = await import('../src/modules/blood-workflow/blood-workflow.service.ts');
    const scope = { organizationId: orgA, userId: authA };
    const otherScope = { organizationId: orgB, userId: authB };
    let keyCounter = 0;
    const key = (label) => `blood-it-${++keyCounter}-${label}`;
    const mutate = (fn, ...args) => fn(scope, facilityA, ...args);

    try {
      const policies = [
        ['donor_eligibility', { allowReassessment: true, requireReasonForDeferral: true, requireReasonForIneligibility: true }],
        ['donation_screening', { requiredTestCodes: ['hiv-screen'], qualifyingInterpretations: ['nonreactive'] }],
        ['request_approval', { requireDifferentApprover: false }],
        ['crossmatch', { requireCompatibleResult: true, requireValidUntil: true }],
        ['emergency_issue', { enabled: true, requireAuthorizationReference: true }],
        ['identity_verification', { requireDistinctVerifiers: false }],
        ['expiry', { warningWindowHours: 72 }],
      ];
      for (const [policyKey, configuration] of policies) await mutate(blood.manageBloodPolicy, key(`policy-${policyKey}`), { policyKey, configuration });

      const donor = await mutate(blood.createDonor, key('donor-create'), { donorNumber: 'SYN-BB-001', fullName: 'Synthetic Donor', phone: '+252-000-000' });
      const donorPatch = { expectedVersion: 1, phone: '+252-111-111', dateOfBirth: '1990-01-01' };
      const donorUpdateKey = key('donor-update');
      const donorUpdated = await mutate(blood.updateDonor, donor.id, donorUpdateKey, donorPatch);
      assert.equal(donorUpdated.version, 2);
      assert.deepEqual(await mutate(blood.updateDonor, donor.id, donorUpdateKey, donorPatch), donorUpdated, 'same key replays the stored result');
      await assert.rejects(mutate(blood.updateDonor, donor.id, donorUpdateKey, { ...donorPatch, dateOfBirth: '1991-01-01' }), (error) => error.statusCode === 409);
      await assert.rejects(blood.updateDonor(otherScope, facilityB, donor.id, key('wrong-tenant-donor-update'), { expectedVersion: 2, phone: 'forbidden' }), (error) => error.statusCode === 404);
      await assert.rejects(blood.updateDonor(scope, facilityA2, donor.id, key('wrong-facility-donor-update'), { expectedVersion: 2, phone: 'forbidden' }), (error) => error.statusCode === 404);

      const deferral = await mutate(blood.assessDonor, donor.id, key('donor-defer'), { eligibilityStatus: 'deferred', reason: 'Synthetic deferral', expectedVersion: 2 });
      assert.equal(deferral.eligibilityStatus, 'deferred');
      const eligibility = await mutate(blood.assessDonor, donor.id, key('donor-requalify'), { eligibilityStatus: 'eligible', effectiveUntil: future(), expectedVersion: 3 });
      assert.equal(eligibility.eligibilityStatus, 'eligible');
      const donation = await mutate(blood.createDonation, key('donation-create'), { donorId: donor.id, donationType: 'whole_blood', collectedAt: new Date().toISOString(), volumeMl: 450 });
      await mutate(blood.recordDonationScreening, donation.id, key('screening'), { testCode: 'hiv-screen', externalResultReference: 'SYN-LAB-REF-1', result: 'negative', interpretation: 'nonreactive', status: 'completed', performedAt: new Date().toISOString() });
      const qualifiedDonation = await mutate(blood.qualifyDonation, donation.id, key('donation-qualify'), { decision: 'qualified', expectedVersion: 2 });
      assert.equal(qualifiedDonation.decision, 'qualified');

      const makeUnit = async (unitNumber, expiresAt = future()) => {
        const created = await mutate(blood.createBloodUnit, key(`${unitNumber}-create`), { donationId: donation.id, unitNumber, componentType: 'red_cell_product', aboGroup: 'A', rhD: true, collectedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt });
        const reviewed = await mutate(blood.recordUnitReview, created.id, key(`${unitNumber}-review`), { decision: 'qualified', expectedVersion: 1 });
        const released = await mutate(blood.changeUnitState, created.id, 'release', key(`${unitNumber}-release`), { expectedVersion: reviewed.version });
        return { id: created.id, version: released.version };
      };
      const unit = await makeUnit('SYN-UNIT-001');
      const request = await mutate(blood.createBloodRequest, key('request-create'), { patientId: patientA, componentType: 'red_cell_product', quantityUnits: 1, priority: 'routine', reason: 'Synthetic integration scenario' });
      const approved = await mutate(blood.decideRequest, request.id, 'approve', key('request-approve'), { expectedVersion: 1 });
      assert.equal(approved.status, 'approved');
      const reservationBody = { bloodRequestId: request.id, expectedVersion: unit.version, expiresAt: future(60) };
      const reserveKey = key('reserve');
      const reservation = await mutate(blood.reserveUnit, unit.id, reserveKey, reservationBody);
      assert.equal(reservation.version, 1, 'reservation has its own version sequence');
      const crossmatch = await mutate(blood.recordCrossmatch, key('crossmatch'), { bloodRequestId: request.id, bloodUnitId: unit.id, sampleReference: 'SYN-SAMPLE-1', externalResultReference: 'SYN-CROSSMATCH-1', aboGroup: 'A', rhD: true, methodReference: 'Synthetic recorded method', compatibilityInterpretation: 'compatible', validUntil: future(30) });
      await assert.rejects(mutate(blood.issueBloodUnit, unit.id, key('issue-before-finalize'), { bloodRequestId: request.id, expectedVersion: unit.version + 1 }), (error) => error.statusCode === 409);
      const finalized = await mutate(blood.finalizeCrossmatch, crossmatch.id, key('crossmatch-finalize'), { expectedVersion: 1 });
      assert.equal(finalized.status, 'finalized');
      const amended = await mutate(blood.amendCrossmatch, crossmatch.id, key('crossmatch-amend'), { reason: 'Synthetic correction', expectedVersion: 2, correction: { compatibilityInterpretation: 'compatible', validUntil: future(31), notes: 'Synthetic corrected evidence' } });
      assert.equal(amended.supersedesId, crossmatch.id);
      const competingIssues = await Promise.allSettled([
        mutate(blood.issueBloodUnit, unit.id, key('issue-race-a'), { bloodRequestId: request.id, expectedVersion: unit.version + 1 }),
        mutate(blood.issueBloodUnit, unit.id, key('issue-race-b'), { bloodRequestId: request.id, expectedVersion: unit.version + 1 }),
      ]);
      assert.equal(competingIssues.filter((item) => item.status === 'fulfilled').length, 1);
      assert.equal(competingIssues.filter((item) => item.status === 'rejected' && item.reason.statusCode === 409).length, 1);
      const issue = competingIssues.find((item) => item.status === 'fulfilled').value;
      assert.equal(issue.status, 'issued');
      assert.deepEqual(await mutate(blood.reserveUnit, unit.id, reserveKey, reservationBody), reservation, 'completed reservation remains replayable after issue changes unit state');
      await mutate(blood.receiveIssue, issue.id, key('receipt'), { receivingArea: 'Synthetic ward', condition: 'acceptable' });
      const transfusion = await mutate(blood.createTransfusion, key('transfusion-create'), { bloodIssueId: issue.id, clinicalLocation: 'Synthetic ward bed' });
      for (const checkCode of TRANSFUSION_CHECKS) await mutate(blood.recordTransfusionVerification, transfusion.id, key(`verify-${checkCode}`), { checkCode, passed: true, evidenceReference: `SYN-${checkCode}` });
      const started = await mutate(blood.transitionTransfusionAction, transfusion.id, 'start', key('transfusion-start'), { expectedVersion: 1 });
      assert.equal(started.status, 'in_progress');
      await mutate(blood.recordTransfusionObservation, transfusion.id, key('observation'), { observedAt: new Date().toISOString(), observationType: 'temperature', value: 36.8, unit: 'C' });
      const reaction = await mutate(blood.createTransfusionReaction, transfusion.id, key('reaction'), { detectedAt: new Date().toISOString(), classification: 'synthetic-observation', signsSymptoms: 'Synthetic test only' });
      const investigation = await mutate(blood.investigateReaction, reaction.id, key('reaction-investigate'), { expectedVersion: 1 });
      assert.equal(investigation.investigationState, 'investigating');
      const closed = await mutate(blood.investigateReaction, reaction.id, key('reaction-close'), { expectedVersion: 2, outcome: 'Synthetic investigation complete' }, true);
      assert.equal(closed.investigationState, 'closed');
      const completed = await mutate(blood.transitionTransfusionAction, transfusion.id, 'complete', key('transfusion-complete'), { expectedVersion: 2 });
      assert.equal(completed.version, 3);
      await assert.rejects(mutate(blood.transitionTransfusionAction, transfusion.id, 'complete', key('transfusion-repeat-complete'), { expectedVersion: 3 }), (error) => error.statusCode === 409);

      const trace = await blood.getBloodDonorTraceability(scope, facilityA, donor.id);
      assert.equal(trace.patientLinks.length, 1);
      assert.equal(trace.patientLinks[0].patientId, patientA);
      assert.equal((await blood.getBloodPatientHistory(scope, facilityA, patientA)).length, 1);
      assert.equal((await blood.listBloodWorkflow(scope, facilityA, 'transfusion-observations', new URLSearchParams())).length, 1);
      assert.equal((await blood.listBloodWorkflow(scope, facilityA, 'transfusion-verifications', new URLSearchParams())).length, TRANSFUSION_CHECKS.length);
      assert.equal((await blood.listBloodWorkflow(scope, facilityA, 'donor-eligibility', new URLSearchParams(`donorId=${donor.id}`))).length, 2);
      assert.equal((await blood.listBloodWorkflow(scope, facilityA, 'donation-qualification-history', new URLSearchParams(`donationId=${donation.id}`))).length, 1);
      assert.equal((await blood.listBloodWorkflow(scope, facilityA, 'unit-review-history', new URLSearchParams(`unitId=${unit.id}`))).length, 1);
      assert.equal((await blood.listBloodWorkflow(scope, facilityA, 'request-decisions', new URLSearchParams(`requestId=${request.id}`))).length, 1);
      assert.equal((await blood.listBloodWorkflow(scope, facilityA, 'issue-receipts', new URLSearchParams(`issueId=${issue.id}`))).length, 1);
      assert.equal((await blood.getBloodWorkflowItem(scope, facilityA, 'issues', issue.id)).status, 'received');

      const extraUnit = await makeUnit('SYN-UNIT-002');
      const request2 = await mutate(blood.createBloodRequest, key('request-2'), { patientId: patientA, componentType: 'red_cell_product', quantityUnits: 1, priority: 'routine', reason: 'Synthetic competing reservation A' });
      const request3 = await mutate(blood.createBloodRequest, key('request-3'), { patientId: patientA, componentType: 'red_cell_product', quantityUnits: 1, priority: 'routine', reason: 'Synthetic competing reservation B' });
      await mutate(blood.decideRequest, request2.id, 'approve', key('approve-2'), { expectedVersion: 1 });
      await mutate(blood.decideRequest, request3.id, 'approve', key('approve-3'), { expectedVersion: 1 });
      const reservations = await Promise.allSettled([
        mutate(blood.reserveUnit, extraUnit.id, key('reservation-race-a'), { bloodRequestId: request2.id, expectedVersion: extraUnit.version }),
        mutate(blood.reserveUnit, extraUnit.id, key('reservation-race-b'), { bloodRequestId: request3.id, expectedVersion: extraUnit.version }),
      ]);
      assert.equal(reservations.filter((item) => item.status === 'fulfilled').length, 1);
      assert.equal(reservations.filter((item) => item.status === 'rejected' && item.reason.statusCode === 409).length, 1);
      const won = reservations.find((item) => item.status === 'fulfilled').value;
      const releaseKey = key('reservation-release');
      const releaseBody = { expectedVersion: 1, reason: 'Synthetic test release' };
      const released = await mutate(blood.releaseReservation, won.id, releaseKey, releaseBody);
      assert.equal(released.status, 'released');
      assert.deepEqual(await mutate(blood.releaseReservation, won.id, releaseKey, releaseBody), released);
      const quarantined = await mutate(blood.changeUnitState, extraUnit.id, 'quarantine', key('quarantine'), { expectedVersion: extraUnit.version + 2, reason: 'Synthetic quarantine' });
      const discarded = await mutate(blood.changeUnitState, extraUnit.id, 'discard', key('discard'), { expectedVersion: quarantined.version, reason: 'Synthetic disposal' });
      assert.equal(discarded.status, 'discarded');

      const expiringUnit = await mutate(blood.createBloodUnit, key('expiring-unit'), { donationId: donation.id, unitNumber: 'SYN-UNIT-EXPIRED', componentType: 'red_cell_product', expiresAt: past() });
      await mutate(blood.recordUnitReview, expiringUnit.id, key('expired-review'), { decision: 'qualified', expectedVersion: 1 });
      const expired = await mutate(blood.changeUnitState, expiringUnit.id, 'expire', key('mark-expired'), { expectedVersion: 2 });
      assert.equal(expired.status, 'expired');

      const emergencyUnit = await makeUnit('SYN-UNIT-EMERGENCY');
      const emergencyRequest = await mutate(blood.createBloodRequest, key('emergency-request'), { patientId: patientA, componentType: 'red_cell_product', quantityUnits: 1, priority: 'urgent', reason: 'Synthetic emergency workflow test' });
      const emergencyIssue = await mutate(blood.issueBloodUnit, emergencyUnit.id, key('emergency-issue'), { bloodRequestId: emergencyRequest.id, reason: 'Synthetic emergency override', authorizationReference: 'SYN-AUTH-1', expectedVersion: emergencyUnit.version }, true);
      assert.equal(emergencyIssue.emergencyIssue, true);
      await mutate(blood.receiveIssue, emergencyIssue.id, key('emergency-receipt'), { condition: 'acceptable' });
      const abortedTransfusion = await mutate(blood.createTransfusion, key('aborted-transfusion-create'), { bloodIssueId: emergencyIssue.id });
      for (const checkCode of TRANSFUSION_CHECKS) await mutate(blood.recordTransfusionVerification, abortedTransfusion.id, key(`abort-verify-${checkCode}`), { checkCode, passed: true });
      await mutate(blood.transitionTransfusionAction, abortedTransfusion.id, 'start', key('aborted-transfusion-start'), { expectedVersion: 1 });
      const aborted = await mutate(blood.transitionTransfusionAction, abortedTransfusion.id, 'abort', key('transfusion-abort'), { expectedVersion: 2, reason: 'Synthetic abort test' });
      assert.equal(aborted.status, 'aborted');
      const returned = await mutate(blood.returnIssue, emergencyIssue.id, key('issue-return'), { expectedVersion: 2, reason: 'Synthetic return after aborted administration' });
      assert.equal(returned.status, 'returned');
      assert.equal(returned.bloodUnitStatus, 'quarantined');

      const rejectedRequest = await mutate(blood.createBloodRequest, key('request-reject-create'), { patientId: patientA, componentType: 'red_cell_product', quantityUnits: 1, priority: 'routine', reason: 'Synthetic reject test' });
      assert.equal((await mutate(blood.decideRequest, rejectedRequest.id, 'reject', key('request-reject'), { expectedVersion: 1, reason: 'Synthetic rejection' })).status, 'rejected');
      const cancelledRequest = await mutate(blood.createBloodRequest, key('request-cancel-create'), { patientId: patientA, componentType: 'red_cell_product', quantityUnits: 1, priority: 'routine', reason: 'Synthetic cancel test' });
      assert.equal((await mutate(blood.decideRequest, cancelledRequest.id, 'cancel', key('request-cancel'), { expectedVersion: 1, reason: 'Synthetic cancellation' })).status, 'cancelled');

      const audit = await client.query(`SELECT action,user_id FROM hms.audit_logs WHERE organization_id=$1::uuid AND action LIKE 'blood_%' ORDER BY occurred_at`, [orgA]);
      assert.ok(audit.rowCount >= 30);
      assert.ok(audit.rows.every((row) => row.user_id === appA), 'audit actor is resolved from authenticated account, not request input');
      const mutations = await client.query(`SELECT count(*)::int AS count FROM hms.blood_action_requests WHERE organization_id=$1::uuid`, [orgA]);
      assert.ok(mutations.rows[0].count >= audit.rowCount);
      const scopedFacility = await client.query(`SELECT count(*)::int AS count FROM hms.blood_donor_facility_access WHERE organization_id=$1::uuid AND donor_id=$2::uuid AND facility_id=$3::uuid AND active`, [orgA, donor.id, facilityA]);
      assert.equal(scopedFacility.rows[0].count, 1);
      return { donorProfileReplay: true, normalWorkflow: completed.status, emergencyWorkflow: emergencyIssue.status, return: returned.status, reservationRaceWinners: 1, issueRaceWinners: 1, auditCount: audit.rowCount, actionCount: mutations.rows[0].count };
    } finally {
      await pool.end();
    }
  }});
  assert.equal(replay.cleaned, true);
  assert.equal(replay.result.normalWorkflow, 'completed');
  assert.equal(replay.result.emergencyWorkflow, 'issued');
  assert.equal(replay.result.return, 'returned');
  assert.equal(replay.result.reservationRaceWinners, 1);
  assert.equal(replay.result.issueRaceWinners, 1);
});
