// M8 (owner 2026-11-23): images and PDFs can be attached to a radiology study. TEST- patients'
// studies only; the uploaded file is a tiny TEST- PNG.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, rawToken, settle, tag } from './roles-lib.mjs';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);

test('radiology study files: upload on the study, listed per study, wrong patient refused', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(240_000);
  const admin = await apiAs('ADMIN');
  const list = await admin('GET', '/imaging-studies?limit=100');
  const studies = (list.items ?? list).filter((s) => String(s.patientName ?? '').startsWith('TEST-'));
  test.skip(studies.length < 2, 'needs two TEST- imaging studies');
  const study = studies[0];
  const other = studies.find((s) => s.patientId !== study.patientId);

  await login(page, 'ADMIN');
  await page.goto('/radiology'); await settle(page);
  await page.getByRole('button', { name: 'Studies', exact: true }).first().click().catch(() => page.getByRole('tab', { name: 'Studies' }).click());
  await settle(page);
  await page.getByRole('button', { name: `Files for ${study.accessionNumber || 'study'} · ${study.patientName}` }).first().click();
  const panel = page.getByRole('region', { name: /^Study files/ });
  await expect(panel).toBeVisible();
  const title = `TEST- X-ray image ${tag()}`;
  await panel.getByLabel('Title').fill(title);
  await panel.locator('input[type="file"]').setInputFiles({ name: 'test-xray.png', mimeType: 'image/png', buffer: PNG });
  await panel.getByRole('button', { name: 'Attach' }).click();
  await expect(panel.getByRole('status')).toContainText('Document attached.');
  await expect(panel).toContainText(title);

  // Listed for this study (and still on the patient's documents); refused on another patient's study.
  const forStudy = await admin('GET', `/patients/${study.patientId}/documents?imagingStudyId=${study.id}`);
  const doc = forStudy.find((d) => d.title === title);
  expect(doc?.imagingStudyId).toBe(study.id);
  expect((await admin('GET', `/patients/${study.patientId}/documents`)).some((d) => d.title === title)).toBe(true);
  if (other) expect((await admin('GET', `/patients/${study.patientId}/documents?imagingStudyId=${other.id}`)).some((d) => d.title === title)).toBe(false);
  if (other) {
    const adminToken = await rawToken('ADMIN');
    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'x.png'); form.append('documentType', 'imaging_report'); form.append('title', 'TEST- wrong study'); form.append('imagingStudyId', other.id);
    const r = await fetch(`${process.env.HMS_BASE_URL ?? 'http://localhost:3000'}/api/v1/patients/${study.patientId}/documents`, { method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': crypto.randomUUID() }, body: form });
    expect(r.status).toBe(400);
  }
});
