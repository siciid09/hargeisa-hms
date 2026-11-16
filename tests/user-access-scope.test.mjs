import assert from 'node:assert/strict';
import test from 'node:test';
import { describeUserRoleAssignmentScope } from '../src/modules/users/user-access-scope.ts';

const organization = {
  activeOrganizationId: 'org-a',
  activeOrganizationName: 'Hargeisa Group Hospital',
};

test('describes an organization-wide organization role without implying more scope', () => {
  assert.deepEqual(describeUserRoleAssignmentScope({
    ...organization,
    roleOrganizationId: 'org-a',
    facilityId: null,
    departmentId: null,
  }), {
    organization: 'Role organization: Hargeisa Group Hospital (org-a)',
    facility: 'All facilities',
    department: 'All departments',
  });
});

test('shows facility and department identifiers for a scoped assignment', () => {
  assert.deepEqual(describeUserRoleAssignmentScope({
    ...organization,
    roleOrganizationId: 'org-a',
    facilityId: 'facility-a',
    departmentId: 'department-a',
  }), {
    organization: 'Role organization: Hargeisa Group Hospital (org-a)',
    facility: 'ID facility-a',
    department: 'ID department-a',
  });
});

test('distinguishes global role ownership from the active organization assignment scope', () => {
  assert.deepEqual(describeUserRoleAssignmentScope({
    ...organization,
    roleOrganizationId: null,
    facilityId: 'facility-a',
    departmentId: null,
  }), {
    organization: 'Role organization: global role (used in Hargeisa Group Hospital)',
    facility: 'ID facility-a',
    department: 'All departments in assigned facility',
  });
});

test('does not invent organization scope when role metadata is unavailable', () => {
  assert.deepEqual(describeUserRoleAssignmentScope({
    ...organization,
    roleOrganizationId: undefined,
    facilityId: null,
    departmentId: 'department-a',
  }), {
    organization: 'Role organization: unavailable',
    facility: 'All facilities',
    department: 'ID department-a',
  });
});
