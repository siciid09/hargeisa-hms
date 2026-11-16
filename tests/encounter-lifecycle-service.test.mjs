import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationId = 'a1000000-0000-4000-8000-000000000001';
const encounterId = 'a3000000-0000-4000-8000-000000000001';

const state = {
  encounter: null,
  updateCalls: [],
};

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

function encounterRow(overrides = {}) {
  return {
    id: encounterId,
    facility_id: 'a8000000-0000-4000-8000-000000000001',
    patient_id: 'a4000000-0000-4000-8000-000000000001',
    appointment_id: null,
    encounter_number: 'ENC-SYNTHETIC-0001',
    encounter_type: 'outpatient',
    service_type: null,
    department_id: null,
    location_id: null,
    attending_staff_id: null,
    status: 'in_progress',
    priority: null,
    reason_for_visit: null,
    started_at: '2020-05-06T09:00:00.000Z',
    ended_at: null,
    discharge_disposition: null,
    created_by: null,
    metadata: {},
    created_at: '2099-05-06T08:00:00.000Z',
    updated_at: '2099-05-06T09:00:00.000Z',
    ...overrides,
  };
}

function reset(encounter = encounterRow()) {
  state.encounter = encounter;
  state.updateCalls = [];
}

mock.module(sourceUrl('src/modules/encounters/encounter.repository.ts'), {
  namedExports: {
    findEncounterById: async (requestedEncounterId, requestedOrganizationId) => (
      requestedEncounterId === encounterId && requestedOrganizationId === organizationId
        ? state.encounter
        : null
    ),
    facilityBelongsToOrganization: async () => true,
    patientBelongsToOrganization: async () => true,
    departmentBelongsToFacility: async () => true,
    locationBelongsToFacility: async () => true,
    staffBelongsToOrganization: async () => true,
    appointmentMatchesOrganizationAndPatient: async () => true,
    appointmentMatchesFacility: async () => true,
    updateEncounter: async (requestedEncounterId, requestedOrganizationId, data) => {
      state.updateCalls.push({
        encounterId: requestedEncounterId,
        organizationId: requestedOrganizationId,
        data,
      });
      state.encounter = encounterRow({
        ...state.encounter,
        status: data.status ?? state.encounter.status,
        started_at: data.startedAt ?? state.encounter.started_at,
        ended_at: data.endedAt ?? state.encounter.ended_at,
      });
      return state.encounter;
    },
  },
});

const { updateEncounterService } = await import('../src/modules/encounters/encounter.service.ts');

test('completing an in-progress encounter supplies and persists the missing end timestamp', async () => {
  reset(encounterRow());

  const completed = await updateEncounterService(
    organizationId,
    encounterId,
    { status: 'completed' },
  );

  assert.equal(state.updateCalls.length, 1);
  const update = state.updateCalls[0];
  assert.equal(update.encounterId, encounterId);
  assert.equal(update.organizationId, organizationId);
  assert.equal(update.data.status, 'completed');
  assert.equal(update.data.startedAt, undefined, 'the existing start time is retained');
  assert.equal(typeof update.data.endedAt, 'string');
  assert.equal(new Date(update.data.endedAt).toISOString(), update.data.endedAt);
  assert.ok(Date.parse(update.data.endedAt) >= Date.parse('2020-05-06T09:00:00.000Z'));
  assert.equal(completed.status, 'completed');
  assert.equal(completed.startedAt, '2020-05-06T09:00:00.000Z');
  assert.equal(completed.endedAt, update.data.endedAt);
});

test('a terminal encounter cannot be reopened and the repository is not updated', async () => {
  reset(encounterRow({
    status: 'completed',
    ended_at: '2099-05-06T10:00:00.000Z',
  }));

  await assert.rejects(
    updateEncounterService(organizationId, encounterId, { status: 'in_progress' }),
    /Invalid encounter status transition from 'completed' to 'in_progress'/,
  );
  assert.equal(state.updateCalls.length, 0);
});
