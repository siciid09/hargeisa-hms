import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationId = 'a1000000-0000-4000-8000-000000000001';
const otherOrganizationId = 'a1000000-0000-4000-8000-000000000002';
const authUserId = 'a2000000-0000-4000-8000-000000000001';
const encounterId = 'a3000000-0000-4000-8000-000000000001';
const patientId = 'a4000000-0000-4000-8000-000000000001';
const otherPatientId = 'a4000000-0000-4000-8000-000000000002';
const admissionId = 'a5000000-0000-4000-8000-000000000001';
const bedId = 'a6000000-0000-4000-8000-000000000001';
const dischargeId = 'a7000000-0000-4000-8000-000000000001';
const transferId = 'a7000000-0000-4000-8000-000000000002';
const actorStaffId = 'aa000000-0000-4000-8000-000000000001';
const dischargedAt = '2099-05-06T10:30:00.000Z';

const state = {};

function reset(overrides = {}) {
  Object.assign(state, {
    encounter: { id: encounterId, patient_id: patientId, facility_id: 'a8000000-0000-4000-8000-000000000001' },
    patientInOrganization: true,
    admission: { id: admissionId, patient_id: patientId, encounter_id: encounterId, status: 'admitted' },
    existingDischarge: null,
    bedInOrganization: true,
    transfer: { id: transferId, status: 'requested' },
    calls: [],
  }, overrides);
  state.calls = [];
}

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

function admissionRow(data) {
  return {
    id: admissionId,
    encounter_id: data.encounterId,
    patient_id: data.patientId,
    admission_number: 'ADM-SYNTHETIC-0001',
    admitted_by_staff_id: 'a9000000-0000-4000-8000-000000000001',
    admission_type: data.admissionType ?? null,
    admission_source: data.admissionSource ?? null,
    admission_reason: data.admissionReason ?? null,
    admitted_at: data.admittedAt,
    expected_discharge_at: data.expectedDischargeAt ?? null,
    discharged_at: null,
    discharge_disposition: null,
    status: 'admitted',
    metadata: {},
    created_at: '2099-05-06T09:00:00.000Z',
    updated_at: '2099-05-06T09:00:00.000Z',
  };
}

function dischargeRow(data) {
  return {
    id: dischargeId,
    admission_id: data.admissionId,
    patient_id: data.patientId,
    encounter_id: data.encounterId,
    discharged_by_staff_id: 'aa000000-0000-4000-8000-000000000001',
    discharged_at: data.dischargedAt,
    disposition: data.disposition,
    final_diagnosis_summary: data.finalDiagnosisSummary ?? null,
    treatment_summary: data.treatmentSummary ?? null,
    discharge_instructions: data.dischargeInstructions ?? null,
    follow_up_plan: data.followUpPlan ?? null,
    medication_summary: data.medicationSummary ?? null,
    condition_at_discharge: data.conditionAtDischarge ?? null,
    metadata: {},
    created_at: '2099-05-06T10:30:00.000Z',
  };
}

mock.module(sourceUrl('src/modules/admissions/admission.repository.ts'), {
  namedExports: {
    findEncounterScope: async (requestedEncounterId, requestedOrganizationId) => {
      state.calls.push({ kind: 'find-encounter', encounterId: requestedEncounterId, organizationId: requestedOrganizationId });
      return requestedOrganizationId === organizationId ? state.encounter : null;
    },
    patientBelongsToOrganization: async (requestedPatientId, requestedOrganizationId) => (
      requestedOrganizationId === organizationId
      && requestedPatientId === patientId
      && state.patientInOrganization
    ),
    createAdmission: async (requestedOrganizationId, requestedAuthUserId, data) => {
      state.calls.push({ kind: 'create-admission', organizationId: requestedOrganizationId, authUserId: requestedAuthUserId, data });
      return { row: admissionRow(data), replayed: null };
    },
  },
});

mock.module(sourceUrl('src/modules/bed-assignments/bed-assignment.repository.ts'), {
  namedExports: {
    findAdmissionScope: async (requestedAdmissionId, requestedOrganizationId) => (
      requestedAdmissionId === admissionId && requestedOrganizationId === organizationId ? state.admission : null
    ),
    mayChangeBed: async () => true,
    bedBelongsToOrganization: async (requestedBedId, requestedOrganizationId) => (
      requestedBedId === bedId && requestedOrganizationId === organizationId && state.bedInOrganization
    ),
    createBedAssignment: async (requestedOrganizationId, requestedAuthUserId, requestedAdmissionId, data) => {
      state.calls.push({ kind: 'create-bed-assignment', organizationId: requestedOrganizationId, authUserId: requestedAuthUserId, admissionId: requestedAdmissionId, data });
      return {
        id: 'ab000000-0000-4000-8000-000000000001',
        admission_id: requestedAdmissionId,
        patient_id: state.admission.patient_id,
        bed_id: data.bedId,
        assigned_by_staff_id: 'aa000000-0000-4000-8000-000000000001',
        starts_at: '2099-05-06T09:15:00.000Z',
        ends_at: null,
        status: 'active',
        reason_for_change: data.reasonForChange ?? null,
        metadata: {},
      };
    },
  },
});

mock.module(sourceUrl('src/modules/discharges/discharge.repository.ts'), {
  namedExports: {
    findAdmissionScope: async (requestedAdmissionId, requestedOrganizationId) => (
      requestedAdmissionId === admissionId && requestedOrganizationId === organizationId ? state.admission : null
    ),
    findDischargeByAdmissionId: async (requestedOrganizationId, requestedAdmissionId) => {
      state.calls.push({ kind: 'find-discharge', organizationId: requestedOrganizationId, admissionId: requestedAdmissionId });
      return requestedOrganizationId === organizationId ? state.existingDischarge : null;
    },
    createDischarge: async (requestedOrganizationId, requestedAuthUserId, data) => {
      state.calls.push({ kind: 'create-discharge', organizationId: requestedOrganizationId, authUserId: requestedAuthUserId, data });
      return dischargeRow(data);
    },
  },
});

mock.module(sourceUrl('src/modules/patient-transfers/patient-transfer.repository.ts'), {
  namedExports: {
    findPatientTransferById: async (requestedOrganizationId, requestedTransferId) => {
      state.calls.push({ kind: 'find-transfer', organizationId: requestedOrganizationId, transferId: requestedTransferId });
      return requestedOrganizationId === organizationId && requestedTransferId === transferId ? state.transfer : null;
    },
    transitionPatientTransfer: async (requestedOrganizationId, requestedAuthUserId, requestedTransferId, status, requestedStaffId, reason) => {
      state.calls.push({ kind: 'transition-transfer', organizationId: requestedOrganizationId, authUserId: requestedAuthUserId, transferId: requestedTransferId, status, staffId: requestedStaffId, reason });
      return { ...state.transfer, status };
    },
  },
});

// Billing decision 3 (discharge with a balance) is tested in the billing specs; here the stay is settled.
mock.module(sourceUrl('src/modules/billing/stay-settlement.ts'), {
  namedExports: { assertDischargeAllowed: async () => undefined },
});
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: {
    resolveActorStaffId: async (requestedOrganizationId, requestedAuthUserId) => {
      state.calls.push({ kind: 'resolve-transfer-actor', organizationId: requestedOrganizationId, authUserId: requestedAuthUserId });
      return requestedOrganizationId === organizationId && requestedAuthUserId === authUserId ? actorStaffId : null;
    },
  },
});

const { createAdmissionService } = await import('../src/modules/admissions/admission.service.ts');
const { createBedAssignmentService } = await import('../src/modules/bed-assignments/bed-assignment.service.ts');
const { createDischargeService } = await import('../src/modules/discharges/discharge.service.ts');
const { updatePatientTransferService } = await import('../src/modules/patient-transfers/patient-transfer.service.ts');

const admissionPayload = (requestedPatientId = patientId) => ({
  encounterId,
  patientId: requestedPatientId,
  admissionType: 'synthetic automated test',
  admissionReason: 'AUTOMATED TEST FIXTURE ONLY',
  admittedAt: '2099-05-06T09:00:00.000Z',
});

const dischargePayload = {
  dischargedAt,
  disposition: 'synthetic test disposition',
  dischargeInstructions: 'AUTOMATED TEST FIXTURE ONLY',
};

test('admission creation scopes the encounter and patient before creating an admitted record', async () => {
  reset();
  const result = await createAdmissionService(organizationId, authUserId, admissionPayload());
  assert.equal(result.status, 'admitted');
  assert.deepEqual(state.calls.find((call) => call.kind === 'find-encounter'), {
    kind: 'find-encounter', encounterId, organizationId,
  });
  assert.equal(state.calls.find((call) => call.kind === 'create-admission').data.patientId, patientId);
});

test('admission creation rejects a patient that does not match the encounter before creating a record', async () => {
  reset();
  await assert.rejects(createAdmissionService(organizationId, authUserId, admissionPayload(otherPatientId)), /does not match the encounter patient/);
  assert.equal(state.calls.some((call) => call.kind === 'create-admission'), false);
});

test('admission creation does not find or create an encounter through another organization scope', async () => {
  reset();
  await assert.rejects(createAdmissionService(otherOrganizationId, authUserId, admissionPayload()), /was not found in this organization/);
  assert.equal(state.calls.some((call) => call.kind === 'create-admission'), false);
});

test('bed placement rejects an admission outside the authenticated organization before checking or creating a placement', async () => {
  reset();
  await assert.rejects(createBedAssignmentService(otherOrganizationId, authUserId, admissionId, { bedId }), /was not found in this organization/);
  assert.equal(state.calls.some((call) => call.kind === 'create-bed-assignment'), false);
});

test('bed placement rejects a bed outside the authenticated organization before creating a placement', async () => {
  reset({ bedInOrganization: false });
  await assert.rejects(createBedAssignmentService(organizationId, authUserId, admissionId, { bedId }), /selected bed was not found in this organization/);
  assert.equal(state.calls.some((call) => call.kind === 'create-bed-assignment'), false);
});

test('discharge rejects non-admitted and already-discharged admissions before creating a second discharge', async (t) => {
  reset({ admission: { ...state.admission, status: 'discharged' } });
  await t.test('non-admitted admission', async () => {
    await assert.rejects(createDischargeService(organizationId, authUserId, admissionId, dischargePayload), /Only an admitted patient can be discharged/);
    assert.equal(state.calls.some((call) => call.kind === 'create-discharge'), false);
  });

  reset({ existingDischarge: { id: dischargeId } });
  await t.test('existing discharge record', async () => {
    await assert.rejects(createDischargeService(organizationId, authUserId, admissionId, dischargePayload), /already has a discharge record/);
    assert.equal(state.calls.some((call) => call.kind === 'create-discharge'), false);
  });
});

test('discharge derives patient and encounter links from the organization-scoped admission', async () => {
  reset();
  const result = await createDischargeService(organizationId, authUserId, admissionId, {
    ...dischargePayload,
    patientId: otherPatientId,
    encounterId: 'a3000000-0000-4000-8000-000000000099',
    organizationId: otherOrganizationId,
  });
  const createCall = state.calls.find((call) => call.kind === 'create-discharge');
  assert.equal(result.patientId, patientId);
  assert.equal(result.encounterId, encounterId);
  assert.deepEqual({
    organizationId: createCall.organizationId,
    authUserId: createCall.authUserId,
    admissionId: createCall.data.admissionId,
    patientId: createCall.data.patientId,
    encounterId: createCall.data.encounterId,
  }, { organizationId, authUserId, admissionId, patientId, encounterId });
});

test('discharge cannot resolve an admission through another organization scope', async () => {
  reset();
  await assert.rejects(createDischargeService(otherOrganizationId, authUserId, admissionId, dischargePayload), /was not found in this organization/);
  assert.equal(state.calls.some((call) => call.kind === 'create-discharge'), false);
});

test('discharge rejects invalid disposition and timestamp before repository calls', async () => {
  reset();
  await assert.rejects(createDischargeService(organizationId, authUserId, admissionId, {
    dischargedAt: 'not-a-date', disposition: '  ',
  }), /Invalid discharge data/);
  assert.equal(state.calls.length, 0);
});

test('transfer acceptance advances only through the valid state transition with the organization-scoped actor', async () => {
  reset();
  const result = await updatePatientTransferService(organizationId, authUserId, transferId, { status: 'accepted' });
  assert.equal(result.status, 'accepted');
  assert.deepEqual(state.calls.find((call) => call.kind === 'transition-transfer'), {
    kind: 'transition-transfer', organizationId, authUserId, transferId, status: 'accepted', staffId: actorStaffId, reason: null,
  });
});

test('invalid transfer transitions and cancellations without a reason do not reach the transition repository', async () => {
  reset();
  await assert.rejects(updatePatientTransferService(organizationId, authUserId, transferId, { status: 'completed' }), /Invalid transfer status transition/);
  assert.equal(state.calls.some((call) => call.kind === 'transition-transfer'), false);

  reset();
  await assert.rejects(updatePatientTransferService(organizationId, authUserId, transferId, { status: 'cancelled', cancellationReason: '  ' }), /cancellation reason is required/);
  assert.equal(state.calls.some((call) => call.kind === 'transition-transfer'), false);
});
