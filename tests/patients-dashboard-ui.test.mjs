import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const count = (value, pattern) => [...value.matchAll(pattern)].length;

test('Patients directory keeps its authenticated API, permission gates, and existing workflows', () => {
  const page = read('src/app/(hospital)/patients/page.tsx');
  const modulePage = read('src/components/modules/module-page.tsx');
  const component = read('src/components/modules/patient-management.tsx');

  assert.match(page, /<ModulePage[\s\S]*module="Patients"/);
  assert.match(modulePage, /module === 'Patients'[\s\S]*<PatientManagement token=\{token\} \/>/);
  assert.match(component, /\/api\/v1\/auth\/context/);
  assert.match(component, /\/api\/v1\/patients\?/);
  assert.match(component, /limit:\s*'10'/);
  assert.match(component, /\/api\/v1\/patients/);
  assert.match(component, /patients\.read/);
  assert.match(component, /patients\.create/);
  assert.match(component, /patients\.update/);
  assert.match(component, /function startCreate/);
  assert.match(component, /function startEdit/);
  assert.match(component, /async function submitPatient/);
  assert.match(component, /Search name, MRN, phone, or email/);
  assert.match(component, /Page \{page\} of/);
  assert.match(component, /Patient record/);
  assert.match(component, /context\.organizationName/);
});

test('Patients list uses the design system: big search, rows with a visible Open record button', () => {
  const component = read('src/components/modules/patient-management.tsx');
  const styles = read('src/app/ds.css');

  assert.match(component, /<DsPage area="clinical"/);
  assert.match(component, /<DsSearch label="Search patients"/);
  assert.match(component, /className="ds-rows" aria-label="Patient list"/);
  assert.match(component, /<DsLinkButton href=\{`\/patients\/\$\{encodeURIComponent\(patient\.id\)\}`\} size="sm">Open record<\/DsLinkButton>/);
  // Row actions sit in their own grid column (never clipped) and move under the row on phones.
  assert.match(styles, /\.ds-row \{\s*display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  assert.match(styles, /@media \(max-width: 900px\)[\s\S]*\.ds-row-actions \{ grid-column: 1 \/ -1;/);
});

test('Patient profile continues to use existing patient-scoped clinical sections', () => {
  const component = read('src/components/modules/patient-profile.tsx');

  assert.match(component, /patients-profile/);
  for (const section of ['Demographics', 'Contact', 'Emergency Contact', 'Appointments', 'History', 'Activity']) {
    assert.ok(component.includes(`title="${section}"`), `missing patient profile section: ${section}`);
  }
  assert.match(component, /PatientRadiologyHistory/);
  assert.match(component, /\/api\/v1\/patients\/\$\{encodeURIComponent\(patient\.id\)\}/);
  assert.match(component, /permissions\.has\('patients\.update'\)/);
});

test('Dashboard is still rendered once and reads only the existing scoped summary and auth context', () => {
  const route = read('src/app/(hospital)/dashboard/page.tsx');
  const component = read('src/components/dashboard/management-dashboard.tsx');
  const styles = read('src/app/dashboard.css');

  assert.equal(count(route, /<ManagementDashboard\s*\/>/g), 1);
  assert.match(component, /\/api\/v1\/dashboard\/summary/);
  assert.match(component, /\/api\/v1\/auth\/context/);
  assert.match(component, /card\.permissions\.every/);
  assert.match(component, /permissionSet\.has\('patients\.read'\)/);
  assert.match(component, /permissionSet\.has\('appointments\.read'\)/);
  assert.match(component, /permissionSet\.has\('audit\.read'\)/);
  assert.match(styles, /grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(styles, /@media\s*\(max-width:\s*1240px\)/);
  assert.match(styles, /@media\s*\(max-width:\s*650px\)/);
  assert.match(styles, /@media\s*\(max-width:\s*360px\)/);
});

