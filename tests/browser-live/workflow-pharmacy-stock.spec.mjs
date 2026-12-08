// M3 (owner 2026-11-23): dispensing a stock-linked medicine reduces pharmacy stock, refuses more
// than the stock, and refuses an expired batch. TEST- medicine, stock item, location and batches only.
import { test, expect } from '@playwright/test';
import { FACILITY, allowUnpaid, apiAs, hasCredentials, login, settle, tag, testPatientWithVisit } from './roles-lib.mjs';

const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** A TEST medicine linked to a TEST stock item in a TEST pharmacy, with stock in two batches. */
export async function testStockedMedicine(quantities = { soon: 5, later: 20 }) {
  const t = tag();
  const admin = await apiAs('ADMIN');
  const medication = await admin('POST', '/medications', { code: `TEST-MED-${t}`, genericName: `TEST-Stockcillin ${t}`, strength: '250 mg', dosageForm: 'tablet', route: 'oral' });
  const item = await admin('POST', '/inventory/items', { code: `TEST-INV-${t}`, name: `TEST-Stockcillin ${t}`, itemType: 'MEDICATION', unitOfMeasure: 'tablet', medicationId: medication.id, trackBatch: true, trackExpiry: true });
  const location = await admin('POST', '/inventory/locations', { facilityId: FACILITY, name: `TEST-Pharmacy ${t}`, code: `TEST-PH-${t}`, inventoryLocationType: 'PHARMACY' });
  const soon = await admin('POST', '/inventory/batches', { itemId: item.id, batchNumber: `TEST-B1-${t}`, lotNumber: `TEST-L1-${t}`, expiryDate: inDays(30) });
  const later = await admin('POST', '/inventory/batches', { itemId: item.id, batchNumber: `TEST-B2-${t}`, lotNumber: `TEST-L2-${t}`, expiryDate: inDays(365) });
  if (quantities.soon > 0) await admin('POST', '/inventory/stock/receive', { itemId: item.id, locationId: location.id, batchId: soon.id, quantity: quantities.soon, reason: 'TEST- stock for dispensing test' });
  await admin('POST', '/inventory/stock/receive', { itemId: item.id, locationId: location.id, batchId: later.id, quantity: quantities.later, reason: 'TEST- stock for dispensing test' });
  return { admin, medication, item, location, soon, later, t };
}

export async function balance(admin, itemId, locationId, batchId) {
  const rows = await admin('GET', `/inventory/balances?itemId=${itemId}&locationId=${locationId}&batchId=${batchId}&limit=5`);
  const list = rows.items ?? rows;
  return Number(list[0]?.quantityOnHand ?? list[0]?.quantity_on_hand ?? 0);
}

export async function testPrescription(medication, quantity) {
  const { patient, encounter } = await testPatientWithVisit('TEST-PW-STOCK');
  const doctor = await apiAs('DOCTOR');
  const rx = await doctor('POST', '/medication-requests', { patientId: patient.id, encounterId: encounter.id, medicationId: medication.id, status: 'active', intent: 'order', priority: 'routine',
    authoredAt: new Date().toISOString(), doseText: 'TEST- 1 tab', doseQuantity: 1, doseUnit: 'tab', route: 'oral', frequencyText: 'twice daily', frequencyPerDay: 2, durationDays: 5, quantityPrescribed: quantity, refillsAllowed: 0 });
  await allowUnpaid('medication_request', rx.id); // pay first: payment is not part of this test
  return { patient, encounter, rx };
}

test('dispensing reduces stock, refuses more than the stock, and refuses an expired batch', async () => {
  test.skip(!['ADMIN', 'DOCTOR', 'PHARMACY', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { admin, medication, item, location, soon, later } = await testStockedMedicine({ soon: 5, later: 20 });
  const { patient, rx } = await testPrescription(medication, 10);
  const pharmacy = await apiAs('PHARMACY');
  const dispense = (batchId, quantity, extra = {}) => pharmacy('POST', '/medication-dispenses', { medicationRequestId: rx.id, patientId: patient.id, medicationId: medication.id,
    inventoryItemId: item.id, inventoryLocationId: location.id, inventoryBatchId: batchId, quantity, unit: 'tablet', status: 'completed', dispensedAt: new Date().toISOString(), ...extra });

  // A stock-linked medicine cannot be dispensed without choosing the stock.
  await expect(pharmacy('POST', '/medication-dispenses', { medicationRequestId: rx.id, patientId: patient.id, medicationId: medication.id, quantity: 1, unit: 'tablet', status: 'completed', dispensedAt: new Date().toISOString() }))
    .rejects.toThrow(/-> (400|422) .*inventory/i);
  // More than the batch holds is refused, and nothing changes.
  await expect(dispense(soon.id, 6)).rejects.toThrow(/-> 409 .*Insufficient available stock\. Available: 5/);
  expect(await balance(admin, item.id, location.id, soon.id)).toBe(5);
  // The earliest-expiring batch first: 4 tablets, stock 5 -> 1, and the dispense records the lot.
  const done = await dispense(soon.id, 4);
  expect(done.lotNumber ?? done.lot_number).toMatch(/^TEST-L1-/);
  expect(await balance(admin, item.id, location.id, soon.id)).toBe(1);
  // An expired batch is refused (the batch's expiry is moved into the past).
  await admin('PATCH', `/inventory/batches/${soon.id}`, { expiryDate: inDays(-1) });
  await expect(dispense(soon.id, 1)).rejects.toThrow(/-> 409 .*Expired batches cannot be dispensed/);
  expect(await balance(admin, item.id, location.id, soon.id)).toBe(1);
  // The valid batch still works.
  await dispense(later.id, 2);
  expect(await balance(admin, item.id, location.id, later.id)).toBe(18);
  // The stock history shows both dispenses.
  const moves = await admin('GET', `/inventory/transactions?itemId=${item.id}&transactionType=DISPENSE&limit=10`);
  expect((moves.items ?? moves).length).toBe(2);
  void today;
});

// M4 (owner 2026-11-23): give part of a prescription now and the rest later.
test('partial dispensing: part now, never more than what is left, completed when all is given', async ({ page }) => {
  test.skip(!['ADMIN', 'DOCTOR', 'PHARMACY', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { medication, item, location, later } = await testStockedMedicine({ soon: 0, later: 30 });
  const { patient, rx } = await testPrescription(medication, 10);
  const pharmacy = await apiAs('PHARMACY');
  const dispense = (quantity) => pharmacy('POST', '/medication-dispenses', { medicationRequestId: rx.id, patientId: patient.id, medicationId: medication.id,
    inventoryItemId: item.id, inventoryLocationId: location.id, inventoryBatchId: later.id, quantity, unit: 'tablet', status: 'completed', dispensedAt: new Date().toISOString() });
  await dispense(4);
  let order = await pharmacy('GET', `/medication-requests/${rx.id}`);
  expect(order.status).toBe('active');
  expect(order.dispensedQuantity).toBe(4);
  await expect(dispense(7)).rejects.toThrow(/-> 409 Only 6 left to dispense on this prescription \(4 of 10 already dispensed\)/);

  // The screen suggests the 6 that are left and says what was given.
  await login(page, 'PHARMACY');
  await page.goto(`/pharmacy?${new URLSearchParams({ tab: 'orders', patientId: patient.id, recordId: rx.id })}`); await settle(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Record dispense' }).click(); // in the order drawer
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Already dispensed: 4 of 10; 6 left.');
  await expect(dialog.getByLabel('Quantity dispensed')).toHaveValue('6');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await dispense(6);
  order = await pharmacy('GET', `/medication-requests/${rx.id}`);
  expect(order.status).toBe('completed');
  expect(order.dispensedQuantity).toBe(10);
  await expect(dispense(1)).rejects.toThrow(/-> 409 This prescription is fully dispensed \(10 of 10\)/);
});
