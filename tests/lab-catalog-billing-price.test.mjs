// M9 (owner 2026-11-23): the lab catalog keeps no price of its own; it shows the Billing price.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('the lab billing code matches the one automatic charges use', async () => {
  const { labBillingCode } = await import('../src/modules/lab-test-catalog/lab-test-billing-price.ts');
  assert.equal(labBillingCode('cbc'), 'LAB-CBC');
  assert.equal(labBillingCode(''), 'LAB-TEST');
  assert.equal(labBillingCode('x'.repeat(60)).length, 40);
  const charges = await readFile('src/modules/billing/auto-charges.ts', 'utf8');
  assert.match(charges, /'LAB-' \|\| coalesce\(nullif\(t\.code, ''\)/);
  assert.match(charges, /c\.code\.slice\(0, 40\)\.toUpperCase\(\)/);
});

test('catalog reads show the Billing price and writes never store a price', async () => {
  const service = await readFile('src/modules/lab-test-catalog/lab-test-catalog.service.ts', 'utf8');
  assert.equal(service.match(/withBillingPrice\(organizationId, mapLabTestCatalogRowToDomain/g)?.length, 3);
  assert.match(service, /items: await withBillingPrices\(organizationId, found\.items\)/);
  assert.equal(service.match(/withoutPrice\(parsed\.data\)/g)?.length, 2);
  const screen = await readFile('src/components/modules/laboratory/laboratory-catalog.tsx', 'utf8');
  assert.doesNotMatch(screen, /change\('price'/);
  assert.match(screen, /Billing price/);
});
