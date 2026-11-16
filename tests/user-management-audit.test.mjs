import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const source = (path) => readFile(new URL(path, root), 'utf8');

test('the four mutation handlers preserve the authenticated actor and organization context', async () => {
  const controller = await source('src/modules/users/user.controller.ts');
  const create = controller.slice(controller.indexOf('export async function createAppUserHandler'), controller.indexOf('export async function searchAppUsersHandler'));
  const update = controller.slice(controller.indexOf('export async function updateAppUserHandler'), controller.indexOf('export async function getStaffUserHandler'));
  const link = controller.slice(controller.indexOf('export async function linkStaffUserHandler'), controller.indexOf('export async function unlinkStaffUserHandler'));
  const unlink = controller.slice(controller.indexOf('export async function unlinkStaffUserHandler'));

  for (const handler of [create, update, link, unlink]) {
    assert.match(handler, /const auth\s*=\s*await requirePermission/);
  }
  assert.match(create, /createAppUserService\(\s*body,\s*\{ userId: auth\.userId, organizationId: auth\.organizationId \}/);
  assert.match(update, /updateAppUserService\(\s*\{ userId: auth\.userId, organizationId: auth\.organizationId \},/);
  assert.match(link, /linkUserToStaffService\(\s*\{ userId: auth\.userId, organizationId: auth\.organizationId \},/);
  assert.match(unlink, /unlinkUserFromStaffService\(\s*\{ userId: auth\.userId, organizationId: auth\.organizationId \},/);
  for (const handler of [create, update, link, unlink]) {
    assert.ok(handler.indexOf('await requirePermission') < handler.indexOf('service.'));
  }
});

test('user creation and changed user updates write minimal audits inside their mutation transactions', async () => {
  const repository = await source('src/modules/users/user.repository.ts');
  const create = repository.slice(repository.indexOf('export async function createAppUser('), repository.indexOf('export async function findAppUserByIdForOrganization('));
  const update = repository.slice(repository.indexOf('export async function updateAppUserForOrganization('), repository.indexOf('export async function findStaffForOrganization('));

  assert.match(create, /return transaction\(async \(client: PoolClient\)/);
  assert.match(create, /await client\.query<AppUserRow>\(sql, values\)/);
  assert.match(create, /await writeAuditEvent\(client,[\s\S]*action: 'user\.created'[\s\S]*entityType: 'app_user'[\s\S]*entityId: user\.id/);
  const createAudit = create.match(/await writeAuditEvent\(client,\s*\{([\s\S]*?)\n\s*\}\);/)?.[1] ?? '';
  assert.doesNotMatch(createAudit, /newValues:|oldValues:|email:|phone:|username:/);
  assert.ok(create.indexOf('await client.query<AppUserRow>(sql, values)') < create.indexOf('await writeAuditEvent(client'));

  assert.match(update, /return transaction\(async \(client: PoolClient\)/);
  assert.match(update, /s\.organization_id = \$2/);
  assert.match(update, /FOR UPDATE OF u/);
  assert.match(update, /IS DISTINCT FROM/);
  assert.match(update, /if \(!updated\) \{[\s\S]*await client\.query<AppUserRow>\(selectSql, \[userId, context\.organizationId\]\)[\s\S]*return currentResult\.rows\[0\] \?\? null/);
  assert.match(update, /await writeAuditEvent\(client,[\s\S]*action: 'user\.updated'[\s\S]*entityId: updated\.id[\s\S]*changedFields: changedFields\.filter\(\(field\) => SAFE_USER_AUDIT_FIELDS\.has\(field\)\)/);
  assert.match(repository, /SAFE_USER_AUDIT_FIELDS = new Set\(\['status', 'locale'\]\)/);
  assert.ok(update.indexOf('const result = await client.query<AppUserRow>(updateSql, values)') < update.indexOf('await writeAuditEvent(client'));
  assert.doesNotMatch(update, /newValues:\s*\{[^}]*data\./);
});

test('link audit is written only after a real organization-scoped link transition', async () => {
  const repository = await source('src/modules/users/user.repository.ts');
  const link = repository.slice(repository.indexOf('export async function linkUserToStaff('), repository.indexOf('export async function unlinkUserFromStaff('));

  assert.match(link, /return transaction\(async \(client: PoolClient\)/);
  assert.match(link, /organization_id = \$2[\s\S]*FOR UPDATE/);
  assert.match(link, /if \(staff\.user_id === appUserId\) \{\s*return appUser;/);
  assert.ok(link.indexOf('if (staff.user_id === appUserId)') < link.indexOf("action: 'staff.user_linked'"));
  assert.ok(link.indexOf('if (!updateResult.rows[0])') < link.indexOf("action: 'staff.user_linked'"));
  assert.match(link, /await writeAuditEvent\(client,[\s\S]*action: 'staff\.user_linked'[\s\S]*entityType: 'staff'[\s\S]*entityId: staffId[\s\S]*newValues: \{ linkState: 'linked' \}/);
  assert.doesNotMatch(link, /newValues:\s*\{[^}]*appUserId/);
});

test('unlink audit is written only after a real organization-scoped unlink transition', async () => {
  const repository = await source('src/modules/users/user.repository.ts');
  const unlink = repository.slice(repository.indexOf('export async function unlinkUserFromStaff('), repository.indexOf('export async function searchOrganizationUserAccess('));

  assert.match(unlink, /return transaction\(async \(client: PoolClient\)/);
  assert.match(unlink, /WHERE id = \$1 AND organization_id = \$2\s+FOR UPDATE/);
  assert.match(unlink, /if \(staff\.user_id === null\) return true/);
  assert.match(unlink, /user_id IS NOT NULL/);
  assert.ok(unlink.indexOf('if (!result.rows[0])') < unlink.indexOf("action: 'staff.user_unlinked'"));
  assert.match(unlink, /await writeAuditEvent\(client,[\s\S]*action: 'staff\.user_unlinked'[\s\S]*entityType: 'staff'[\s\S]*entityId: staffId[\s\S]*oldValues: \{ linkState: 'linked' \}[\s\S]*newValues: \{ linkState: 'unlinked' \}/);
});

test('audit values contain field names or link state, never user data values', async () => {
  const repository = await source('src/modules/users/user.repository.ts');
  const auditEvents = [...repository.matchAll(/await writeAuditEvent\(client,\s*\{([\s\S]*?)\n\s*\}\);/g)].map((match) => match[1]);
  assert.equal(auditEvents.length, 4);
  for (const event of auditEvents) {
    assert.doesNotMatch(event, /oldValues:\s*\{[^}]*email|newValues:\s*\{[^}]*email/);
    assert.doesNotMatch(event, /oldValues:\s*\{[^}]*phone|newValues:\s*\{[^}]*phone/);
    assert.doesNotMatch(event, /oldValues:\s*\{[^}]*username|newValues:\s*\{[^}]*username/);
    assert.doesNotMatch(event, /oldValues:\s*\{[^}]*metadata|newValues:\s*\{[^}]*metadata/);
    assert.doesNotMatch(event, /data\.[A-Za-z]+|body\.[A-Za-z]+/);
  }
  assert.match(auditEvents[1], /changedFields: changedFields\.filter/);
  assert.match(auditEvents[2], /newValues: \{ linkState: 'linked' \}/);
  assert.match(auditEvents[3], /linkState: 'unlinked'/);
});

test('the shared transaction helper rolls back when a mutation or audit write throws', async () => {
  const database = await source('src/lib/database.ts');
  const transaction = database.slice(database.indexOf('export async function transaction<'));
  assert.match(transaction, /await client\.query\('BEGIN'\)/);
  assert.match(transaction, /const result = await callback\(client\)/);
  assert.match(transaction, /await client\.query\('COMMIT'\)/);
  assert.match(transaction, /catch \(error: unknown\)[\s\S]*await client\.query\('ROLLBACK'\)[\s\S]*throw error/);
});
