import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import {
  arePermissionsAssignableToOrganizationRole,
  isPermissionAssignableToOrganizationRole,
} from '../src/modules/rbac/global-permission-policy.ts';

const route = readFileSync('src/app/api/v1/permissions/route.ts', 'utf8');
const rolePermissionsRoute = readFileSync('src/app/api/v1/roles/[roleId]/permissions/route.ts', 'utf8');
const controller = readFileSync('src/modules/rbac/rbac.controller.ts', 'utf8');
const service = readFileSync('src/modules/rbac/rbac.service.ts', 'utf8');
const repository = readFileSync('src/modules/rbac/rbac.repository.ts', 'utf8');
const canonicalCodes = readFileSync('src/lib/permission-codes.ts', 'utf8');

function section(source, start, end) {
  const startIndex = source.indexOf(start);
  assert.notEqual(startIndex, -1, `missing source section: ${start}`);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert.notEqual(endIndex, -1, `missing source section boundary: ${end}`);
  return source.slice(startIndex, endIndex);
}

test('tenant role policy allows approved catalog entries and blocks catalog write codes', () => {
  assert.equal(isPermissionAssignableToOrganizationRole('permissions.read'), true);
  assert.equal(isPermissionAssignableToOrganizationRole('patients.read'), true);
  assert.equal(isPermissionAssignableToOrganizationRole('permissions.create'), false);
  assert.equal(isPermissionAssignableToOrganizationRole('permissions.update'), false);
  assert.equal(isPermissionAssignableToOrganizationRole('permissions.delete'), false);
  assert.equal(arePermissionsAssignableToOrganizationRole(['patients.read', 'lab_orders.create']), true);
  assert.equal(arePermissionsAssignableToOrganizationRole(['patients.read', 'permissions.update']), false);
});

test('permission catalog reads remain available through the authorized GET route', () => {
  assert.match(route, /export async function GET[\s\S]*searchPermissionsHandler\(req\)/);
  const readHandler = section(controller, 'export async function searchPermissionsHandler', 'export async function getPermissionHandler');
  assert.match(readHandler, /requirePermission\([\s\S]*PERMISSIONS\.PERMISSIONS\.READ/);
  assert.match(readHandler, /service\.searchPermissionsService/);
});

test('tenant POST remains routed but the service denies global catalog creation', () => {
  assert.match(route, /export async function POST[\s\S]*createPermissionHandler\(req\)/);
  const createService = section(service, 'export async function createPermissionService', 'export async function getPermissionService');
  assert.match(createService, /throw new ForbiddenError\([\s\S]*deployment-managed/);
  assert.doesNotMatch(createService, /repository\.createPermission/);
  assert.doesNotMatch(repository, /export async function createPermission\s*\(/);
});

test('no PATCH route is introduced and the global update service is denied', () => {
  assert.equal(existsSync('src/app/api/v1/permissions/[permissionId]/route.ts'), false);
  const updateService = section(service, 'export async function updatePermissionService', 'export async function assignPermissionService');
  assert.match(updateService, /throw new ForbiddenError\([\s\S]*deployment-managed/);
  assert.doesNotMatch(updateService, /repository\.updatePermission/);
  assert.doesNotMatch(repository, /export async function updatePermission\s*\(/);
});

test('individual assignment rejects catalog write permissions before grant or audit writes', () => {
  const assign = section(repository, 'export async function assignPermissionToRole', 'export async function getRolePermissions');
  const policyCheck = assign.indexOf('isPermissionAssignableToOrganizationRole(permission.rows[0].code)');
  const grantWrite = assign.indexOf('INSERT INTO hms.role_permissions');
  const auditWrite = assign.indexOf('INSERT INTO hms.audit_logs');
  assert.notEqual(policyCheck, -1);
  assert.ok(grantWrite > policyCheck);
  assert.ok(auditWrite > policyCheck);
  assert.match(assign, /WHERE id = \$1 AND \(organization_id = \$2 OR organization_id IS NULL\)/);
  assert.match(assign, /FROM hms\.permissions WHERE id = \$1 FOR SHARE/);
  assert.match(assign, /GLOBAL_CATALOG_PERMISSION_FORBIDDEN/);
});

test('complete replacement rejects catalog write permissions before deleting, granting, or auditing', () => {
  const replace = section(repository, 'export async function replaceRolePermissions', 'export async function removePermissionFromRole');
  const policyCheck = replace.indexOf('arePermissionsAssignableToOrganizationRole(catalog.rows.map((row) => row.code))');
  assert.notEqual(policyCheck, -1);
  for (const write of [
    replace.indexOf('DELETE FROM hms.role_permissions'),
    replace.indexOf('INSERT INTO hms.role_permissions'),
    replace.indexOf('INSERT INTO hms.audit_logs'),
  ]) {
    assert.ok(write > policyCheck, 'catalog guard must precede every role-permission or audit mutation');
  }
  assert.match(replace, /WHERE id = \$1 AND \(organization_id = \$2 OR organization_id IS NULL\)/);
  assert.match(replace, /FROM hms\.permissions WHERE id = ANY\(\$1::uuid\[\]\) FOR SHARE/);
  assert.match(replace, /GLOBAL_CATALOG_PERMISSION_FORBIDDEN/);
});

test('catalog-management codes match canonical permission constants', () => {
  for (const code of ['permissions.create', 'permissions.update', 'permissions.delete']) {
    assert.ok(canonicalCodes.includes(`'${code}'`), `missing canonical permission code ${code}`);
  }
  assert.match(rolePermissionsRoute, /POST[\s\S]*assignPermissionHandler[\s\S]*PUT[\s\S]*updateRolePermissionsHandler/);
});
