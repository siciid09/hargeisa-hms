const state = {
  organizationId: 'a0000000-0000-4000-8000-000000000001',
  patientId: 'a2000000-0000-4000-8000-000000000001',
  serviceRequestId: 'ac000000-0000-4000-8000-000000000001',
  testId: 'ab000000-0000-4000-8000-000000000001',
  test: {
    id: 'ab000000-0000-4000-8000-000000000001',
    organization_id: 'a0000000-0000-4000-8000-000000000001',
    code: 'CBC',
    name: 'Complete Blood Count',
    specimen_type: 'Blood',
    active: true,
  },
  orders: new Map(),
  items: [],
};

export function resetLaboratoryOrderRegressionDb() {
  state.orders.clear();
  state.items = [];
}

function result(rows = []) {
  return { rows, rowCount: rows.length };
}

function orderRow(order) {
  if (!order) return null;
  const itemNames = state.items
    .filter((item) => item.lab_order_id === order.id)
    .map((item) => item.test_name_snapshot);
  return {
    ...order,
    patient_name: 'Regression Patient',
    medical_record_number: 'MRN-TEST',
    test_names: itemNames.join(', '),
  };
}

export async function query(sql, values = []) {
  const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();

  if (normalized.includes('select exists') && normalized.includes('from hms.patients')) {
    return result([{ exists: values[0] === state.patientId && values[1] === state.organizationId }]);
  }
  if (normalized.includes('select exists') && normalized.includes('from hms.service_requests')) {
    return result([{ exists: values[0] === state.serviceRequestId && values[1] === state.organizationId && values[2] === state.patientId }]);
  }
  if (normalized.includes('select exists') && normalized.includes('from hms.lab_test_catalog')) {
    return result([{ exists: values[0] === state.testId && values[1] === state.organizationId }]);
  }
  if (normalized.startsWith('select') && normalized.includes('from hms.lab_orders lo')) {
    if (!normalized.includes('lo.specimen_required')) throw new Error('Order load omitted specimen_required.');
    if (normalized.includes('where lo.id = $1')
      && !['lo.submitted_at', 'lo.completed_at', 'lo.cancelled_at'].every((column) => normalized.includes(column))) {
      throw new Error('Order detail load omitted lifecycle timestamps.');
    }
    const order = normalized.includes('where lo.id = $1')
      ? state.orders.get(values[0])
      : [...state.orders.values()].find((item) => item.service_request_id === values[0]);
    return order ? result([orderRow(order)]) : result();
  }
  if (normalized.startsWith('update hms.lab_orders set')) {
    if (!normalized.includes('specimen_required = $5')) throw new Error('Draft update did not persist specimen_required through $5.');
    if (!normalized.slice(normalized.indexOf('returning')).includes('specimen_required')) throw new Error('Draft update did not return specimen_required.');
    const order = state.orders.get(values[6]);
    if (!order || order.status !== 'draft') return result();
    Object.assign(order, {
      service_request_id: values[0],
      patient_id: values[1],
      encounter_id: values[2],
      ordered_at: values[3],
      specimen_required: values[4],
      instructions: values[5],
    });
    return result([orderRow(order)]);
  }

  throw new Error(`Unexpected regression-test SQL: ${normalized}`);
}

async function clientQuery(sql, values = []) {
  const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
  if (normalized.startsWith('insert into hms.lab_orders')) {
    if (!normalized.includes('specimen_required')) throw new Error('Create insert omitted specimen_required.');
    if (!normalized.slice(normalized.indexOf('returning')).includes('specimen_required')) throw new Error('Create insert did not return specimen_required.');
    const order = {
      id: 'order-1',
      service_request_id: values[0],
      patient_id: values[1],
      encounter_id: values[2],
      test_id: values[3],
      status: values[4] ?? 'draft',
      ordered_at: values[5] ?? new Date('2026-01-01T00:00:00.000Z'),
      specimen_required: values[6] ?? true,
      instructions: values[7] ?? null,
    };
    state.orders.set(order.id, order);
    return result([order]);
  }
  if (normalized.startsWith('insert into hms.lab_order_items')) {
    if (!normalized.includes('specimen_type_snapshot') || !normalized.includes('specimen_type')) {
      throw new Error('Order item insert omitted the catalog specimen type snapshot.');
    }
    const [labOrderId, testId, organizationId] = values;
    const test = testId === state.testId && organizationId === state.organizationId && state.test.active
      ? state.test
      : null;
    if (!test) return result();
    const item = {
      id: 'item-1',
      lab_order_id: labOrderId,
      test_id: test.id,
      test_code_snapshot: test.code,
      test_name_snapshot: test.name,
      specimen_type_snapshot: test.specimen_type,
    };
    state.items.push(item);
    return result([item]);
  }
  throw new Error(`Unexpected regression-test transaction SQL: ${normalized}`);
}

export async function transaction(callback) {
  return callback({ query: clientQuery });
}

export async function writeAuditEvent() {}

export function getLaboratoryOrderRegressionState() {
  return state;
}
