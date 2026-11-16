import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationId = 'a1000000-0000-4000-8000-000000000001';
const authUserId = 'a2000000-0000-4000-8000-000000000001';
const encounterId = 'a3000000-0000-4000-8000-000000000001';
const patientId = 'a4000000-0000-4000-8000-000000000001';
const sourceFacilityId = 'a5000000-0000-4000-8000-000000000001';
const destinationFacilityId = 'a5000000-0000-4000-8000-000000000002';
const sourceDepartmentId = 'a6000000-0000-4000-8000-000000000001';
const destinationDepartmentId = 'a6000000-0000-4000-8000-000000000002';
const destinationLocationId = 'a7000000-0000-4000-8000-000000000001';
const destinationBedId = 'a8000000-0000-4000-8000-000000000001';
const actorStaffId = 'a9000000-0000-4000-8000-000000000001';

const state = { calls: [], createCalls: [] };

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

function reset() {
  state.calls = [];
  state.createCalls = [];
}

function transferRow(data) {
  return {
    id: 'ab000000-0000-4000-8000-000000000001',
    facility_id: data.facilityId,
    patient_id: data.patientId,
    encounter_id: data.encounterId,
    admission_id: data.admissionId,
    transfer_number: data.transferNumber,
    transfer_type: data.transferType,
    priority: data.priority,
    from_facility_id: data.fromFacilityId,
    to_facility_id: data.toFacilityId,
    from_department_id: data.fromDepartmentId,
    to_department_id: data.toDepartmentId,
    from_location_id: data.fromLocationId,
    to_location_id: data.toLocationId,
    from_bed_id: data.fromBedId,
    to_bed_id: data.toBedId,
    requested_by_staff_id: data.requestedByStaffId,
    requested_at: '2026-10-16T08:00:00.000Z',
    reason: data.reason,
    clinical_summary: data.clinicalSummary,
    transport_requirements: data.transportRequirements,
    status: data.status,
    accepted_by_staff_id: null,
    accepted_at: null,
    departed_at: null,
    arrived_at: null,
    completed_at: null,
    cancelled_at: null,
    cancellation_reason: null,
    external_destination_name: data.externalDestinationName,
    metadata: data.metadata,
    created_at: '2026-10-16T08:00:00.000Z',
    updated_at: '2026-10-16T08:00:00.000Z',
  };
}

mock.module(sourceUrl('src/modules/patient-transfers/patient-transfer.repository.ts'), {
  namedExports: {
    findEncounterScope: async (requestedEncounterId, requestedOrganizationId) => {
      state.calls.push({ kind: 'encounter', encounterId: requestedEncounterId, organizationId: requestedOrganizationId });
      return requestedEncounterId === encounterId && requestedOrganizationId === organizationId
        ? { id: encounterId, patient_id: patientId, facility_id: sourceFacilityId }
        : null;
    },
    facilityBelongsToOrganization: async (facilityId, requestedOrganizationId) => {
      state.calls.push({ kind: 'facility', facilityId, organizationId: requestedOrganizationId });
      return requestedOrganizationId === organizationId
        && [sourceFacilityId, destinationFacilityId].includes(facilityId);
    },
    departmentBelongsToFacility: async (departmentId, facilityId) => {
      state.calls.push({ kind: 'department', departmentId, facilityId });
      return (departmentId === sourceDepartmentId && facilityId === sourceFacilityId)
        || (departmentId === destinationDepartmentId && facilityId === destinationFacilityId);
    },
    locationBelongsToFacility: async (locationId, facilityId) => {
      state.calls.push({ kind: 'location', locationId, facilityId });
      return locationId === destinationLocationId && facilityId === destinationFacilityId;
    },
    bedBelongsToFacility: async (bedId, facilityId) => {
      state.calls.push({ kind: 'bed', bedId, facilityId });
      return bedId === destinationBedId && facilityId === destinationFacilityId;
    },
    staffBelongsToOrganization: async (staffId, requestedOrganizationId) => (
      staffId === actorStaffId && requestedOrganizationId === organizationId
    ),
    createPatientTransfer: async (requestedOrganizationId, requestedAuthUserId, data) => {
      state.createCalls.push({ organizationId: requestedOrganizationId, authUserId: requestedAuthUserId, data });
      return transferRow(data);
    },
  },
});

mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: {
    resolveActorStaffId: async (requestedOrganizationId, requestedAuthUserId) => {
      state.calls.push({ kind: 'actor', organizationId: requestedOrganizationId, authUserId: requestedAuthUserId });
      return requestedOrganizationId === organizationId && requestedAuthUserId === authUserId
        ? actorStaffId
        : null;
    },
  },
});

const { createPatientTransferService } = await import('../src/modules/patient-transfers/patient-transfer.service.ts');

function payload(overrides = {}) {
  return {
    facilityId: sourceFacilityId,
    patientId,
    encounterId,
    transferNumber: 'TR-SYNTHETIC-0001',
    transferType: 'interfacility',
    fromFacilityId: sourceFacilityId,
    toFacilityId: destinationFacilityId,
    fromDepartmentId: sourceDepartmentId,
    toDepartmentId: destinationDepartmentId,
    toLocationId: destinationLocationId,
    toBedId: destinationBedId,
    reason: 'Synthetic destination validation test',
    ...overrides,
  };
}

test('transfer creation validates and preserves a destination facility hierarchy matching its department, location, and bed', async () => {
  reset();

  const transfer = await createPatientTransferService(
    organizationId,
    authUserId,
    encounterId,
    payload(),
  );

  assert.equal(transfer.toFacilityId, destinationFacilityId);
  assert.equal(transfer.toDepartmentId, destinationDepartmentId);
  assert.equal(transfer.toLocationId, destinationLocationId);
  assert.equal(transfer.toBedId, destinationBedId);
  assert.deepEqual(state.createCalls.map(({ organizationId: orgId, authUserId: userId }) => ({
    organizationId: orgId,
    authUserId: userId,
  })), [{ organizationId, authUserId }]);
  assert.ok(state.calls.some((call) => call.kind === 'department'
    && call.departmentId === destinationDepartmentId
    && call.facilityId === destinationFacilityId));
  assert.ok(state.calls.some((call) => call.kind === 'facility'
    && call.facilityId === destinationFacilityId
    && call.organizationId === organizationId));
  assert.ok(state.calls.some((call) => call.kind === 'location'
    && call.locationId === destinationLocationId
    && call.facilityId === destinationFacilityId));
  assert.ok(state.calls.some((call) => call.kind === 'bed'
    && call.bedId === destinationBedId
    && call.facilityId === destinationFacilityId));
});

test('transfer creation rejects a destination department from another facility before creating the transfer', async () => {
  reset();

  await assert.rejects(
    createPatientTransferService(
      organizationId,
      authUserId,
      encounterId,
      payload({ toDepartmentId: sourceDepartmentId }),
    ),
    /To department does not belong to the selected facility/,
  );

  assert.equal(state.createCalls.length, 0);
  assert.ok(state.calls.some((call) => call.kind === 'department'
    && call.departmentId === sourceDepartmentId
    && call.facilityId === destinationFacilityId));
  assert.equal(state.calls.some((call) => call.kind === 'location' || call.kind === 'bed'), false);
});
