export type HospitalNavigationItem = {
  label: string;
  href: string;
  icon: string;
  requiredPermissions?: string[];
  requiredAnyPermissions?: string[];
};

export type HospitalNavigationSection = {
  label: string;
  items: HospitalNavigationItem[];
};

export const hospitalNavigation: HospitalNavigationSection[] = [
  { label: 'OVERVIEW', items: [{ label: 'Dashboard', href: '/dashboard', icon: 'grid' }, { label: 'My Schedule', href: '/my-schedule', icon: 'calendar' }] },
  {
    label: 'CLINICAL',
    items: [
      { label: 'Patients', href: '/patients', icon: 'users', requiredPermissions: ['patients.read'] },
      // OPD flow: check in, call next, finish the consult and send the patient on.
      { label: 'My Queue', href: '/queues/work', icon: 'queue', requiredPermissions: ['queue_entries.read'] },
      { label: 'Appointments', href: '/appointments', icon: 'calendar-check', requiredPermissions: ['appointments.read'] },
      { label: 'Admissions & Discharge', href: '/admissions', icon: 'bed', requiredPermissions: ['admissions.read'] },
      { label: 'Discharge', href: '/discharges', icon: 'door-exit', requiredPermissions: ['admissions.read'] },
      { label: 'Nursing', href: '/nursing', icon: 'nurse', requiredPermissions: ['nursing_workspace.read'] },
      { label: 'Patient Transfers', href: '/patient-transfers', icon: 'transfer', requiredAnyPermissions: ['patient_transfers.read', 'admissions.read'] },
      // The workspace needs emergency_events.read; triage alone only shows an "access unavailable" panel.
      { label: 'Emergency / Triage', href: '/emergency', icon: 'siren', requiredPermissions: ['emergency_events.read'] },
      { label: 'Surgery', href: '/surgery', icon: 'scalpel', requiredPermissions: ['surgery.read'] },
      { label: 'Maternity', href: '/maternity', icon: 'baby', requiredPermissions: ['maternity.read'] },
      { label: 'ICU / Critical Care', href: '/icu', icon: 'heart-monitor', requiredAnyPermissions: ['icu_admissions.read', 'icu_beds.read', 'icu_monitoring.read', 'icu_care.read'] },
      { label: 'Blood Bank / Transfusion', href: '/blood-bank', icon: 'droplet', requiredAnyPermissions: ['blood_donors.read', 'blood_donations.read', 'blood_units.read', 'blood_requests.read', 'blood_transfusions.read', 'blood_traceability.read', 'blood_policies.read'] },
      { label: 'Ambulance / Transport', href: '/transport', icon: 'ambulance', requiredPermissions: ['ambulance.read'] },
      { label: 'Medical Gas', href: '/medical-gas', icon: 'cylinder', requiredPermissions: ['medical_gas.read'] },
      { label: 'Referrals', href: '/referrals', icon: 'share', requiredPermissions: ['patients.read'], requiredAnyPermissions: ['referrals.read'] },
      { label: 'Queue Management', href: '/queues', icon: 'ticket', requiredAnyPermissions: ['queues.read', 'queue_entries.read'] },
      { label: 'Service Requests', href: '/service-requests', icon: 'clipboard', requiredPermissions: ['service_requests.read'] },
      { label: 'Care Plans', href: '/care-plans', icon: 'target', requiredAnyPermissions: ['care_plans.read', 'care_plans.create'] },
      {
        label: 'Pharmacy', href: '/pharmacy', icon: 'medication', requiredAnyPermissions: [
          'medications.read', 'medication_requests.read', 'medication_dispenses.read', 'medication_administrations.read',
        ],
      },
      {
        label: 'Laboratory', href: '/laboratory', icon: 'flask', requiredAnyPermissions: [
          'lab_orders.read', 'specimens.read', 'lab_results.read', 'lab_test_catalog.read',
        ],
      },
      {
        label: 'Radiology', href: '/radiology', icon: 'scan', requiredAnyPermissions: [
          'imaging_orders.read', 'imaging_studies.read', 'imaging_reports.read',
        ],
      },
      {
        label: 'Medical Records', href: '/clinical', icon: 'folder', requiredPermissions: ['patients.read'], requiredAnyPermissions: [
          'encounters.read', 'encounters.create', 'clinical_notes.read', 'clinical_notes.create',
          'allergies.read', 'allergies.create', 'conditions.read', 'conditions.create',
          'medications.read', 'medications.create', 'medication_requests.read', 'medication_requests.create',
          'medication_administrations.read', 'medication_administrations.create', 'medication_dispenses.read',
          'medication_dispenses.create', 'clinical_handovers.read', 'clinical_handovers.create',
          'procedures.read', 'procedures.create', 'observations.read', 'audit.read',
        ],
      },
      { label: 'Clinical Handovers', href: '/clinical-handovers', icon: 'handshake', requiredPermissions: ['patients.read'], requiredAnyPermissions: ['clinical_handovers.read', 'clinical_handovers.create'] },
      { label: 'Procedures', href: '/procedures', icon: 'syringe', requiredPermissions: ['patients.read'], requiredAnyPermissions: ['procedures.read', 'procedures.create'] },
      {
        label: 'Doctors & Providers', href: '/doctors-providers', icon: 'doctor',
        requiredPermissions: ['staff.read', 'staff.department_assignment.read', 'departments.read', 'facilities.read'],
      },
    ],
  },
  {
    label: 'FINANCE',
    items: [
      // Cashier: find a patient, see what they owe, take payment, print the receipt.
      { label: 'Patient Bill', href: '/billing/patients', icon: 'receipt', requiredPermissions: ['billing.read', 'patients.read'] },
      { label: 'Daily Cash-up', href: '/billing/cash-up', icon: 'cash', requiredPermissions: ['billing.cashup.read'] },
      {
        label: 'Billing', href: '/billing', icon: 'invoice', requiredAnyPermissions: [
          'billing.read', 'billing.accounts.read', 'billing.accounts.create', 'billing.services.read',
          'billing.services.create', 'billing.pricing.read', 'billing.pricing.create', 'billing.charges.read',
          'billing.charges.create', 'billing.invoices.read', 'billing.invoices.create', 'billing.payments.read',
          'billing.reports.read',
        ],
      },
      {
        label: 'Payments', href: '/payments', icon: 'card', requiredAnyPermissions: [
          'billing.payments.read',
        ],
      },
      {
        label: 'Insurance', href: '/insurance', icon: 'shield', requiredAnyPermissions: [
          'payers.read', 'payers.create', 'patient_coverages.read', 'patient_coverages.create',
          'insurance_eligibility.read', 'insurance_eligibility.check', 'claims.read', 'claims.create',
        ],
      },
      { label: 'Expenses', href: '/expenses', icon: 'wallet', requiredPermissions: ['expenses.read'] },
    ],
  },
  {
    label: 'OPERATIONS',
    items: [
      { label: 'Equipment', href: '/equipment', icon: 'tool', requiredPermissions: ['assets.read'] },
      { label: 'Asset Maintenance', href: '/asset-maintenance', icon: 'wrench', requiredPermissions: ['asset_maintenance.read'] },
      { label: 'Staff Scheduling', href: '/staff-scheduling', icon: 'calendar-clock', requiredPermissions: ['staff_scheduling.read'] },
      { label: 'Attendance', href: '/attendance', icon: 'fingerprint', requiredPermissions: ['attendance.read'] },
      { label: 'Housekeeping', href: '/housekeeping', icon: 'broom', requiredPermissions: ['housekeeping.read'] },
      { label: 'Dietary / Nutrition', href: '/dietary', icon: 'utensils', requiredPermissions: ['dietary.read'] },
      { label: 'Leave Requests', href: '/leave-requests', icon: 'plane', requiredPermissions: ['leave_requests.read'] },
      {
        label: 'Inventory', href: '/inventory', icon: 'boxes', requiredAnyPermissions: [
          'inventory_items.read', 'inventory_locations.read', 'inventory_batches.read', 'stock_balances.read',
          'stock_requisitions.read', 'stock_transactions.read',
        ],
      },
      {
        label: 'Procurement', href: '/procurement', icon: 'cart', requiredAnyPermissions: [
          // Stock requisitions live on the Inventory page, not here.
          'purchase_orders.read', 'goods_receipts.read',
        ],
      },
      { label: 'Suppliers', href: '/suppliers', icon: 'truck', requiredPermissions: ['suppliers.read'] },
      {
        label: 'Reports', href: '/reports', icon: 'chart-bar', requiredAnyPermissions: [
          'patients.read', 'appointments.read', 'admissions.read', 'encounters.read', 'medication_requests.read',
          'medication_dispenses.read', 'medication_administrations.read', 'lab_orders.read', 'specimens.read',
          'lab_results.read', 'imaging_orders.read', 'imaging_reports.read', 'nursing_tasks.read',
          'nursing_assessments.read', 'observations.read', 'clinical_handovers.read', 'billing.reports.read',
          'claims.read', 'expenses.reports.read', 'purchase_orders.read', 'goods_receipts.read',
          'inventory_items.read', 'suppliers.read',
        ],
      },
      {
        label: 'Analytics', href: '/analytics', icon: 'chart-line', requiredAnyPermissions: [
          'patients.read', 'appointments.read', 'admissions.read', 'discharges.read', 'encounters.read',
          'medication_requests.read', 'medication_dispenses.read', 'medication_administrations.read',
          'lab_orders.read', 'lab_results.read', 'specimens.read', 'imaging_orders.read', 'imaging_reports.read',
          'nursing_tasks.read', 'nursing_assessments.read', 'clinical_handovers.read', 'billing.reports.read',
          'expenses.reports.read', 'claims.read', 'purchase_orders.read',
        ],
      },
    ],
  },
  {
    label: 'PEOPLE',
    items: [
      { label: 'Staff Directory', href: '/staff-directory', icon: 'address-book' },
      { label: 'Staff', href: '/staff', icon: 'badge', requiredPermissions: ['staff.read'] },
      { label: 'Users & Access', href: '/users-access', icon: 'key', requiredPermissions: ['users.read'] },
    ],
  },
  {
    label: 'ORGANIZATION',
    items: [
      { label: 'Departments', href: '/departments', icon: 'sitemap', requiredPermissions: ['departments.read'] },
      { label: 'Facilities', href: '/facilities', icon: 'building', requiredPermissions: ['facilities.read'] },
      // The hierarchy cannot be browsed past the facility without wards.read.
      { label: 'Wards, Rooms & Beds', href: '/locations', icon: 'door', requiredPermissions: ['facilities.read', 'wards.read'] },
      { label: 'Organization', href: '/organization', icon: 'landmark', requiredPermissions: ['organizations.read'] },
    ],
  },
  {
    label: 'SYSTEM',
    items: [
      { label: 'Notifications', href: '/notifications', icon: 'bell', requiredPermissions: ['notifications.read'] },
      { label: 'Incidents', href: '/incidents', icon: 'alert', requiredAnyPermissions: ['incidents.create', 'incidents.read'] },
      { label: 'Audit Logs', href: '/audit', icon: 'history', requiredPermissions: ['audit.read'] },
      { label: 'Support', href: '/support', icon: 'lifebuoy' },
      { label: 'Roles & Permissions', href: '/roles', icon: 'lock', requiredPermissions: ['roles.read'] },
      { label: 'Settings', href: '/settings', icon: 'settings' },
    ],
  },
];

export function navigationSectionForPath(pathname: string) {
  return hospitalNavigation.find((section) => section.items.some((item) => item.href === pathname))?.label
    ?? hospitalNavigation.find((section) => section.items.some((item) => pathname.startsWith(`${item.href}/`)))?.label
    ?? 'OVERVIEW';
}

export function navigationItemForPath(pathname: string) {
  const items = hospitalNavigation.flatMap((section) => section.items);
  return items.find((item) => item.href === pathname)
    ?? items.filter((item) => pathname.startsWith(`${item.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];
}
