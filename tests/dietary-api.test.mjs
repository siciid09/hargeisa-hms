import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { test } from 'node:test';

const read = async (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

async function filesBelow(directory) {
  const files = [];
  for (const entry of await readdir(new URL(`../${directory}`, import.meta.url), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesBelow(path));
    else files.push(path.split(sep).join('/'));
  }
  return files;
}

test('Dietary API exposes only explicit workflow routes and methods', async () => {
  const expected = {
    'src/app/api/v1/dietary/access-scopes/route.ts': ['GET'],
    'src/app/api/v1/dietary/admissions/route.ts': ['GET'],
    'src/app/api/v1/dietary/catalog/options/route.ts': ['GET'],
    'src/app/api/v1/dietary/catalog/route.ts': ['POST'],
    'src/app/api/v1/dietary/catalog/[catalogId]/route.ts': ['PATCH'],
    'src/app/api/v1/dietary/clarifications/route.ts': ['POST'],
    'src/app/api/v1/dietary/configuration/route.ts': ['POST'],
    'src/app/api/v1/dietary/eligible-wards/route.ts': ['POST'],
    'src/app/api/v1/dietary/eligible-wards/[eligibleWardId]/route.ts': ['PATCH'],
    'src/app/api/v1/dietary/holds/route.ts': ['GET', 'POST'],
    'src/app/api/v1/dietary/holds/[holdId]/release/route.ts': ['POST'],
    'src/app/api/v1/dietary/meal-windows/route.ts': ['POST'],
    'src/app/api/v1/dietary/meal-windows/[mealWindowId]/route.ts': ['PATCH'],
    'src/app/api/v1/dietary/orders/route.ts': ['GET', 'POST'],
    'src/app/api/v1/dietary/orders/[orderId]/actions/[action]/route.ts': ['POST'],
    'src/app/api/v1/dietary/orders/[orderId]/history/route.ts': ['GET'],
    'src/app/api/v1/dietary/queue/route.ts': ['GET'],
    'src/app/api/v1/dietary/services/route.ts': ['GET'],
    'src/app/api/v1/dietary/services/actions/due/[action]/route.ts': ['POST'],
    'src/app/api/v1/dietary/services/actions/prepare/route.ts': ['POST'],
    'src/app/api/v1/dietary/services/[serviceId]/actions/[action]/route.ts': ['POST'],
    'src/app/api/v1/dietary/services/[serviceId]/history/route.ts': ['GET'],
  };
  const routes = (await filesBelow('src/app/api/v1/dietary')).filter((path) => path.endsWith('/route.ts'));
  assert.deepEqual(routes.sort(), Object.keys(expected).sort());
  for (const path of routes) {
    const route = await read(path);
    const methods = [...route.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PATCH|PUT|DELETE)\b/g)].map((match) => match[1]);
    assert.deepEqual(methods.sort(), [...expected[path].sort()], path);
    assert.doesNotMatch(route, /export\s+(?:async\s+)?function\s+(?:PUT|DELETE)\b/);
  }
});

test('Dietary controllers authorize each action against its server-resolved facility and department', async () => {
  const controller = await read('src/modules/dietary/dietary.controller.ts');
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.DIETARY\.READ, \{ facilityId, departmentId \}\)/);
  assert.match(controller, /requireAnyPermission\(req,\s*\[PERMISSIONS\.DIETARY\.READ,\s*PERMISSIONS\.DIETARY\.ORDER_CREATE\]/);
  assert.match(controller, /getDietaryResourceScope\(auth\.organizationId, kind, id\)/);
  assert.match(controller, /PERMISSIONS\.DIETARY\.HOLD_RELEASE/);
  assert.match(controller, /PERMISSIONS\.DIETARY\.SERVICE_ACKNOWLEDGE/);
  assert.match(controller, /PERMISSIONS\.DIETARY\.CLINICAL_REVIEW/);
  assert.match(controller, /The active admission was not found in this facility/);
});

test('Dietary writes derive actors, serialize idempotency, and guard active patient and allergy context', async () => {
  const service = await read('src/modules/dietary/dietary.service.ts');
  assert.match(service, /u\.auth_user_id = \$1 AND u\.status='active'/);
  assert.match(service, /s\.employment_status='active'/);
  assert.match(service, /INSERT INTO hms\.dietary_action_requests[\s\S]*?ON CONFLICT \(organization_id,actor_user_id,operation,idempotency_key\) DO NOTHING/);
  assert.match(service, /request_hash !== hash/);
  assert.match(service, /status !== 'completed'/);
  assert.match(service, /a\.status='admitted' AND a\.discharged_at IS NULL/);
  assert.match(service, /adult_minimum_years/);
  assert.match(service, /Automatic Dietary fulfillment is not enabled for an active ICU stay/);
  assert.match(service, /ward_type \?\? ''\)\.trim\(\)\.toLowerCase\(\) === 'icu'/);
  assert.match(service, /lockedAllergyContext/);
  assert.match(service, /FROM hms\.patients WHERE id=\$1 AND organization_id=\$2 FOR UPDATE/);
  assert.match(service, /ORDER BY lower\(substance_name\),id FOR SHARE/);
  assert.match(service, /The meal references a stale diet order/);
  assert.doesNotMatch(service, /body\.(?:actorId|actorUserId|actorStaffId|organizationId)\b/);
});

test('Dietary holds, reviews, and meal records use explicit versioned transitions', async () => {
  const service = await read('src/modules/dietary/dietary.service.ts');
  const migration = await read('database/migrations/20261004_dietary_nutrition_workflow.sql');
  const workspace = await read('src/components/modules/dietary/dietary-workspace.tsx');
  assert.match(service, /if\(action==='resume'\)[\s\S]*?ensureServiceSafety/);
  assert.match(service, /if\(action==='resume'\)[\s\S]*?The held meal cannot resume into its previous state/);
  assert.match(service, /clarifyDietaryService[\s\S]*?data\.result==='hold'/);
  assert.doesNotMatch(service, /data\.result==='clarified'[\s\S]{0,300}UPDATE hms\.dietary_meal_services SET service_state=/);
  assert.match(migration, /CREATE TRIGGER dietary_order_versions_append_only/);
  assert.match(migration, /CREATE TRIGGER dietary_service_reviews_append_only/);
  assert.match(migration, /CREATE TRIGGER dietary_service_events_append_only/);
  assert.match(migration, /CREATE TRIGGER dietary_meal_services_transition_guard/);
  assert.match(workspace, /Resume after review and release/);
  assert.match(workspace, /Record Nursing handoff/);
  assert.match(workspace, /Correct service record/);
  assert.doesNotMatch(workspace, /consumption|calorie score|nutrition assessment/i);
});

test('Dietary is not exposed through another legacy generic write route', async () => {
  const paths = await filesBelow('src/app/api/v1');
  const dietaryReferences = [];
  for (const path of paths.filter((candidate) => candidate.endsWith('/route.ts') && !candidate.includes('/dietary/'))) {
    if (/dietary/i.test(await read(path))) dietaryReferences.push(path);
  }
  assert.deepEqual(dietaryReferences, []);
});
