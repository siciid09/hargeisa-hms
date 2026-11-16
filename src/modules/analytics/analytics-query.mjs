import { validAnalyticsSourceKey } from './analytics-rules.mjs';

const define = (key, category, label, permissions, from, organization, occurredAt, status = null, extraBreakdown = null, amount = null, currency = null, dateOnly = false, moneyPredicate = 'TRUE') => ({
  key, category, label, permissions, from, organization, occurredAt, status, extraBreakdown, amount, currency, dateOnly, moneyPredicate,
});

export const ANALYTICS_SOURCES = [
  define('patients', 'overview', 'Patient registrations', ['patients.read'], 'hms.patients p', 'p.organization_id', 'p.created_at', 'p.status'),
  define('appointments', 'overview', 'Appointments', ['appointments.read'], 'hms.appointments a JOIN hms.facilities f ON f.id=a.facility_id JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=f.organization_id', 'f.organization_id', 'a.scheduled_start', 'a.status', 'coalesce(a.appointment_type,\'Unspecified\')'),
  define('admissions', 'overview', 'Admissions', ['admissions.read'], 'hms.admissions a JOIN hms.patients p ON p.id=a.patient_id', 'p.organization_id', 'a.admitted_at', 'a.status'),
  define('discharges', 'overview', 'Discharges', ['discharges.read'], 'hms.discharges d JOIN hms.patients p ON p.id=d.patient_id', 'p.organization_id', 'd.discharged_at'),
  define('encounters', 'clinical', 'Encounters', ['encounters.read'], 'hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id JOIN hms.patients p ON p.id=e.patient_id AND p.organization_id=f.organization_id', 'f.organization_id', 'coalesce(e.started_at,e.created_at)', 'e.status', 'coalesce(e.encounter_type,\'Unspecified\')'),
  define('medicationOrders', 'pharmacy', 'Medication orders', ['medication_requests.read'], 'hms.medication_requests m JOIN hms.patients p ON p.id=m.patient_id', 'p.organization_id', 'm.authored_at', 'm.status'),
  define('dispenses', 'pharmacy', 'Medication dispenses', ['medication_dispenses.read'], 'hms.medication_dispenses d JOIN hms.patients p ON p.id=d.patient_id', 'p.organization_id', 'd.dispensed_at', 'd.status'),
  define('medicationAdministrations', 'nursing', 'Medication administrations', ['medication_administrations.read'], 'hms.medication_administrations m JOIN hms.patients p ON p.id=m.patient_id', 'p.organization_id', 'm.administered_at', 'm.status'),
  define('labOrders', 'laboratory', 'Laboratory orders', ['lab_orders.read'], 'hms.lab_orders l JOIN hms.patients p ON p.id=l.patient_id', 'p.organization_id', 'l.ordered_at', 'l.status'),
  define('specimens', 'laboratory', 'Specimens', ['specimens.read'], 'hms.specimens s JOIN hms.patients p ON p.id=s.patient_id', 'p.organization_id', 'coalesce(s.collected_at,s.created_at)', 's.status'),
  define('labResults', 'laboratory', 'Laboratory results', ['lab_results.read'], 'hms.lab_results r JOIN hms.patients p ON p.id=r.patient_id', 'p.organization_id', 'coalesce(r.resulted_at,r.created_at)', 'r.result_status'),
  define('imagingOrders', 'radiology', 'Imaging orders', ['imaging_orders.read'], 'hms.imaging_orders i JOIN hms.patients p ON p.id=i.patient_id AND p.organization_id=i.organization_id', 'i.organization_id', 'coalesce(i.performed_at,i.scheduled_at)', 'i.status', 'coalesce(i.modality,\'Unspecified\')'),
  define('imagingReports', 'radiology', 'Imaging reports', ['imaging_reports.read'], 'hms.imaging_reports r JOIN hms.patients p ON p.id=r.patient_id AND p.organization_id=r.organization_id', 'r.organization_id', 'coalesce(r.issued_at,r.verified_at)', 'r.status'),
  define('nursingTasks', 'nursing', 'Nursing tasks', ['nursing_tasks.read'], 'hms.nursing_tasks t JOIN hms.patients p ON p.id=t.patient_id', 'p.organization_id', 't.created_at', 't.status', 'coalesce(t.task_type,\'Unspecified\')'),
  define('nursingAssessments', 'nursing', 'Nursing assessments', ['nursing_assessments.read'], 'hms.nursing_assessments a JOIN hms.patients p ON p.id=a.patient_id', 'p.organization_id', 'a.assessed_at'),
  define('clinicalHandovers', 'nursing', 'Clinical handovers', ['clinical_handovers.read'], 'hms.clinical_handovers h JOIN hms.patients p ON p.id=h.patient_id', 'p.organization_id', 'h.handed_over_at'),
  define('invoices', 'finance', 'Invoices', ['billing.reports.read'], 'hms.invoices i', 'i.organization_id', 'i.invoice_date', 'i.status', null, 'i.total_amount', 'i.currency', true, "i.status IN ('issued','partially_paid','paid')"),
  define('payments', 'finance', 'Payments received', ['billing.reports.read'], 'hms.payments p', 'p.organization_id', 'p.paid_at', 'p.status', null, 'p.amount', 'p.currency', false, "p.status='completed'"),
  define('expenses', 'finance', 'Expenses', ['expenses.reports.read'], 'hms.expenses e', 'e.organization_id', 'e.expense_date', 'e.status', 'coalesce(e.category,\'Uncategorized\')', 'e.amount', 'e.currency', true),
  define('claims', 'finance', 'Insurance claims', ['claims.read'], 'hms.claims c LEFT JOIN hms.invoices inv ON inv.id=c.invoice_id AND inv.organization_id=c.organization_id', 'c.organization_id', 'c.claim_date', 'c.status', null, 'c.claimed_amount', 'inv.currency', true, 'inv.currency IS NOT NULL'),
  define('purchaseOrders', 'supply', 'Purchase orders', ['purchase_orders.read'], 'hms.purchase_orders p', 'p.organization_id', 'p.ordered_at', 'p.status', null, 'p.total_amount', 'p.currency'),
  define('stockTransactions', 'supply', 'Inventory movements', ['inventory_items.read', 'stock_transactions.read'], 'hms.stock_transactions t JOIN hms.inventory_items i ON i.id=t.item_id LEFT JOIN hms.inventory_locations fil ON fil.id=t.from_location_id LEFT JOIN hms.facilities ff ON ff.id=fil.facility_id AND ff.organization_id=i.organization_id LEFT JOIN hms.inventory_locations til ON til.id=t.to_location_id LEFT JOIN hms.facilities tf ON tf.id=til.facility_id AND tf.organization_id=i.organization_id', 'i.organization_id', 't.performed_at', 't.transaction_type'),
];

export function getAnalyticsSources(permissionCodes = []) {
  const grants = permissionCodes instanceof Set ? permissionCodes : new Set(permissionCodes);
  return ANALYTICS_SOURCES.filter((source) => source.permissions.every((permission) => grants.has(permission)));
}

export function buildAnalyticsSourceQuery(sourceKey, organizationId, period) {
  const source = ANALYTICS_SOURCES.find((item) => item.key === sourceKey);
  if (!source || !validAnalyticsSourceKey(sourceKey, ANALYTICS_SOURCES.map((item) => item.key))) throw new Error('Analytics source is not available.');
  const statusSelection = source.status ? `${source.status}::text` : 'NULL::text';
  const amountSelection = source.amount ? `${source.amount}::numeric` : 'NULL::numeric';
  const currencySelection = source.currency ? `coalesce(${source.currency}::text,'Unspecified')` : 'NULL::text';
  const moneyEligibility = source.moneyPredicate ?? 'TRUE';
  const dimensionSelection = source.extraBreakdown ? `(${source.extraBreakdown})::text` : 'NULL::text';
  const eventDate = source.dateOnly ? `${source.occurredAt}::date` : `(${source.occurredAt} AT TIME ZONE $6)::date`;
  const occurredAt = source.dateOnly ? `${source.occurredAt}::timestamp` : source.occurredAt;
  const lowerBound = source.dateOnly ? '$4::date' : '($4::date::timestamp AT TIME ZONE $6)';
  const upperBound = source.dateOnly ? '($3::date + 1)' : '(($3::date + 1)::timestamp AT TIME ZONE $6)';
  const extraTenantGuard = source.key === 'stockTransactions'
    ? 'AND (t.from_location_id IS NULL OR ff.id IS NOT NULL) AND (t.to_location_id IS NULL OR tf.id IS NOT NULL)'
    : '';
  const breakdowns = [];
  if (source.status) breakdowns.push(`SELECT 'status'::text AS kind, coalesce(status,'Unknown') AS label, count(*)::text AS value, NULL::text AS previous_value, NULL::text AS currency, NULL::text AS money_status, NULL::text AS current_amount, NULL::text AS previous_amount FROM source_rows WHERE event_day BETWEEN $2::date AND $3::date GROUP BY coalesce(status,'Unknown')`);
  if (source.extraBreakdown) breakdowns.push(`SELECT 'breakdown'::text AS kind, coalesce(dimension,'Unspecified') AS label, count(*)::text AS value, NULL::text AS previous_value, NULL::text AS currency, NULL::text AS money_status, NULL::text AS current_amount, NULL::text AS previous_amount FROM source_rows WHERE event_day BETWEEN $2::date AND $3::date GROUP BY coalesce(dimension,'Unspecified')`);
  const financial = source.amount && source.currency
    ? `UNION ALL SELECT 'money'::text AS kind, currency AS label, count(*) FILTER (WHERE event_day BETWEEN $2::date AND $3::date)::text AS value, count(*) FILTER (WHERE event_day BETWEEN $4::date AND $5::date)::text AS previous_value, currency, coalesce(status,'Unknown') AS money_status, coalesce(sum(amount) FILTER (WHERE event_day BETWEEN $2::date AND $3::date),0)::numeric(18,2)::text AS current_amount, coalesce(sum(amount) FILTER (WHERE event_day BETWEEN $4::date AND $5::date),0)::numeric(18,2)::text AS previous_amount FROM source_rows WHERE money_eligible GROUP BY currency,coalesce(status,'Unknown')`
    : '';
  const sql = `
    WITH source_rows AS (
      SELECT ${eventDate} AS event_day,
        ${statusSelection} AS status,
        ${dimensionSelection} AS dimension,
        ${amountSelection} AS amount,
        ${currencySelection} AS currency,
        (${moneyEligibility}) AS money_eligible,
        ${occurredAt} AS occurred_at,
        $6::text AS organization_timezone
      FROM ${source.from}
      WHERE ${source.organization} = $1::uuid
        AND ${source.occurredAt} >= ${lowerBound}
        AND ${source.occurredAt} < ${upperBound}
        ${extraTenantGuard}
    ), summary AS (
      SELECT count(*) FILTER (WHERE event_day BETWEEN $2::date AND $3::date)::text AS current_value,
        count(*) FILTER (WHERE event_day BETWEEN $4::date AND $5::date)::text AS previous_value
      FROM source_rows
    ), trend AS (
      SELECT to_char(date_trunc($7::text, ${source.dateOnly ? 'occurred_at' : 'occurred_at AT TIME ZONE $6'})::date,'YYYY-MM-DD') AS label,
        count(*)::text AS value
      FROM source_rows
      WHERE event_day BETWEEN $2::date AND $3::date
      GROUP BY 1
    )
    SELECT 'summary'::text AS kind, NULL::text AS label, current_value AS value,
      previous_value, NULL::text AS currency, NULL::text AS money_status, NULL::text AS current_amount, NULL::text AS previous_amount
    FROM summary
    UNION ALL
    SELECT 'trend'::text, label, value, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text FROM trend
    ${breakdowns.length ? `UNION ALL ${breakdowns.join(' UNION ALL ')}` : ''}
    ${financial}
  `;
  return {
    sql,
    values: [organizationId, period.from, period.to, period.previousFrom, period.previousTo, period.timeZone, period.granularity === 'day' ? 'day' : period.granularity],
  };
}
