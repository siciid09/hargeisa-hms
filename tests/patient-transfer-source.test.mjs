import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  filterTransferDestinationBeds,
  filterTransferDestinationDepartments,
  filterTransferDestinationLocations,
  resolveTransferDestinationFacilityId,
  resolveTransferSourceDepartmentId,
} from '../src/components/modules/patient-transfer-source.ts';

const departmentId = 'department-emergency';
const encounterFacilityId = 'facility-test-main';
const currentBedFacilityId = 'facility-main';

test('transfer source omits an encounter department that belongs to a different current-bed facility', () => {
  assert.equal(resolveTransferSourceDepartmentId(departmentId, currentBedFacilityId, [
    { id: departmentId, facilityId: encounterFacilityId },
  ]), null);
});

test('transfer source retains the encounter department when it belongs to the source facility', () => {
  assert.equal(resolveTransferSourceDepartmentId(departmentId, encounterFacilityId, [
    { id: departmentId, facilityId: encounterFacilityId },
  ]), departmentId);
});

test('transfer source omits a department when its facility relationship cannot be confirmed', () => {
  assert.equal(resolveTransferSourceDepartmentId(departmentId, currentBedFacilityId, []), null);
});

const otherFacilityId = 'facility-main';
const emergencyLocationId = 'location-emergency';
const nurseLocationId = 'location-nurse';
const departments = [
  { id: 'department-emergency', facilityId: encounterFacilityId },
  { id: 'department-nurse', facilityId: otherFacilityId },
];
const locations = [
  { id: emergencyLocationId, facilityId: encounterFacilityId, departmentId: 'department-emergency' },
  { id: nurseLocationId, facilityId: otherFacilityId, departmentId: 'department-nurse' },
  { id: 'location-shared', facilityId: encounterFacilityId, departmentId: null },
];
const beds = [
  { id: 'bed-emergency', facilityId: encounterFacilityId, effectiveLocationId: emergencyLocationId },
  { id: 'bed-nurse', facilityId: otherFacilityId, effectiveLocationId: nurseLocationId },
  { id: 'bed-shared', facilityId: encounterFacilityId, locationId: 'location-shared' },
  { id: 'bed-unlocated', facilityId: encounterFacilityId, locationId: null },
];

test('destination facility defaults to the source facility used by the request', () => {
  assert.equal(resolveTransferDestinationFacilityId('', encounterFacilityId), encounterFacilityId);
  assert.equal(resolveTransferDestinationFacilityId(otherFacilityId, encounterFacilityId), otherFacilityId);
  assert.equal(resolveTransferDestinationFacilityId('', null), null);
});

test('destination departments exclude a department from another facility, including when facility falls back to source', () => {
  assert.deepEqual(filterTransferDestinationDepartments(departments, encounterFacilityId), [departments[0]]);
  assert.deepEqual(filterTransferDestinationDepartments(departments, otherFacilityId), [departments[1]]);
  assert.deepEqual(filterTransferDestinationDepartments(departments, null), []);
});

test('destination locations match facility and selected department while retaining unassigned locations', () => {
  assert.deepEqual(filterTransferDestinationLocations(locations, encounterFacilityId, 'department-emergency'), [locations[0], locations[2]]);
  assert.deepEqual(filterTransferDestinationLocations(locations, otherFacilityId, 'department-emergency'), []);
});

test('destination beds match facility and selected location, using the effective ward location when needed', () => {
  assert.deepEqual(filterTransferDestinationBeds(beds, encounterFacilityId, '', emergencyLocationId, locations), [beds[0]]);
  assert.deepEqual(filterTransferDestinationBeds(beds, otherFacilityId, '', emergencyLocationId, locations), []);
});

test('destination beds exclude department locations from another department and retain unassigned or unlocated beds', () => {
  assert.deepEqual(
    filterTransferDestinationBeds(beds, encounterFacilityId, 'department-emergency', '', locations),
    [beds[0], beds[2], beds[3]],
  );
  assert.deepEqual(filterTransferDestinationBeds(beds, otherFacilityId, 'department-emergency', '', locations), []);
});
