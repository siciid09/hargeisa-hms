// Data import from the Excel template (owner request 2026-11-24; template in Claude outputs).
// One workbook, six sheets: Departments, Wards and beds, Staff, Prices, Medicines and stock,
// Lab tests. Row 1 = headers, row 2 = hints (skipped), data from row 3.
// "check" validates every row and writes nothing; "import" creates the rows in sheet order.
// Rows whose code already exists are skipped (re-importing the same file is safe). Every row
// goes through the same service (validation, audit) as the screens. Each sheet needs the
// permission the screen needs; a sheet without permission is reported, not imported.
import { randomInt } from 'node:crypto';
import type { NextRequest } from 'next/server';
import type { AuthContext } from '@/lib/auth';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { excelDate, readXlsx, type Sheet } from '@/lib/xlsx-reader';
import { checkPermissionService } from '@/modules/rbac/authorization.service';
import { createDepartmentService } from '@/modules/departments/department.service';
import { createWardService } from '@/modules/wards/ward.service';
import { createRoomService } from '@/modules/rooms/room.service';
import { createBedService } from '@/modules/beds/bed.service';
import { addDepartmentAssignmentService, createStaffService } from '@/modules/staff/staff.service';
import { onboardStaffLogin } from '@/modules/staff/staff-onboarding';
import { createPrice, createService } from '@/modules/billing/billing.service';
import { createMedicationService } from '@/modules/medications/medication.service';
import { createInventoryBatchService, createInventoryItemService, createInventoryLocationService } from '@/modules/inventory/inventory.service';
import { receiveStockService } from '@/modules/inventory/inventory.stock.service';
import { createLabTestCatalogService } from '@/modules/lab-test-catalog/lab-test-catalog.service';

export type RowResult = { sheet: string; row: number; status: 'ok' | 'created' | 'skipped' | 'error'; message: string; temporaryPassword?: string };
type Row = Record<string, string>;
type Ctx = { auth: AuthContext; org: string; dryRun: boolean; seen: Map<string, Set<string>> };

/** Sheet name -> headers in order (an asterisk marks a required column). Shared with the template. */
export const TEMPLATE: Record<string, { headers: string[]; permission: string }> = {
  Departments: { headers: ['Facility code*', 'Department code*', 'Department name*', 'Department type', 'Parent department code', 'Description'], permission: 'departments.create' },
  'Wards and beds': { headers: ['Facility code*', 'Department code', 'Ward code*', 'Ward name*', 'Ward type', 'Room number*', 'Room type', 'Bed number*', 'Bed type'], permission: 'beds.create' },
  Staff: { headers: ['Employee number*', 'First name*', "Father's name", "Grandfather's name", 'Sex', 'Date of birth', 'Phone', 'Email', 'Professional title', 'Department code', 'Job title', 'Hire date', 'Licence number', 'Licence expiry', 'Role code', 'Create login (yes/no)', 'Login email'], permission: 'staff.create' },
  Prices: { headers: ['Service code*', 'Service name*', 'Category*', 'Price (USD)*', 'Effective from'], permission: 'billing.pricing.create' },
  'Medicines and stock': { headers: ['Medicine code*', 'Generic name*', 'Brand name', 'Strength', 'Dosage form', 'Route', 'Stock unit*', 'Stock category', 'Facility code*', 'Pharmacy location code*', 'Pharmacy location name', 'Batch number', 'Expiry date', 'Quantity', 'Unit cost (USD)'], permission: 'medications.create' },
  'Lab tests': { headers: ['Test code*', 'Test name*', 'Category', 'Specimen type', 'Unit', 'Reference range', 'Turnaround (minutes)', 'Price (USD)'], permission: 'lab_test_catalog.create' },
};
const EXTRA_PERMISSIONS: Record<string, string[]> = { 'Medicines and stock': ['inventory_items.create', 'inventory_locations.create', 'inventory_batches.create', 'stock_transactions.create'] };
/** A staff row that asks for a login also needs what the onboarding screen needs. */
const LOGIN_PERMISSIONS = ['users.create', 'staff.user_link.manage', 'users.role.manage'];
const key = (h: string) => h.replace(/\*$/, '');

// ---- lookups (always within the importer's organization) ------------------------------------
async function one<T extends Record<string, unknown>>(sql: string, params: unknown[]) { return (await query<T>(sql, params)).rows[0] ?? null; }
const facilityByCode = (org: string, code: string) => one<{ id: string }>('SELECT id FROM hms.facilities WHERE organization_id = $1 AND lower(code) = lower($2) ORDER BY id LIMIT 1', [org, code]);
const departmentByCode = (org: string, code: string) => one<{ id: string; facility_id: string }>('SELECT d.id, d.facility_id FROM hms.departments d JOIN hms.facilities f ON f.id = d.facility_id WHERE f.organization_id = $1 AND lower(d.code) = lower($2) LIMIT 1', [org, code]);
const wardByCode = (org: string, code: string) => one<{ id: string }>('SELECT w.id FROM hms.wards w JOIN hms.facilities f ON f.id = w.facility_id WHERE f.organization_id = $1 AND lower(w.code) = lower($2) LIMIT 1', [org, code]);
const roomOf = (wardId: string, room: string) => one<{ id: string }>('SELECT id FROM hms.rooms WHERE ward_id = $1 AND lower(room_number) = lower($2) LIMIT 1', [wardId, room]);
const bedOf = (wardId: string, bed: string) => one<{ id: string }>('SELECT id FROM hms.beds WHERE ward_id = $1 AND lower(bed_number) = lower($2) LIMIT 1', [wardId, bed]);
const roleByCode = (org: string, code: string) => one<{ id: string }>('SELECT id FROM hms.roles WHERE lower(code) = lower($2) AND (organization_id = $1 OR organization_id IS NULL) ORDER BY organization_id NULLS LAST LIMIT 1', [org, code]);

// ---- helpers ----------------------------------------------------------------------------------
const req = (r: Row, h: string) => { const v = (r[h] ?? '').trim(); if (!v) throw new ValidationError(`"${h}" is required.`); return v; };
const opt = (r: Row, h: string) => (r[h] ?? '').trim() || null;
const date = (r: Row, h: string) => { const v = opt(r, h); if (!v) return null; const d = excelDate(v); if (!d) throw new ValidationError(`"${h}" must be a date (dd/mm/yyyy).`); return d; };
const num = (r: Row, h: string, { required = false, min = 0 } = {}) => {
  const v = required ? req(r, h) : opt(r, h); if (v === null) return null;
  const n = Number(v.replace(/[, $]/g, '')); if (!Number.isFinite(n) || n < min) throw new ValidationError(`"${h}" must be a number${min === 0 ? ' (0 or more)' : ''}.`); return n;
};
/** A code may appear once per sheet (within one file). */
const once = (ctx: Ctx, sheet: string, code: string) => {
  const s = ctx.seen.get(sheet) ?? new Set<string>(); ctx.seen.set(sheet, s);
  const k = code.toLowerCase(); if (s.has(k)) throw new ValidationError(`"${code}" appears more than once in this sheet.`); s.add(k);
};
/** Temporary password for a new login: 12 characters, letters and digits (meets the password rule). */
function temporaryPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ'; const digits = '23456789';
  const pick = (s: string) => s[randomInt(s.length)];
  return `Hgh-${Array.from({ length: 4 }, () => pick(letters)).join('')}${Array.from({ length: 4 }, () => pick(digits)).join('')}`;
}

// ---- one handler per sheet: validate (dry run) or create; returns a short message ------------
type Handler = (r: Row, ctx: Ctx) => Promise<{ status: RowResult['status']; message: string; temporaryPassword?: string }>;

const handlers: Record<string, Handler> = {
  async Departments(r, ctx) {
    const code = req(r, 'Department code').toUpperCase(); once(ctx, 'Departments', code);
    const facility = await facilityByCode(ctx.org, req(r, 'Facility code')); if (!facility) throw new ValidationError(`Facility "${r['Facility code']}" was not found.`);
    if (await departmentByCode(ctx.org, code)) return { status: 'skipped', message: `Department ${code} already exists.` };
    const parentCode = opt(r, 'Parent department code'); const parent = parentCode ? await departmentByCode(ctx.org, parentCode) : null;
    if (parentCode && !parent && !ctx.seen.get('Departments')?.has(parentCode.toLowerCase())) throw new ValidationError(`Parent department "${parentCode}" was not found.`);
    const name = req(r, 'Department name');
    if (ctx.dryRun) return { status: 'ok', message: `Will create department ${code} — ${name}.` };
    await createDepartmentService(ctx.org, ctx.auth.userId, { facilityId: facility.id, parentDepartmentId: parent?.id ?? (parentCode ? (await departmentByCode(ctx.org, parentCode))?.id ?? null : null), code, name, departmentType: opt(r, 'Department type'), description: opt(r, 'Description'), active: true });
    return { status: 'created', message: `Department ${code} — ${name} created.` };
  },

  async 'Wards and beds'(r, ctx) {
    const wardCode = req(r, 'Ward code').toUpperCase(); const roomNumber = req(r, 'Room number'); const bedNumber = req(r, 'Bed number');
    once(ctx, 'Wards and beds', `${wardCode}|${roomNumber}|${bedNumber}`);
    const facility = await facilityByCode(ctx.org, req(r, 'Facility code')); if (!facility) throw new ValidationError(`Facility "${r['Facility code']}" was not found.`);
    const depCode = opt(r, 'Department code'); const dep = depCode ? await departmentByCode(ctx.org, depCode) : null;
    if (depCode && !dep && !ctx.dryRun) throw new ValidationError(`Department "${depCode}" was not found.`);
    if (depCode && !dep && ctx.dryRun && !ctx.seen.get('Departments')?.has(depCode.toLowerCase())) throw new ValidationError(`Department "${depCode}" was not found (add it on the Departments sheet).`);
    let ward = await wardByCode(ctx.org, wardCode);
    if (ward && await (async () => { const room = await roomOf(ward!.id, roomNumber); return room && await bedOf(ward!.id, bedNumber); })()) return { status: 'skipped', message: `Bed ${bedNumber} in ${wardCode} already exists.` };
    if (ctx.dryRun) return { status: 'ok', message: `Will create bed ${bedNumber} (room ${roomNumber}) in ward ${wardCode}${ward ? '' : ' (new ward)'}.` };
    if (!ward) ward = await createWardService(ctx.org, { facilityId: facility.id, departmentId: dep?.id ?? null, code: wardCode, name: req(r, 'Ward name'), wardType: opt(r, 'Ward type')?.toLowerCase() ?? null, active: true }) as unknown as { id: string };
    const room = await roomOf(ward.id, roomNumber) ?? await createRoomService(ctx.org, { wardId: ward.id, roomNumber, roomType: opt(r, 'Room type'), active: true }) as unknown as { id: string };
    if (await bedOf(ward.id, bedNumber)) return { status: 'skipped', message: `Bed ${bedNumber} in ${wardCode} already exists.` };
    await createBedService(ctx.org, { wardId: ward.id, roomId: room.id, bedNumber, bedType: opt(r, 'Bed type')?.toLowerCase() ?? null, active: true });
    return { status: 'created', message: `Bed ${bedNumber} (room ${roomNumber}) in ward ${wardCode} created.` };
  },

  async Staff(r, ctx) {
    const employeeNumber = req(r, 'Employee number'); once(ctx, 'Staff', employeeNumber);
    const firstName = req(r, 'First name');
    const sex = opt(r, 'Sex')?.toLowerCase() ?? null; if (sex && !['male', 'female'].includes(sex)) throw new ValidationError('"Sex" must be Male or Female.');
    const depCode = opt(r, 'Department code'); const dep = depCode ? await departmentByCode(ctx.org, depCode) : null;
    if (depCode && !dep && !(ctx.dryRun && ctx.seen.get('Departments')?.has(depCode.toLowerCase()))) throw new ValidationError(`Department "${depCode}" was not found.`);
    const wantsLogin = /^(y|yes|true|1)$/i.test(opt(r, 'Create login (yes/no)') ?? '');
    const loginEmail = opt(r, 'Login email') ?? opt(r, 'Email'); const roleCode = opt(r, 'Role code');
    const role = roleCode ? await roleByCode(ctx.org, roleCode) : null;
    if (roleCode && !role) throw new ValidationError(`Role "${roleCode}" was not found.`);
    if (wantsLogin && (!loginEmail || !role)) throw new ValidationError('A login needs a Login email (or Email) and a Role code.');
    if (wantsLogin) for (const p of LOGIN_PERMISSIONS) if (!(await allowed(ctx.auth, p))) throw new ValidationError(`Creating a login needs the permission ${p}.`);
    const existing = await one<{ id: string }>('SELECT id FROM hms.staff WHERE organization_id = $1 AND lower(employee_number) = lower($2) LIMIT 1', [ctx.org, employeeNumber]);
    if (existing) return { status: 'skipped', message: `Staff ${employeeNumber} already exists.` };
    const dob = date(r, 'Date of birth'); const hire = date(r, 'Hire date'); const licenceExpiry = date(r, 'Licence expiry');
    if (ctx.dryRun) return { status: 'ok', message: `Will create staff ${employeeNumber} — ${firstName}${wantsLogin ? ` with a ${roleCode} login` : ''}.` };
    const staff = await createStaffService(ctx.org, ctx.auth.userId, { employeeNumber, firstName, middleName: opt(r, "Father's name"), lastName: opt(r, "Grandfather's name"), sexAtBirth: sex, dateOfBirth: dob, phone: opt(r, 'Phone'), email: opt(r, 'Email'), professionalTitle: opt(r, 'Professional title'), hireDate: hire, licenseNumber: opt(r, 'Licence number'), licenseExpiryDate: licenceExpiry, employmentStatus: 'active' }) as unknown as { id: string };
    if (dep) await addDepartmentAssignmentService(ctx.org, staff.id, { department_id: dep.id, job_title: opt(r, 'Job title'), is_primary: true, active: true });
    if (wantsLogin && role && loginEmail) {
      const password = temporaryPassword();
      await onboardStaffLogin(ctx.auth as never, staff.id, { email: loginEmail.toLowerCase(), temporaryPassword: password, roleIds: [role.id] });
      return { status: 'created', message: `Staff ${employeeNumber} created with a ${roleCode} login (${loginEmail}); they must change the password at first sign-in.`, temporaryPassword: password };
    }
    return { status: 'created', message: `Staff ${employeeNumber} — ${firstName} created.` };
  },

  async Prices(r, ctx) {
    const code = req(r, 'Service code').toUpperCase(); once(ctx, 'Prices', code);
    const name = req(r, 'Service name'); const category = req(r, 'Category'); const price = num(r, 'Price (USD)', { required: true })!;
    const from = date(r, 'Effective from') ?? new Date().toISOString().slice(0, 10);
    const service = await one<{ id: string }>('SELECT id FROM hms.charge_catalog WHERE organization_id = $1 AND code = $2', [ctx.org, code]);
    if (service) {
      const same = await one<{ id: string }>(`SELECT pli.id FROM hms.price_list_items pli JOIN hms.price_lists pl ON pl.id = pli.price_list_id
        WHERE pli.organization_id = $1 AND pli.charge_id = $2 AND pl.active AND pl.currency = 'USD' AND pl.effective_from = $3 AND pli.price = $4`, [ctx.org, service.id, from, price]);
      if (same) return { status: 'skipped', message: `Price ${code} = US$ ${price} from ${from} already set.` };
    }
    if (ctx.dryRun) return { status: 'ok', message: `Will ${service ? 'set' : 'create service and set'} price ${code} = US$ ${price.toFixed(2)} from ${from}.` };
    const serviceId = service?.id ?? (await createService(ctx.auth, { code, name, category }) as { id: string }).id;
    await createPrice(ctx.auth, { serviceId, price: price.toFixed(2), currency: 'USD', effectiveFrom: from });
    return { status: 'created', message: `Price ${code} = US$ ${price.toFixed(2)} from ${from}.` };
  },

  async 'Medicines and stock'(r, ctx) {
    const code = req(r, 'Medicine code').toUpperCase(); const batch = opt(r, 'Batch number');
    once(ctx, 'Medicines and stock', `${code}|${batch ?? ''}`);
    const facility = await facilityByCode(ctx.org, req(r, 'Facility code')); if (!facility) throw new ValidationError(`Facility "${r['Facility code']}" was not found.`);
    const unit = req(r, 'Stock unit').toLowerCase(); const locCode = req(r, 'Pharmacy location code').toUpperCase();
    const quantity = num(r, 'Quantity'); const unitCost = num(r, 'Unit cost (USD)'); const expiry = date(r, 'Expiry date');
    if (quantity && quantity > 0 && !batch) throw new ValidationError('Stock needs a Batch number.');
    if (quantity && quantity > 0 && !expiry) throw new ValidationError('Stock needs an Expiry date.');
    if (expiry && expiry < new Date().toISOString().slice(0, 10)) throw new ValidationError(`Batch ${batch} has already expired (${expiry}).`);
    let med = await one<{ id: string }>('SELECT id FROM hms.medications WHERE organization_id = $1 AND lower(code) = lower($2)', [ctx.org, code]);
    let item = med ? await one<{ id: string }>('SELECT id FROM hms.inventory_items WHERE organization_id = $1 AND medication_id = $2 ORDER BY id LIMIT 1', [ctx.org, med.id]) : null;
    let loc = await one<{ id: string }>('SELECT l.id FROM hms.inventory_locations l JOIN hms.facilities f ON f.id = l.facility_id WHERE f.organization_id = $1 AND lower(l.code) = lower($2)', [ctx.org, locCode]);
    const existingBatch = item && batch ? await one<{ id: string }>('SELECT id FROM hms.inventory_batches WHERE item_id = $1 AND lower(batch_number) = lower($2)', [item.id, batch]) : null;
    if (med && item && (!batch || existingBatch)) return { status: 'skipped', message: `Medicine ${code}${batch ? ` batch ${batch}` : ''} already exists.` };
    if (ctx.dryRun) return { status: 'ok', message: `Will ${med ? 'add stock to' : 'create'} ${code}${quantity ? `: ${quantity} ${unit} in batch ${batch} (expires ${expiry}) at ${locCode}` : ''}.` };
    if (!med) med = await createMedicationService(ctx.org, { code, genericName: req(r, 'Generic name'), brandName: opt(r, 'Brand name'), strength: opt(r, 'Strength'), dosageForm: opt(r, 'Dosage form'), route: opt(r, 'Route') }) as unknown as { id: string };
    if (!item) item = await createInventoryItemService(ctx.org, ctx.auth.userId, { code: `MED-${code}`.slice(0, 100), name: req(r, 'Generic name'), itemType: 'MEDICATION', category: opt(r, 'Stock category'), unitOfMeasure: unit, medicationId: med.id, trackBatch: true, trackExpiry: true }) as unknown as { id: string };
    if (!loc) loc = await createInventoryLocationService(ctx.org, ctx.auth.userId, { facilityId: facility.id, code: locCode, name: opt(r, 'Pharmacy location name') ?? `Pharmacy ${locCode}`, inventoryLocationType: 'PHARMACY' }) as unknown as { id: string };
    if (batch && quantity && quantity > 0) {
      const b = await createInventoryBatchService(ctx.org, ctx.auth.userId, { itemId: item.id, batchNumber: batch, lotNumber: batch, expiryDate: expiry, unitCost }) as unknown as { id: string };
      await receiveStockService(ctx.org, ctx.auth.userId, { itemId: item.id, locationId: loc.id, batchId: b.id, quantity, unitCost, reason: 'Opening stock (data import)' });
      return { status: 'created', message: `${code}: ${quantity} ${unit} in batch ${batch} received at ${locCode}.` };
    }
    return { status: 'created', message: `Medicine ${code} created and linked to stock (no stock yet).` };
  },

  async 'Lab tests'(r, ctx) {
    const code = req(r, 'Test code').toUpperCase(); once(ctx, 'Lab tests', code);
    const name = req(r, 'Test name'); const turnaround = num(r, 'Turnaround (minutes)'); const price = num(r, 'Price (USD)');
    const existing = await one<{ id: string }>('SELECT id FROM hms.lab_test_catalog WHERE organization_id = $1 AND lower(code) = lower($2)', [ctx.org, code]);
    if (existing && price === null) return { status: 'skipped', message: `Lab test ${code} already exists.` };
    if (ctx.dryRun) return { status: 'ok', message: `${existing ? 'Exists; will' : 'Will create test and'}${price !== null ? ` set the price LAB-${code} = US$ ${price.toFixed(2)}` : ''}.`.replace('and.', '.').replace('Exists; will.', 'Already exists.') };
    if (!existing) await createLabTestCatalogService(ctx.org, ctx.auth.userId, { code, name, category: opt(r, 'Category'), specimenType: opt(r, 'Specimen type'), unit: opt(r, 'Unit'), referenceRangeText: opt(r, 'Reference range'), turnaroundMinutes: turnaround === null ? null : Math.round(turnaround), active: true });
    if (price !== null && await allowed(ctx.auth, 'billing.pricing.create')) {
      const billingCode = `LAB-${code}`.slice(0, 40);
      const service = await one<{ id: string }>('SELECT id FROM hms.charge_catalog WHERE organization_id = $1 AND code = $2', [ctx.org, billingCode]);
      const serviceId = service?.id ?? (await createService(ctx.auth, { code: billingCode, name: `Lab · ${name}`, category: 'laboratory' }) as { id: string }).id;
      await createPrice(ctx.auth, { serviceId, price: price.toFixed(2), currency: 'USD', effectiveFrom: new Date().toISOString().slice(0, 10) });
    }
    return { status: 'created', message: `${existing ? 'Lab test' : 'Lab test created:'} ${code} — ${name}${price !== null ? `; price US$ ${price.toFixed(2)}` : ''}.` };
  },
};

async function allowed(auth: AuthContext, permission: string) {
  return (await checkPermissionService({ auth, permission: permission as never, facilityId: null, departmentId: null })).allowed;
}

/** Turns a sheet into objects keyed by header (asterisks removed); rows 1-2 are header and hints. */
export function sheetRows(sheet: Sheet): { row: number; values: Row }[] {
  const headers = (sheet.rows[0] ?? []).map((h) => key(String(h ?? '').trim()));
  const out: { row: number; values: Row }[] = [];
  for (let i = 2; i < sheet.rows.length; i++) {
    const cells = sheet.rows[i] ?? []; if (!cells.some((c) => String(c ?? '').trim())) continue;
    out.push({ row: i + 1, values: Object.fromEntries(headers.map((h, j) => [h, String(cells[j] ?? '').trim()])) });
  }
  return out;
}

/** Runs the workbook: dryRun = check only. Sheets run in template order so references resolve. */
export async function runImport(auth: AuthContext, file: Buffer, dryRun: boolean) {
  const sheets = readXlsx(file);
  const byName = new Map(sheets.map((s) => [s.name.trim().toLowerCase(), s]));
  const ctx: Ctx = { auth, org: auth.organizationId, dryRun, seen: new Map() };
  const results: RowResult[] = []; const summary: Record<string, Record<string, number>> = {};
  let found = 0;
  for (const [name, def] of Object.entries(TEMPLATE)) {
    const sheet = byName.get(name.toLowerCase()); if (!sheet) continue;
    const rows = sheetRows(sheet); if (!rows.length) continue; found++;
    const missing = def.headers.filter((h) => !(sheet.rows[0] ?? []).map((x) => key(String(x).trim())).includes(key(h)));
    if (missing.length) { results.push({ sheet: name, row: 1, status: 'error', message: `Missing columns: ${missing.join(', ')}. Use the HMS template.` }); continue; }
    const perms = [def.permission, ...(EXTRA_PERMISSIONS[name] ?? [])];
    const denied = [];
    for (const p of perms) if (!(await allowed(auth, p))) denied.push(p);
    if (denied.length) { results.push({ sheet: name, row: 1, status: 'error', message: `You need the permission ${denied.join(', ')} to import this sheet.` }); continue; }
    for (const { row, values } of rows) {
      try { results.push({ sheet: name, row, ...(await handlers[name](values, ctx)) }); }
      catch (e) { results.push({ sheet: name, row, status: 'error', message: e instanceof Error ? e.message : 'This row could not be imported.' }); }
    }
  }
  if (!found) throw new ValidationError('No data found. Use the HMS template and fill in rows from row 3.');
  for (const r of results) { summary[r.sheet] ??= {}; summary[r.sheet][r.status] = (summary[r.sheet][r.status] ?? 0) + 1; }
  return { mode: dryRun ? 'check' : 'import', summary, errors: results.filter((r) => r.status === 'error').length, results };
}

const MAX_FILE = 5 * 1024 * 1024;

/** POST /api/v1/data-import?mode=check|import (multipart: file). Administrators only. */
export async function dataImportHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE);
    const mode = req.nextUrl.searchParams.get('mode') === 'import' ? 'import' : 'check';
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) throw new ValidationError('Attach the filled-in Excel template.');
    if (file.size > MAX_FILE) throw new ValidationError('The file is larger than 5 MB.');
    const result = await runImport(auth, Buffer.from(await file.arrayBuffer()), mode === 'check');
    return successResponse(result);
  } catch (error) { return errorResponse(error); }
}
