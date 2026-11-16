const day = 86_400_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const report = (category, type, title, requiredPermissions, filters, columns) => ({
  category, type, title, requiredPermissions, filters, columns,
});

export const REPORT_DEFINITIONS = [
  report('patients', 'registrations', 'Patient registrations', ['patients.read'], ['from', 'to', 'status', 'search'], [
    ['medical_record_number', 'Medical record number'], ['patient_name', 'Patient'], ['sex_at_birth', 'Sex at birth'], ['status', 'Status'], ['registered_at', 'Registered'],
  ]),
  report('patients', 'demographics', 'Patient demographics', ['patients.read'], ['from', 'to'], [
    ['sex_at_birth', 'Sex at birth'], ['age_group', 'Age group'], ['patient_count', 'Patients'],
  ]),
  report('appointments', 'activity', 'Appointment activity', ['appointments.read'], ['from', 'to', 'status', 'facilityId', 'departmentId', 'providerId'], [
    ['appointment_date', 'Date'], ['status', 'Status'], ['appointment_type', 'Type'], ['appointment_count', 'Appointments'],
  ]),
  report('admissions', 'activity', 'Admission activity', ['admissions.read'], ['from', 'to', 'status'], [
    ['admission_type', 'Admission type'], ['status', 'Status'], ['admission_count', 'Admissions'],
  ]),
  report('admissions', 'census', 'Current inpatient census', ['admissions.read', 'bed_assignments.read', 'wards.read'], ['facilityId'], [
    ['facility', 'Facility'], ['ward', 'Ward'], ['admitted_patients', 'Admitted patients'], ['assigned_beds', 'Assigned beds'], ['active_beds', 'Active beds'],
  ]),
  report('clinical', 'encounters', 'Encounter activity', ['encounters.read'], ['from', 'to', 'status', 'facilityId', 'departmentId'], [
    ['encounter_type', 'Encounter type'], ['status', 'Status'], ['encounter_count', 'Encounters'],
  ]),
  report('clinical', 'conditions', 'Condition activity', ['conditions.read'], ['from', 'to'], [
    ['category', 'Category'], ['clinical_status', 'Clinical status'], ['condition_count', 'Conditions'],
  ]),
  report('pharmacy', 'orders', 'Medication order activity', ['medication_requests.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['order_count', 'Medication orders'],
  ]),
  report('pharmacy', 'dispensing', 'Medication dispensing activity', ['medication_dispenses.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['dispense_count', 'Dispenses'], ['quantity_dispensed', 'Quantity dispensed'],
  ]),
  report('pharmacy', 'administrations', 'Medication administration activity', ['medication_administrations.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['administration_count', 'Administrations'],
  ]),
  report('laboratory', 'orders', 'Laboratory order activity', ['lab_orders.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['order_count', 'Lab orders'],
  ]),
  report('laboratory', 'specimens', 'Specimen activity', ['specimens.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['specimen_count', 'Specimens'],
  ]),
  report('laboratory', 'results', 'Laboratory result activity', ['lab_results.read'], ['from', 'to'], [
    ['result_status', 'Result status'], ['critical', 'Critical'], ['result_count', 'Results'],
  ]),
  report('laboratory', 'turnaround', 'Laboratory turnaround time', ['lab_orders.read', 'lab_results.read'], ['from', 'to'], [
    ['result_count', 'Completed results'], ['average_turnaround_hours', 'Average turnaround (hours)'],
  ]),
  report('radiology', 'orders', 'Imaging order activity', ['imaging_orders.read'], ['from', 'to', 'status', 'modality'], [
    ['modality', 'Modality'], ['status', 'Status'], ['order_count', 'Imaging orders'],
  ]),
  report('radiology', 'reports', 'Imaging report activity', ['imaging_reports.read'], ['from', 'to', 'status'], [
    ['status', 'Report status'], ['critical_count', 'Critical reports'], ['report_count', 'Reports'],
  ]),
  report('nursing', 'tasks', 'Nursing task activity', ['nursing_tasks.read'], ['from', 'to', 'status'], [
    ['task_type', 'Task type'], ['status', 'Status'], ['task_count', 'Tasks'],
  ]),
  report('nursing', 'assessments', 'Nursing assessment activity', ['nursing_assessments.read'], ['from', 'to'], [
    ['assessment_type', 'Assessment type'], ['workflow_status', 'Status'], ['assessment_count', 'Assessments'],
  ]),
  report('nursing', 'observations', 'Observation activity', ['observations.read'], ['from', 'to', 'status'], [
    ['category', 'Category'], ['status', 'Status'], ['observation_count', 'Observations'],
  ]),
  report('nursing', 'handovers', 'Clinical handover activity', ['clinical_handovers.read'], ['from', 'to'], [
    ['handover_type', 'Handover type'], ['acknowledgement', 'Acknowledgement'], ['handover_count', 'Handovers'],
  ]),
  report('billing', 'invoices', 'Invoice summary', ['billing.reports.read'], ['from', 'to', 'status'], [
    ['currency', 'Currency'], ['status', 'Status'], ['invoice_count', 'Invoices'], ['total_amount', 'Total'], ['paid_amount', 'Paid'], ['balance_amount', 'Outstanding'],
  ]),
  report('billing', 'payments', 'Payment summary', ['billing.reports.read'], ['from', 'to', 'paymentMethod'], [
    ['currency', 'Currency'], ['payment_method', 'Payment method'], ['status', 'Status'], ['payment_count', 'Payments'], ['amount', 'Amount'],
  ]),
  report('billing', 'outstanding', 'Outstanding invoice balances', ['billing.reports.read'], ['from', 'to'], [
    ['currency', 'Currency'], ['invoice_count', 'Open invoices'], ['balance_amount', 'Outstanding balance'],
  ]),
  report('insurance', 'claims', 'Insurance claim summary', ['claims.read'], ['from', 'to', 'status', 'payerId'], [
    ['payer', 'Payer'], ['status', 'Status'], ['claim_count', 'Claims'], ['claimed_amount', 'Claimed'], ['approved_amount', 'Approved'], ['rejected_amount', 'Rejected'],
  ]),
  report('expenses', 'activity', 'Expense summary', ['expenses.reports.read'], ['from', 'to', 'status', 'departmentId', 'supplierId'], [
    ['category', 'Category'], ['currency', 'Currency'], ['status', 'Status'], ['expense_count', 'Expenses'], ['amount', 'Amount'],
  ]),
  report('procurement', 'orders', 'Purchase order summary', ['purchase_orders.read'], ['from', 'to', 'status', 'departmentId', 'supplierId'], [
    ['supplier', 'Supplier'], ['currency', 'Currency'], ['status', 'Status'], ['order_count', 'Purchase orders'], ['total_amount', 'Total'],
  ]),
  report('procurement', 'receipts', 'Goods receipt activity', ['goods_receipts.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['receipt_count', 'Goods receipts'], ['quantity_received', 'Quantity received'], ['quantity_rejected', 'Quantity rejected'],
  ]),
  report('procurement', 'suppliers', 'Supplier purchase activity', ['purchase_orders.read', 'suppliers.read'], ['from', 'to', 'supplierId'], [
    ['supplier', 'Supplier'], ['currency', 'Currency'], ['order_count', 'Purchase orders'], ['total_amount', 'Total'],
  ]),
  report('inventory', 'balances', 'Stock balances', ['inventory_items.read', 'stock_balances.read'], ['facilityId', 'search'], [
    ['item', 'Item'], ['location', 'Location'], ['unit', 'Unit'], ['quantity_on_hand', 'On hand'], ['quantity_reserved', 'Reserved'], ['quantity_available', 'Available'],
  ]),
  report('inventory', 'movements', 'Stock movement activity', ['inventory_items.read', 'stock_transactions.read'], ['from', 'to', 'facilityId', 'status'], [
    ['transaction_type', 'Movement type'], ['transaction_count', 'Movements'], ['quantity', 'Quantity'],
  ]),
  report('inventory', 'expiring', 'Expiring stock batches', ['inventory_items.read', 'inventory_batches.read', 'stock_balances.read'], ['from', 'to', 'facilityId'], [
    ['item', 'Item'], ['batch_number', 'Batch'], ['expiry_date', 'Expiry date'], ['quantity_on_hand', 'On hand'], ['unit', 'Unit'],
  ]),
  report('inventory', 'receipts', 'Inventory receipt activity', ['goods_receipts.read', 'goods_receipt_items.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['receipt_count', 'Goods receipts'], ['quantity_received', 'Quantity received'], ['quantity_rejected', 'Quantity rejected'],
  ]),
  report('inventory', 'requisitions', 'Stock requisition activity', ['stock_requisitions.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['requisition_count', 'Requisitions'],
  ]),
  report('suppliers', 'activity', 'Supplier directory activity', ['suppliers.read'], ['from', 'to', 'status'], [
    ['status', 'Status'], ['supplier_count', 'Suppliers'],
  ]),
];

export function reportsForPermissionSet(permissionCodes = []) {
  const grants = permissionCodes instanceof Set ? permissionCodes : new Set(permissionCodes);
  return REPORT_DEFINITIONS.filter((item) => hasReportPermission(item, grants));
}

export function hasReportPermission(definition, permissionCodes = []) {
  const grants = permissionCodes instanceof Set ? permissionCodes : new Set(permissionCodes);
  return Boolean(definition) && definition.requiredPermissions.every((permission) => grants.has(permission));
}

export function findReportDefinition(category, type) {
  return REPORT_DEFINITIONS.find((item) => item.category === category && item.type === type) ?? null;
}

export function parseReportFilters(params, definition, { exportMode = false, today = new Date() } = {}) {
  const allowed = new Set(['from', 'to', 'status', 'facilityId', 'departmentId', 'providerId', 'supplierId', 'payerId', 'paymentMethod', 'modality', 'search', 'limit', 'offset']);
  for (const key of allowed) {
    if (params.getAll(key).length > 1) throw new Error(`Report filter ${key} may only be supplied once.`);
  }
  for (const key of params.keys()) {
    if (!allowed.has(key) || (!['limit', 'offset'].includes(key) && !definition.filters.includes(key))) {
      throw new Error(`Unsupported report filter: ${key}`);
    }
  }
  const todayText = today.toISOString().slice(0, 10);
  const futureWindow = definition.category === 'inventory' && definition.type === 'expiring';
  const defaultTo = futureWindow ? new Date(Date.parse(`${todayText}T00:00:00.000Z`) + 89 * day).toISOString().slice(0, 10) : todayText;
  const to = params.get('to') || defaultTo;
  const defaultFrom = futureWindow ? todayText : new Date(Date.parse(`${to}T00:00:00.000Z`) - 29 * day).toISOString().slice(0, 10);
  const from = params.get('from') || defaultFrom;
  const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
  if (definition.filters.includes('from') && (!validDate(from) || !validDate(to))) throw new Error('Report dates must be real calendar dates in YYYY-MM-DD format.');
  if (definition.filters.includes('from') && from > to) throw new Error('Report start date must not be after the end date.');
  if (definition.filters.includes('from') && Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`) > 365 * day) throw new Error('Report date range cannot exceed 366 days.');
  const limit = Number(params.get('limit') ?? 25);
  const offset = Number(params.get('offset') ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Report page size must be between 1 and 100.');
  if (!Number.isInteger(offset) || offset < 0 || offset > 50_000) throw new Error('Report page offset is outside the supported range.');
  const filters = {};
  for (const key of definition.filters) {
    if (key === 'from') filters.from = from;
    else if (key === 'to') filters.to = to;
    else {
      const value = params.get(key)?.trim();
      if (!value) continue;
      if (['facilityId', 'departmentId', 'providerId', 'supplierId', 'payerId'].includes(key) && !uuidPattern.test(value)) throw new Error(`${key} must be a valid identifier.`);
      if (value.length > (key === 'search' ? 100 : 120)) throw new Error(`${key} is too long.`);
      filters[key] = value;
    }
  }
  return { ...filters, limit: exportMode ? 5001 : limit, offset: exportMode ? 0 : offset };
}

export function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+@\t\r]/.test(text) || (/^-/.test(text) && !/^-?\d+(\.\d+)?$/.test(text))) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function toCsv(columns, rows) {
  const header = columns.map(([, label]) => csvCell(label)).join(',');
  const lines = rows.map((row) => columns.map(([key]) => csvCell(row[key])).join(','));
  return [header, ...lines].join('\r\n');
}
