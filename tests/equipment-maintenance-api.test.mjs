import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const source = async (path) => readFile(new URL(path, root), 'utf8');

test('existing Equipment and Asset Maintenance routes delegate all writes to the workflow service', async () => {
  const [assetRoute, maintenanceRoute, assetActions, workActions] = await Promise.all([
    source('src/modules/assets/asset.controller.ts'),
    source('src/modules/asset-maintenance/asset-maintenance.controller.ts'),
    source('src/app/api/v1/assets/[assetId]/actions/[action]/route.ts'),
    source('src/app/api/v1/asset-maintenance/[assetMaintenanceId]/actions/[action]/route.ts'),
  ]);
  assert.match(assetRoute, /registerEquipment\(auth/);
  assert.match(assetRoute, /updateEquipment\(auth/);
  assert.match(assetRoute, /equipmentAction\(auth/);
  assert.match(maintenanceRoute, /createWorkOrder\(auth/);
  assert.match(maintenanceRoute, /updateWorkOrder\(auth/);
  assert.match(maintenanceRoute, /workOrderAction\(auth/);
  assert.match(assetActions, /equipmentActionHandler/);
  assert.match(workActions, /assetMaintenanceActionHandler/);
  assert.doesNotMatch(assetRoute, /actorId|userId\s*:/);
  assert.doesNotMatch(maintenanceRoute, /actorId|userId\s*:/);
});

test('workflow service scopes rows to the authenticated organization and derives its actor from auth context', async () => {
  const service = await source('src/modules/equipment-maintenance/equipment-maintenance.service.ts');
  assert.match(service, /u\.auth_user_id=\$1::uuid AND s\.organization_id=\$2::uuid/);
  assert.match(service, /writeAuditEvent\(client, \{ organizationId: context\.organizationId, authUserId: context\.userId/);
  assert.match(service, /WHERE id=\$1::uuid AND organization_id=\$2::uuid/);
  assert.match(service, /am\.organization_id=\$1::uuid/);
  assert.match(service, /FOR UPDATE/);
  assert.match(service, /version\+1/);
  assert.match(service, /Number\(before\.version\)!==data\.expectedVersion/);
  assert.match(service, /exactly one same-organization staff mapping/);
  assert.match(service, /assigned technician cannot verify their own completed work/i);
});

test('idempotency looks up an existing key and hash before executing preparation or lifecycle work', async () => {
  const service = await source('src/modules/equipment-maintenance/equipment-maintenance.service.ts');
  const lookup = service.indexOf('SELECT id,request_hash,request_status,response_json,created_by_user_id FROM hms.equipment_action_requests');
  const replay = service.indexOf('return previous.response_json;', lookup);
  const execute = service.indexOf('const result = await work(inserted.rows[0].id);', lookup);
  assert.ok(lookup >= 0 && replay > lookup && execute > replay);
  assert.match(service, /Idempotency-Key was already used with a different request/);
  assert.match(service, /Idempotency-Key belongs to a different authenticated staff member/);
  assert.match(service, /request_status='completed',response_json=/);
});

test('return to service is bound to the latest successful verification and preserves its reference in audit', async () => {
  const service = await source('src/modules/equipment-maintenance/equipment-maintenance.service.ts');
  assert.match(service, /if\(!data\.verificationId\)throw new ValidationError/);
  assert.match(service, /v\.id=\$1::uuid[\s\S]*v\.decision='verified'[\s\S]*NOT EXISTS/);
  assert.match(service, /verificationId:data\.verificationId/);
  assert.match(service, /latest_verification_decision/);
});

test('technician assignments and verification decisions use append-only history relations', async () => {
  const [service, migration] = await Promise.all([
    source('src/modules/equipment-maintenance/equipment-maintenance.service.ts'),
    source('database/migrations/20261006_equipment_maintenance_verification_rework.sql'),
  ]);
  assert.match(service, /INSERT INTO hms\.asset_maintenance_assignment_history/);
  assert.match(service, /INSERT INTO hms\.asset_maintenance_verifications/);
  assert.match(service, /action==='assign'/);
  assert.match(service, /action!=='assign'&&data\.assignedTechnicianStaffId!==undefined/);
  assert.match(migration, /CREATE TABLE hms\.asset_maintenance_assignment_history/);
  assert.match(migration, /CREATE TABLE hms\.asset_maintenance_verifications/);
  assert.match(migration, /BEFORE UPDATE OR DELETE ON hms\.asset_maintenance_assignment_history/);
  assert.match(migration, /BEFORE UPDATE OR DELETE ON hms\.asset_maintenance_verifications/);
  assert.match(migration, /'returned_for_rework'/);
});

test('asset filters and facility dashboard summaries are server-derived', async () => {
  const [service, validation, ui] = await Promise.all([
    source('src/modules/equipment-maintenance/equipment-maintenance.service.ts'),
    source('src/modules/equipment-maintenance/equipment-maintenance.validation.ts'),
    source('src/components/modules/equipment-maintenance/equipment-workspace.tsx'),
  ]);
  assert.match(validation, /assetType: z\.string\(\)/);
  assert.match(validation, /criticality: z\.string\(\)/);
  assert.match(validation, /locationId: z\.uuid\(\)\.optional\(\)/);
  assert.match(service, /count\(\*\) FILTER \(WHERE lifecycle_status='in_service'\)/);
  assert.match(service, /return_service_pending/);
  assert.match(service, /o\.due_at<now\(\)/);
  assert.match(ui, /Facility summary/);
  assert.match(ui, /Equipment type filter/);
  assert.match(ui, /Criticality filter/);
  assert.match(ui, /Location filter/);
});

test('PM and inspection configuration stay visibly unconfigured until locally configured', async () => {
  const [service, ui] = await Promise.all([
    source('src/modules/equipment-maintenance/equipment-maintenance.service.ts'),
    source('src/components/modules/equipment-maintenance/equipment-workspace.tsx'),
  ]);
  assert.match(service, /NOT_CONFIGURED/);
  assert.match(ui, /NOT_CONFIGURED/);
  assert.match(ui, /No calibration interval, tolerance, checklist or pass\/fail rule is assumed/);
});

test('migration keeps legacy status columns and records historical lifecycle state for explicit review', async () => {
  const migration = await source('database/migrations/20261005_equipment_maintenance_workflow.sql');
  assert.match(migration, /lifecycle_status text NOT NULL DEFAULT 'legacy_review'/);
  assert.match(migration, /workflow_status text NOT NULL DEFAULT 'legacy_review'/);
  assert.doesNotMatch(migration, /RENAME COLUMN status|DROP COLUMN status|UPDATE hms\.assets\s+SET\s+status/i);
  assert.match(migration, /asset_maintenance_protect_equipment_history/);
  assert.match(migration, /equipment_inspections_finalized_immutable/);
  assert.match(migration, /'NOT CONFIGURED'|interval_value integer/);
  assert.match(migration, /assets\.decommission/);
  assert.match(migration, /asset_maintenance\.authorize/);
  assert.match(migration, /asset_maintenance\.verify/);
});
