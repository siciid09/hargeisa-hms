function whereFor(organizationExpression, input, options = {}) {
  const values = [];
  const add = (value) => `$${values.push(value)}`;
  const clauses = [`${organizationExpression} = ${add(input.__organizationId)}`];
  if (options.date && typeof input.from === 'string' && typeof input.to === 'string') {
    clauses.push(`${options.date} >= ${add(input.from)}::date AND ${options.date} < (${add(input.to)}::date + INTERVAL '1 day')`);
  }
  if (options.status && typeof input.status === 'string') clauses.push(`${options.status} = ${add(input.status)}`);
  if (options.facility && typeof input.facilityId === 'string') clauses.push(`${options.facility} = ${add(input.facilityId)}::uuid`);
  if (options.department && typeof input.departmentId === 'string') clauses.push(`${options.department} = ${add(input.departmentId)}::uuid`);
  if (options.provider && typeof input.providerId === 'string') clauses.push(`${options.provider} = ${add(input.providerId)}::uuid`);
  if (options.supplier && typeof input.supplierId === 'string') clauses.push(`${options.supplier} = ${add(input.supplierId)}::uuid`);
  if (options.payer && typeof input.payerId === 'string') clauses.push(`${options.payer} = ${add(input.payerId)}::uuid`);
  if (options.paymentMethod && typeof input.paymentMethod === 'string') clauses.push(`${options.paymentMethod} = ${add(input.paymentMethod)}`);
  if (options.modality && typeof input.modality === 'string') clauses.push(`${options.modality} = ${add(input.modality)}`);
  if (options.search && typeof input.search === 'string') clauses.push(`${options.search} ILIKE ${add(`%${input.search}%`)}`);
  return { where: clauses.join(' AND '), values };
}

export function buildReportQuery(definition, organizationId, input) {
  const f = { ...input, __organizationId: organizationId };
  const make = (sql, org, opts, orderBy = '1, 2') => {
    const { where, values } = whereFor(org, f, opts);
    return { sql: sql.replace('__REPORT_WHERE__', where), values, orderBy };
  };
  const key = `${definition.category}.${definition.type}`;

  switch (key) {
    case 'patients.registrations':
      return make(`SELECT p.medical_record_number,concat_ws(' ',p.first_name,p.middle_name,p.last_name) AS patient_name,coalesce(p.sex_at_birth,'Unknown') AS sex_at_birth,p.status,p.created_at AS registered_at FROM hms.patients p WHERE __REPORT_WHERE__`, 'p.organization_id', { date: 'p.created_at', status: 'p.status', search: `(p.medical_record_number || ' ' || concat_ws(' ',p.first_name,p.middle_name,p.last_name))` }, 'registered_at DESC, medical_record_number');
    case 'patients.demographics':
      return make(`SELECT coalesce(p.sex_at_birth,'Unknown') AS sex_at_birth,CASE WHEN p.date_of_birth IS NULL OR p.date_of_birth_estimated OR p.date_of_birth>CURRENT_DATE THEN 'Unknown' WHEN date_part('year',age(CURRENT_DATE,p.date_of_birth))<18 THEN '0–17' WHEN date_part('year',age(CURRENT_DATE,p.date_of_birth))<40 THEN '18–39' WHEN date_part('year',age(CURRENT_DATE,p.date_of_birth))<65 THEN '40–64' ELSE '65+' END AS age_group,count(*)::int AS patient_count FROM hms.patients p WHERE __REPORT_WHERE__ GROUP BY coalesce(p.sex_at_birth,'Unknown'),age_group`, 'p.organization_id', { date: 'p.created_at' }, 'sex_at_birth, age_group');
    case 'appointments.activity':
      return make(`SELECT a.scheduled_start::date AS appointment_date,a.status,a.appointment_type,count(*)::int AS appointment_count FROM hms.appointments a JOIN hms.facilities f ON f.id=a.facility_id JOIN hms.organizations o ON o.id=f.organization_id JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=f.organization_id WHERE __REPORT_WHERE__ GROUP BY a.scheduled_start::date,a.status,a.appointment_type`, 'o.id', { date: 'a.scheduled_start', status: 'a.status', facility: 'f.id', department: 'a.department_id', provider: 'a.provider_staff_id' }, 'appointment_date DESC, status, appointment_type');
    case 'admissions.activity':
      return make(`SELECT coalesce(a.admission_type,'Unspecified') AS admission_type,a.status,count(*)::int AS admission_count FROM hms.admissions a JOIN hms.patients p ON p.id=a.patient_id WHERE __REPORT_WHERE__ GROUP BY coalesce(a.admission_type,'Unspecified'),a.status`, 'p.organization_id', { date: 'a.admitted_at', status: 'a.status' }, 'admission_type, status');
    case 'admissions.census': {
      const values = [organizationId];
      let facilityFilter = '';
      if (typeof input.facilityId === 'string') {
        values.push(input.facilityId);
        facilityFilter = `AND coalesce(bf.id,ofac.id)=$${values.length}::uuid`;
      }
      const sql = `WITH active AS (
        SELECT a.id,
          coalesce(bf.id,ofac.id) AS facility_id,
          coalesce(bf.name,ofac.name,'Unassigned facility') AS facility_name,
          w.id AS ward_id,
          coalesce(w.name,'Unassigned ward') AS ward_name,
          b.id AS bed_id
        FROM hms.admissions a
        JOIN hms.patients p ON p.id=a.patient_id
        JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
        JOIN hms.facilities ofac ON ofac.id=e.facility_id AND ofac.organization_id=p.organization_id
        LEFT JOIN LATERAL (
          SELECT x.bed_id FROM hms.bed_assignments x
          WHERE x.admission_id=a.id AND x.status='active' AND x.ends_at IS NULL
          ORDER BY x.starts_at DESC,x.id DESC LIMIT 1
        ) ba ON true
        LEFT JOIN hms.beds b ON b.id=ba.bed_id AND EXISTS (
          SELECT 1 FROM hms.wards bw
          JOIN hms.facilities bf2 ON bf2.id=bw.facility_id
          WHERE bw.id=b.ward_id AND bf2.organization_id=p.organization_id
        )
        LEFT JOIN hms.wards w ON w.id=b.ward_id
        LEFT JOIN hms.facilities bf ON bf.id=w.facility_id AND bf.organization_id=p.organization_id
        WHERE a.status='admitted' AND a.discharged_at IS NULL
          AND p.organization_id=$1 ${facilityFilter}
      ), bed_totals AS (
        SELECT w.id AS ward_id,count(b.id)::int AS active_beds
        FROM hms.wards w
        JOIN hms.facilities f ON f.id=w.facility_id AND f.organization_id=$1
        LEFT JOIN hms.beds b ON b.ward_id=w.id AND b.active
        GROUP BY w.id
      )
      SELECT a.facility_name AS facility,a.ward_name AS ward,
        count(*)::int AS admitted_patients,count(a.bed_id)::int AS assigned_beds,
        coalesce(max(bt.active_beds),0)::int AS active_beds
      FROM active a LEFT JOIN bed_totals bt ON bt.ward_id=a.ward_id
      GROUP BY a.facility_id,a.facility_name,a.ward_id,a.ward_name`;
      return { sql, values, orderBy: 'facility, ward' };
    }    case 'clinical.encounters':
      return make(`SELECT coalesce(e.encounter_type,'Unspecified') AS encounter_type,e.status,count(*)::int AS encounter_count FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id JOIN hms.patients p ON p.id=e.patient_id AND p.organization_id=f.organization_id WHERE __REPORT_WHERE__ GROUP BY coalesce(e.encounter_type,'Unspecified'),e.status`, 'f.organization_id', { date: 'coalesce(e.started_at,e.created_at)', status: 'e.status', facility: 'f.id', department: 'e.department_id' }, 'encounter_type, status');
    case 'clinical.conditions':
      return make(`SELECT coalesce(c.category,'Unspecified') AS category,coalesce(c.clinical_status,'Unknown') AS clinical_status,count(*)::int AS condition_count FROM hms.conditions c JOIN hms.patients p ON p.id=c.patient_id WHERE __REPORT_WHERE__ GROUP BY coalesce(c.category,'Unspecified'),coalesce(c.clinical_status,'Unknown')`, 'p.organization_id', { date: 'c.recorded_at' }, 'category, clinical_status');
    case 'pharmacy.orders':
      return make(`SELECT m.status,count(*)::int AS order_count FROM hms.medication_requests m JOIN hms.patients p ON p.id=m.patient_id WHERE __REPORT_WHERE__ GROUP BY m.status`, 'p.organization_id', { date: 'm.authored_at', status: 'm.status' }, 'status');
    case 'pharmacy.dispensing':
      return make(`SELECT d.status,count(*)::int AS dispense_count,coalesce(sum(d.quantity),0)::numeric(18,3)::text AS quantity_dispensed FROM hms.medication_dispenses d JOIN hms.patients p ON p.id=d.patient_id WHERE __REPORT_WHERE__ GROUP BY d.status`, 'p.organization_id', { date: 'd.dispensed_at', status: 'd.status' }, 'status');
    case 'pharmacy.administrations':
      return make(`SELECT m.status,count(*)::int AS administration_count FROM hms.medication_administrations m JOIN hms.patients p ON p.id=m.patient_id WHERE __REPORT_WHERE__ GROUP BY m.status`, 'p.organization_id', { date: 'm.administered_at', status: 'm.status' }, 'status');
    case 'laboratory.orders':
      return make(`SELECT l.status,count(*)::int AS order_count FROM hms.lab_orders l JOIN hms.patients p ON p.id=l.patient_id WHERE __REPORT_WHERE__ GROUP BY l.status`, 'p.organization_id', { date: 'l.ordered_at', status: 'l.status' }, 'status');
    case 'laboratory.specimens':
      return make(`SELECT s.status,count(*)::int AS specimen_count FROM hms.specimens s JOIN hms.patients p ON p.id=s.patient_id WHERE __REPORT_WHERE__ GROUP BY s.status`, 'p.organization_id', { date: 'coalesce(s.collected_at,s.created_at)', status: 's.status' }, 'status');
    case 'laboratory.results':
      return make(`SELECT coalesce(r.result_status,'Unknown') AS result_status,r.critical_result AS critical,count(*)::int AS result_count FROM hms.lab_results r JOIN hms.patients p ON p.id=r.patient_id WHERE __REPORT_WHERE__ GROUP BY coalesce(r.result_status,'Unknown'),r.critical_result`, 'p.organization_id', { date: 'coalesce(r.resulted_at,r.created_at)' }, 'result_status, critical');
    case 'laboratory.turnaround':
      return make(`SELECT count(*)::int AS result_count,coalesce(round(avg(extract(epoch FROM (l.completed_at-l.ordered_at))/3600)::numeric,2),0)::text AS average_turnaround_hours FROM hms.lab_orders l JOIN hms.patients p ON p.id=l.patient_id WHERE __REPORT_WHERE__ AND l.completed_at IS NOT NULL AND l.ordered_at IS NOT NULL AND l.completed_at>=l.ordered_at`, 'p.organization_id', { date: 'l.ordered_at' }, 'result_count DESC');
    case 'radiology.orders':
      return make(`SELECT coalesce(i.modality,'Unspecified') AS modality,i.status,count(*)::int AS order_count FROM hms.imaging_orders i JOIN hms.patients p ON p.id=i.patient_id AND p.organization_id=i.organization_id WHERE __REPORT_WHERE__ GROUP BY coalesce(i.modality,'Unspecified'),i.status`, 'i.organization_id', { date: 'coalesce(i.performed_at,i.scheduled_at)', status: 'i.status', modality: 'i.modality' }, 'modality, status');
    case 'radiology.reports':
      return make(`SELECT r.status,count(*) FILTER (WHERE r.is_critical)::int AS critical_count,count(*)::int AS report_count FROM hms.imaging_reports r JOIN hms.patients p ON p.id=r.patient_id AND p.organization_id=r.organization_id WHERE __REPORT_WHERE__ GROUP BY r.status`, 'r.organization_id', { date: 'coalesce(r.issued_at,r.verified_at)', status: 'r.status' }, 'status');
    case 'nursing.tasks':
      return make(`SELECT coalesce(t.task_type,'Unspecified') AS task_type,t.status,count(*)::int AS task_count FROM hms.nursing_tasks t JOIN hms.patients p ON p.id=t.patient_id WHERE __REPORT_WHERE__ GROUP BY coalesce(t.task_type,'Unspecified'),t.status`, 'p.organization_id', { date: 't.created_at', status: 't.status' }, 'task_type, status');
    case 'nursing.assessments':
      return make(`SELECT coalesce(a.assessment_type,'Unspecified') AS assessment_type,coalesce(a.workflow_status,'Unknown') AS workflow_status,count(*)::int AS assessment_count FROM hms.nursing_assessments a JOIN hms.patients p ON p.id=a.patient_id WHERE __REPORT_WHERE__ GROUP BY coalesce(a.assessment_type,'Unspecified'),coalesce(a.workflow_status,'Unknown')`, 'p.organization_id', { date: 'a.assessed_at' }, 'assessment_type, workflow_status');
    case 'nursing.observations':
      return make(`SELECT coalesce(o.category,'Unspecified') AS category,o.status,count(*)::int AS observation_count FROM hms.observations o JOIN hms.patients p ON p.id=o.patient_id WHERE __REPORT_WHERE__ GROUP BY coalesce(o.category,'Unspecified'),o.status`, 'p.organization_id', { date: 'o.observed_at', status: 'o.status' }, 'category, status');
    case 'nursing.handovers':
      return make(`SELECT coalesce(h.handover_type,'Unspecified') AS handover_type,CASE WHEN h.acknowledged_at IS NULL THEN 'Pending' ELSE 'Acknowledged' END AS acknowledgement,count(*)::int AS handover_count FROM hms.clinical_handovers h JOIN hms.patients p ON p.id=h.patient_id WHERE __REPORT_WHERE__ GROUP BY coalesce(h.handover_type,'Unspecified'),CASE WHEN h.acknowledged_at IS NULL THEN 'Pending' ELSE 'Acknowledged' END`, 'p.organization_id', { date: 'h.handed_over_at' }, 'handover_type, acknowledgement');
    case 'billing.invoices':
      return make(`SELECT i.currency,i.status,count(*)::int AS invoice_count,coalesce(sum(i.total_amount),0)::numeric(18,2)::text AS total_amount,coalesce(sum(i.paid_amount),0)::numeric(18,2)::text AS paid_amount,coalesce(sum(i.balance_amount),0)::numeric(18,2)::text AS balance_amount FROM hms.invoices i WHERE __REPORT_WHERE__ GROUP BY i.currency,i.status`, 'i.organization_id', { date: 'i.invoice_date', status: 'i.status' }, 'currency, status');
    case 'billing.payments':
      return make(`SELECT p.currency,p.payment_method,p.status,count(*)::int AS payment_count,coalesce(sum(p.amount),0)::numeric(18,2)::text AS amount FROM hms.payments p WHERE __REPORT_WHERE__ GROUP BY p.currency,p.payment_method,p.status`, 'p.organization_id', { date: 'p.paid_at', paymentMethod: 'p.payment_method' }, 'currency, payment_method, status');
    case 'billing.outstanding':
      return make(`SELECT i.currency,count(*)::int AS invoice_count,coalesce(sum(i.balance_amount),0)::numeric(18,2)::text AS balance_amount FROM hms.invoices i WHERE __REPORT_WHERE__ AND i.balance_amount>0 AND i.status IN ('issued','partially_paid') GROUP BY i.currency`, 'i.organization_id', { date: 'i.invoice_date' }, 'currency');
    case 'insurance.claims':
      return make(`SELECT coalesce(py.name,'Unknown payer') AS payer,c.status,count(*)::int AS claim_count,coalesce(sum(c.claimed_amount),0)::numeric(18,2)::text AS claimed_amount,coalesce(sum(c.approved_amount),0)::numeric(18,2)::text AS approved_amount,coalesce(sum(c.rejected_amount),0)::numeric(18,2)::text AS rejected_amount FROM hms.claims c LEFT JOIN hms.patient_coverages pc ON pc.organization_id=c.organization_id AND pc.id=c.coverage_id LEFT JOIN hms.payers py ON py.organization_id=pc.organization_id AND py.id=pc.payer_id WHERE __REPORT_WHERE__ GROUP BY coalesce(py.name,'Unknown payer'),c.status`, 'c.organization_id', { date: 'c.claim_date', status: 'c.status', payer: 'py.id' }, 'payer, status');
    case 'expenses.activity':
      return make(`SELECT coalesce(e.category,'Uncategorized') AS category,e.currency,e.status,count(*)::int AS expense_count,coalesce(sum(e.amount),0)::numeric(18,2)::text AS amount FROM hms.expenses e WHERE __REPORT_WHERE__ GROUP BY coalesce(e.category,'Uncategorized'),e.currency,e.status`, 'e.organization_id', { date: 'e.expense_date', status: 'e.status', department: 'e.department_id', supplier: 'e.supplier_id' }, 'category, currency, status');
    case 'procurement.orders':
    case 'procurement.suppliers':
      return make(`SELECT coalesce(s.name,'Unassigned supplier') AS supplier,p.currency,p.status,count(*)::int AS order_count,coalesce(sum(p.total_amount),0)::numeric(18,2)::text AS total_amount FROM hms.purchase_orders p LEFT JOIN hms.suppliers s ON s.organization_id=p.organization_id AND s.id=p.supplier_id WHERE __REPORT_WHERE__ GROUP BY coalesce(s.name,'Unassigned supplier'),p.currency,p.status`, 'p.organization_id', { date: 'p.ordered_at', status: 'p.status', department: 'p.department_id', supplier: 'p.supplier_id' }, 'supplier, currency, status');
    case 'procurement.receipts':
    case 'inventory.receipts':
      return make(`SELECT g.status,count(DISTINCT g.id)::int AS receipt_count,coalesce(sum(gi.quantity_received),0)::numeric(18,3)::text AS quantity_received,coalesce(sum(gi.quantity_rejected),0)::numeric(18,3)::text AS quantity_rejected FROM hms.goods_receipts g LEFT JOIN hms.goods_receipt_items gi ON gi.goods_receipt_id=g.id AND gi.organization_id=g.organization_id WHERE __REPORT_WHERE__ GROUP BY g.status`, 'g.organization_id', { date: 'g.received_at', status: 'g.status' }, 'status');
    case 'inventory.balances':
      return make(`SELECT i.name AS item,coalesce(l.name,il.name) AS location,i.unit_of_measure AS unit,coalesce(sum(sb.quantity_on_hand),0)::numeric(18,3)::text AS quantity_on_hand,coalesce(sum(sb.quantity_reserved),0)::numeric(18,3)::text AS quantity_reserved,coalesce(sum(sb.quantity_on_hand-sb.quantity_reserved),0)::numeric(18,3)::text AS quantity_available FROM hms.inventory_items i JOIN hms.stock_balances sb ON sb.item_id=i.id JOIN hms.inventory_locations il ON il.id=sb.inventory_location_id JOIN hms.facilities f ON f.id=il.facility_id AND f.organization_id=i.organization_id LEFT JOIN hms.locations l ON l.id=il.location_id WHERE __REPORT_WHERE__ GROUP BY i.name,coalesce(l.name,il.name),i.unit_of_measure`, 'i.organization_id', { facility: 'f.id', search: `i.name` }, 'item, location');
    case 'inventory.movements':
      return make(`SELECT t.transaction_type,count(*)::int AS transaction_count,coalesce(sum(t.quantity),0)::numeric(18,3)::text AS quantity FROM hms.stock_transactions t JOIN hms.inventory_items i ON i.id=t.item_id LEFT JOIN hms.inventory_locations fil ON fil.id=t.from_location_id LEFT JOIN hms.facilities ff ON ff.id=fil.facility_id AND ff.organization_id=i.organization_id LEFT JOIN hms.inventory_locations til ON til.id=t.to_location_id LEFT JOIN hms.facilities tf ON tf.id=til.facility_id AND tf.organization_id=i.organization_id WHERE __REPORT_WHERE__ AND (t.from_location_id IS NULL OR ff.id IS NOT NULL) AND (t.to_location_id IS NULL OR tf.id IS NOT NULL) GROUP BY t.transaction_type`, 'i.organization_id', { date: 't.performed_at', status: 't.transaction_type', facility: 'coalesce(ff.id,tf.id)' }, 'transaction_type');
    case 'inventory.expiring':
      return make(`SELECT i.name AS item,b.batch_number, b.expiry_date,coalesce(sum(sb.quantity_on_hand-sb.quantity_reserved),0)::numeric(18,3)::text AS quantity_on_hand,i.unit_of_measure AS unit FROM hms.inventory_batches b JOIN hms.inventory_items i ON i.id=b.item_id JOIN hms.stock_balances sb ON sb.batch_id=b.id AND sb.item_id=i.id JOIN hms.inventory_locations il ON il.id=sb.inventory_location_id JOIN hms.facilities f ON f.id=il.facility_id AND f.organization_id=i.organization_id WHERE __REPORT_WHERE__ AND b.expiry_date IS NOT NULL AND sb.quantity_on_hand>sb.quantity_reserved GROUP BY i.name,b.batch_number,b.expiry_date,i.unit_of_measure`, 'i.organization_id', { date: 'b.expiry_date', facility: 'f.id' }, 'expiry_date, item');
    case 'inventory.requisitions':
      return make(`SELECT r.status,count(*)::int AS requisition_count FROM hms.stock_requisitions r JOIN hms.departments d ON d.id=r.requesting_department_id JOIN hms.facilities f ON f.id=d.facility_id WHERE __REPORT_WHERE__ GROUP BY r.status`, 'f.organization_id', { date: 'r.requested_at', status: 'r.status', department: 'r.requesting_department_id' }, 'status');
    case 'suppliers.activity':
      return make(`SELECT s.status,count(*)::int AS supplier_count FROM hms.suppliers s WHERE __REPORT_WHERE__ GROUP BY s.status`, 's.organization_id', { date: 's.created_at', status: 's.status' }, 'status');
    default:
      throw new Error('Report type is not available.');
  }
}

