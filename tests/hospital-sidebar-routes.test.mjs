import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import { hospitalNavigation, navigationItemForPath, navigationSectionForPath } from '../src/components/shell/navigation-config.ts';

const modules = [
  { label: 'Patient Transfers', href: '/patient-transfers', page: 'patient-transfers/page.tsx' },
  { label: 'Referrals', href: '/referrals', page: 'referrals/page.tsx' },
  { label: 'Care Plans', href: '/care-plans', page: 'care-plans/page.tsx' },
  { label: 'Clinical Handovers', href: '/clinical-handovers', page: 'clinical-handovers/page.tsx' },
  { label: 'Procedures', href: '/procedures', page: 'procedures/page.tsx' },
  { label: 'Queue Management', href: '/queues', page: 'queues/page.tsx' },
];

test('clinical sidebar destinations are distinct and resolve to their own page files', async () => {
  const items = hospitalNavigation.flatMap((section) => section.items);
  for (const entry of modules) {
    const matches = items.filter((item) => item.label === entry.label);
    assert.equal(matches.length, 1, `${entry.label} has one sidebar entry`);
    assert.equal(matches[0].href, entry.href, `${entry.label} has a dedicated path`);
    await access(new URL(`../src/app/(hospital)/${entry.page}`, import.meta.url));
    assert.equal(navigationItemForPath(entry.href)?.label, entry.label);
    assert.equal(navigationSectionForPath(entry.href), 'CLINICAL');
  }
});

test('every clinical module entry opens a dedicated workspace (no placeholder landing pages)', async () => {
  for (const entry of modules) {
    const page = await readFile(new URL(`../src/app/(hospital)/${entry.page}`, import.meta.url), 'utf8');
    if (entry.href === '/queues') {
      assert.match(page, /QueueManagementWorkspace/);
      const workspace = await readFile(new URL('../src/components/modules/queue-management-workspace.tsx', import.meta.url), 'utf8');
      assert.match(workspace, /(?:<h1[^>]*>|<DsPageHeader title=")Queue Management(?:<\/h1>|")/);
      continue;
    }
    if (entry.href === '/clinical-handovers') {
      assert.match(page, /ClinicalHandoversWorkspace/);
      const workspace = await readFile(new URL('../src/components/modules/clinical-handovers-workspace.tsx', import.meta.url), 'utf8');
      assert.match(workspace, /(?:<h1[^>]*>|<DsPageHeader title=")Clinical Handovers(?:<\/h1>|")/);
      assert.match(workspace, /permissions\.has\('clinical_handovers\.read'\)/);
      continue;
    }
    if (entry.href === '/patient-transfers') {
      assert.match(page, /PatientTransfersWorkspace/);
      const workspace = await readFile(new URL('../src/components/modules/patient-transfers-workspace.tsx', import.meta.url), 'utf8');
      assert.match(workspace, /(?:<h1[^>]*>|<DsPageHeader title=")Patient Transfers(?:<\/h1>|")/);
      assert.match(workspace, /permissions\.has\('patient_transfers\.read'\)/);
      assert.match(workspace, /canPerformPatientTransferTransition/);
      continue;
    }
    if (entry.href === '/procedures') {
      assert.match(page, /ProceduresWorkspace/);
      const workspace = await readFile(new URL('../src/components/modules/procedures-workspace.tsx', import.meta.url), 'utf8');
      assert.match(workspace, /(?:<h1[^>]*>|<DsPageHeader title=")Procedures(?:<\/h1>|")/);
      assert.match(workspace, /permissions\.has\('procedures\.read'\)/);
      continue;
    }
    if (entry.href === '/care-plans') {
      assert.match(page, /CarePlansWorkspace/);
      const workspace = await readFile(new URL('../src/components/modules/care-plans-workspace.tsx', import.meta.url), 'utf8');
      assert.match(workspace, /(?:<h1[^>]*>|<DsPageHeader title=")Care Plans(?:<\/h1>|")/);
      assert.match(workspace, /permissions\.has\('care_plans\.read'\)/);
      continue;
    }
    if (entry.href === '/referrals') {
      assert.match(page, /ReferralsWorkspace/);
      const workspace = await readFile(new URL('../src/components/modules/referrals-workspace.tsx', import.meta.url), 'utf8');
      assert.match(workspace, /(?:<h1[^>]*>|<DsPageHeader title=")Referrals(?:<\/h1>|")/);
      assert.match(workspace, /permissions\.has\('referrals\.read'\)/);
      continue;
    }
    assert.fail(`${entry.label} (${entry.href}) has no dedicated workspace; placeholder landing pages are not allowed`);
  }
});

test('nested paths resolve to the most specific sidebar item', () => {
  assert.equal(navigationItemForPath('/clinical-handovers/review').label, 'Clinical Handovers');
  assert.equal(navigationItemForPath('/procedures/new').label, 'Procedures');
});

test('notifications navigation requires the permission enforced by its API', () => {
  const notifications = navigationItemForPath('/notifications');
  assert.deepEqual(notifications?.requiredPermissions, ['notifications.read']);
});

// Role walkthrough 2026-11-17: these pages were visible to roles that could not use them.
test('menu only shows pages the role can actually use', () => {
  assert.deepEqual(navigationItemForPath('/emergency')?.requiredPermissions, ['emergency_events.read'], 'triage-only roles saw "Emergency access is unavailable"');
  assert.ok(!navigationItemForPath('/procurement')?.requiredAnyPermissions?.includes('stock_requisitions.read'), 'requisitions are on the Inventory page');
  assert.ok(navigationItemForPath('/inventory')?.requiredAnyPermissions?.includes('stock_requisitions.read'));
  assert.deepEqual(navigationItemForPath('/locations')?.requiredPermissions, ['facilities.read', 'wards.read'], 'facilities-only roles hit "Ward read access is required"');
});
