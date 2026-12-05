/**
 * src/lib/permission-codes.ts
 *
 * Canonical permission codes used throughout the application.
 *
 * These constants define the application's permission vocabulary.
 * They do not create database records.
 */

export const PERMISSIONS = {
  PATIENTS: {
    READ: 'patients.read',
    CREATE: 'patients.create',
    UPDATE: 'patients.update',
    DELETE: 'patients.delete',
  },

  // Patient app Step 2 (2026-12-05): reception codes and unlinking (migration 20261208).
  PATIENT_APP_LINKS: {
    MANAGE: 'patient_app_links.manage',
  },

  STAFF: {
    READ: 'staff.read',
    CREATE: 'staff.create',
    UPDATE: 'staff.update',
    DELETE: 'staff.delete',
    DEPARTMENT_ASSIGNMENT_READ:
      'staff.department_assignment.read',
    DEPARTMENT_ASSIGNMENT_MANAGE:
      'staff.department_assignment.manage',
    USER_LINK_READ:
      'staff.user_link.read',
    USER_LINK_MANAGE:
      'staff.user_link.manage',
  },

  USERS: {
    READ: 'users.read',
    CREATE: 'users.create',
    UPDATE: 'users.update',
    DELETE: 'users.delete',
    ROLE_READ:
      'users.role.read',
    ROLE_MANAGE:
      'users.role.manage',
  },

  ROLES: {
    READ: 'roles.read',
    CREATE: 'roles.create',
    UPDATE: 'roles.update',
    DELETE: 'roles.delete',
    PERMISSION_READ:
      'roles.permission.read',
    PERMISSION_MANAGE:
      'roles.permission.manage',
  },

  PERMISSIONS: {
    READ: 'permissions.read',
    CREATE: 'permissions.create',
    UPDATE: 'permissions.update',
    DELETE: 'permissions.delete',
  },

  ORGANIZATIONS: {
    READ: 'organizations.read',
    CREATE: 'organizations.create',
    UPDATE: 'organizations.update',
    DELETE: 'organizations.delete',
  },

  FACILITIES: {
    READ: 'facilities.read',
    CREATE: 'facilities.create',
    UPDATE: 'facilities.update',
    DELETE: 'facilities.delete',
  },

  DEPARTMENTS: {
    READ: 'departments.read',
    CREATE: 'departments.create',
    UPDATE: 'departments.update',
    DELETE: 'departments.delete',
  },

  LOCATIONS: {
    READ: 'locations.read',
    CREATE: 'locations.create',
    UPDATE: 'locations.update',
    DELETE: 'locations.delete',
  },
OPERATING_THEATRES: {
  READ: 'operating_theatres.read',
  CREATE: 'operating_theatres.create',
  UPDATE: 'operating_theatres.update',
},
  PROVIDER_SCHEDULES: {
    READ: 'provider_schedules.read',
    CREATE: 'provider_schedules.create',
    UPDATE: 'provider_schedules.update',
    DELETE: 'provider_schedules.delete',
  },
PREOP_ASSESSMENTS: {
  READ: 'preop_assessments.read',
  CREATE: 'preop_assessments.create',
  UPDATE: 'preop_assessments.update',
},
  APPOINTMENTS: {
    READ: 'appointments.read',
    CREATE: 'appointments.create',
    UPDATE: 'appointments.update',
    DELETE: 'appointments.delete',
  },

  QUEUES: {
    READ: 'queues.read',
    CREATE: 'queues.create',
    UPDATE: 'queues.update',
    DELETE: 'queues.delete',
  },

  QUEUE_ENTRIES: {
    READ: 'queue_entries.read',
    CREATE: 'queue_entries.create',
    UPDATE: 'queue_entries.update',
    DELETE: 'queue_entries.delete',
  },

  ENCOUNTERS: {
    READ: 'encounters.read',
    CREATE: 'encounters.create',
    UPDATE: 'encounters.update',
    DELETE: 'encounters.delete',
  },

  ENCOUNTER_PARTICIPANTS: {
    READ: 'encounter_participants.read',
    CREATE: 'encounter_participants.create',
    UPDATE: 'encounter_participants.update',
    DELETE: 'encounter_participants.delete',
  },

  ENCOUNTER_LOCATIONS: {
    READ: 'encounter_locations.read',
    CREATE: 'encounter_locations.create',
    UPDATE: 'encounter_locations.update',
    DELETE: 'encounter_locations.delete',
  },

  ALLERGIES: {
    READ: 'allergies.read',
    CREATE: 'allergies.create',
    UPDATE: 'allergies.update',
    DELETE: 'allergies.delete',
  },

  CONDITIONS: {
    READ: 'conditions.read',
    CREATE: 'conditions.create',
    UPDATE: 'conditions.update',
    DELETE: 'conditions.delete',
  },

  CLINICAL_NOTES: {
    READ: 'clinical_notes.read',
    CREATE: 'clinical_notes.create',
    UPDATE: 'clinical_notes.update',
    DELETE: 'clinical_notes.delete',
  },

  OBSERVATIONS: {
    READ: 'observations.read',
    CREATE: 'observations.create',
    UPDATE: 'observations.update',
    DELETE: 'observations.delete',
  },

  PROCEDURES: {
    READ: 'procedures.read',
    CREATE: 'procedures.create',
    UPDATE: 'procedures.update',
    DELETE: 'procedures.delete',
  },

  CARE_PLANS: {
    READ: 'care_plans.read',
    CREATE: 'care_plans.create',
    UPDATE: 'care_plans.update',
    DELETE: 'care_plans.delete',
  },

  CARE_PLAN_GOALS: {
    READ: 'care_plan_goals.read',
    CREATE: 'care_plan_goals.create',
    UPDATE: 'care_plan_goals.update',
    DELETE: 'care_plan_goals.delete',
  },

  SERVICE_REQUESTS: {
    READ: 'service_requests.read',
    CREATE: 'service_requests.create',
    UPDATE: 'service_requests.update',
    DELETE: 'service_requests.delete',
    CANCEL: 'service_requests.cancel',
  },

  REFERRALS: {
    READ: 'referrals.read',
    CREATE: 'referrals.create',
    UPDATE: 'referrals.update',
    DELETE: 'referrals.delete',
    ACCEPT: 'referrals.accept',
    COMPLETE: 'referrals.complete',
  },

  TRIAGE: {
    READ: 'triage_assessments.read',
    CREATE: 'triage_assessments.create',
    UPDATE: 'triage_assessments.update',
    DELETE: 'triage_assessments.delete',
  },

  EMERGENCY_EVENTS: {
    READ: 'emergency_events.read',
    CREATE: 'emergency_events.create',
    UPDATE: 'emergency_events.update',
    DELETE: 'emergency_events.delete',
  },

  WARDS: {
    READ: 'wards.read',
    CREATE: 'wards.create',
    UPDATE: 'wards.update',
    DELETE: 'wards.delete',
  },

  ROOMS: {
    READ: 'rooms.read',
    CREATE: 'rooms.create',
    UPDATE: 'rooms.update',
    DELETE: 'rooms.delete',
  },

  BEDS: {
    READ: 'beds.read',
    CREATE: 'beds.create',
    UPDATE: 'beds.update',
    DELETE: 'beds.delete',
    ASSIGN: 'beds.assign',
    RELEASE: 'beds.release',
  },

  ADMISSIONS: {
    READ: 'admissions.read',
    CREATE: 'admissions.create',
    UPDATE: 'admissions.update',
    DISCHARGE: 'admissions.discharge',
    TRANSFER: 'admissions.transfer',
  },

  BED_ASSIGNMENTS: {
    READ: 'bed_assignments.read',
    CREATE: 'bed_assignments.create',
    UPDATE: 'bed_assignments.update',
    DELETE: 'bed_assignments.delete',
  },

  PATIENT_TRANSFERS: {
    READ: 'patient_transfers.read',
    CREATE: 'patient_transfers.create',
    UPDATE: 'patient_transfers.update',
    CANCEL: 'patient_transfers.cancel',
    ACCEPT: 'patient_transfers.accept',
    COMPLETE: 'patient_transfers.complete',
  },

  TRANSFER_HANDOVERS: {
    READ: 'transfer_handovers.read',
    CREATE: 'transfer_handovers.create',
    UPDATE: 'transfer_handovers.update',
  },

  DISCHARGES: {
    READ: 'discharges.read',
    CREATE: 'discharges.create',
    UPDATE: 'discharges.update',
  },

  NURSING_ASSESSMENTS: {
    READ: 'nursing_assessments.read',
    CREATE: 'nursing_assessments.create',
    UPDATE: 'nursing_assessments.update',
    DELETE: 'nursing_assessments.delete',
  },

  NURSING_TASKS: {
    READ: 'nursing_tasks.read',
    CREATE: 'nursing_tasks.create',
    UPDATE: 'nursing_tasks.update',
    DELETE: 'nursing_tasks.delete',
    ASSIGN: 'nursing_tasks.assign',
  },

  NURSING_WORKSPACE: {
    READ: 'nursing_workspace.read',
  },

  NURSING_ASSESSMENT_CORRECTION: {
    CORRECT: 'nursing_assessments.correct',
  },

  OBSERVATION_CORRECTION: {
    CORRECT: 'observations.correct',
  },

  CARE_PLAN_CORRECTION: {
    CORRECT: 'care_plans.correct',
  },

  MEDICATION_ADMINISTRATION_CORRECTION: {
    CORRECT: 'medication_administrations.correct',
  },

  NURSING_NOTES: {
    READ: 'nursing_notes.read',
    CREATE: 'nursing_notes.create',
    UPDATE: 'nursing_notes.update',
    FINALIZE: 'nursing_notes.finalize',
    CORRECT: 'nursing_notes.correct',
  },

  NURSING_HANDOVERS: {
    ACKNOWLEDGE: 'clinical_handovers.acknowledge',
  },

  NURSING_INTAKE_OUTPUT: {
    READ: 'intake_output.read',
    CREATE: 'intake_output.create',
    CORRECT: 'intake_output.correct',
  },

  NURSING_WOUNDS: {
    READ: 'wounds.read',
    CREATE: 'wounds.create',
    CORRECT: 'wounds.correct',
  },


CLINICAL_HANDOVERS: {
  READ: 'clinical_handovers.read',
  CREATE: 'clinical_handovers.create',
  UPDATE: 'clinical_handovers.update',
  DELETE: 'clinical_handovers.delete',
},
  LAB_TEST_CATALOG: {
    READ: 'lab_test_catalog.read',
    CREATE: 'lab_test_catalog.create',
    UPDATE: 'lab_test_catalog.update',
    DELETE: 'lab_test_catalog.delete',
  },

LAB_ORDERS: {
  READ: 'lab_orders.read',
  CREATE: 'lab_orders.create',
  UPDATE: 'lab_orders.update',
  SUBMIT: 'lab_orders.submit',
  COMPLETE: 'lab_orders.complete',
  CANCEL: 'lab_orders.cancel',
},

  SPECIMENS: {
    READ: 'specimens.read',
    CREATE: 'specimens.create',
    UPDATE: 'specimens.update',
  REJECT: 'specimens.reject',
  PROCESS: 'specimens.process',
  },

  LAB_RESULTS: {
    READ: 'lab_results.read',
    CREATE: 'lab_results.create',
    UPDATE: 'lab_results.update',
  VERIFY: 'lab_results.verify',
  CORRECT: 'lab_results.correct',
  CRITICAL_NOTIFY: 'lab_results.critical_notify',
  },

  LAB_RESULT_ITEMS: {
    READ: 'lab_result_items.read',
    CREATE: 'lab_result_items.create',
  },

  IMAGING_ORDERS: {
    READ: 'imaging_orders.read',
    CREATE: 'imaging_orders.create',
    UPDATE: 'imaging_orders.update',
    CANCEL: 'imaging_orders.cancel',
    SCHEDULE: 'imaging_orders.schedule',
    PERFORM: 'imaging_orders.perform',
  },

  IMAGING_REPORTS: {
    READ: 'imaging_reports.read',
    CREATE: 'imaging_reports.create',
    UPDATE: 'imaging_reports.update',
    VERIFY: 'imaging_reports.verify',
    CORRECT: 'imaging_reports.correct',
    CRITICAL_NOTIFY: 'imaging_reports.critical_notify',
    FOLLOW_UP: 'imaging_reports.follow_up',
  },

  IMAGING_STUDIES: {
    READ: 'imaging_studies.read',
    CREATE: 'imaging_studies.create',
    UPDATE: 'imaging_studies.update',
  },

  MEDICATIONS: {
    READ: 'medications.read',
    CREATE: 'medications.create',
    UPDATE: 'medications.update',
    DELETE: 'medications.delete',
  },

  MEDICATION_REQUESTS: {
    READ: 'medication_requests.read',
    CREATE: 'medication_requests.create',
    UPDATE: 'medication_requests.update',
    CANCEL: 'medication_requests.cancel',
    DISCONTINUE: 'medication_requests.discontinue',
  },

 MEDICATION_DISPENSES: {
  READ: 'medication_dispenses.read',
  CREATE: 'medication_dispenses.create',
  UPDATE: 'medication_dispenses.update',
  DELETE: 'medication_dispenses.delete',
},

  MEDICATION_ADMINISTRATIONS: {
    READ: 'medication_administrations.read',
    CREATE: 'medication_administrations.create',
    UPDATE: 'medication_administrations.update',
  },

  BLOOD_DONORS: {
    READ: 'blood_donors.read',
    CREATE: 'blood_donors.create',
    UPDATE: 'blood_donors.update',
    DELETE: 'blood_donors.delete',
  },

BLOOD_DONATIONS: {
  READ: 'blood_donations.read',
  CREATE: 'blood_donations.create',
  UPDATE: 'blood_donations.update',
  DELETE: 'blood_donations.delete',
},

  BLOOD_UNITS: {
    READ: 'blood_units.read',
    CREATE: 'blood_units.create',
    UPDATE: 'blood_units.update',
    QUARANTINE: 'blood_units.quarantine',
    RELEASE: 'blood_units.release',
    DISPOSE: 'blood_units.dispose',
    RESERVE: 'blood_units.reserve',
    EXPIRE: 'blood_units.expire',
    REVIEW: 'blood_units.review',
  },

  BLOOD_REQUESTS: {
    READ: 'blood_requests.read',
    CREATE: 'blood_requests.create',
    UPDATE: 'blood_requests.update',
    APPROVE: 'blood_requests.approve',
    REJECT: 'blood_requests.reject',
    CANCEL: 'blood_requests.cancel',
  },

  BLOOD_CROSSMATCHES: {
    READ: 'blood_crossmatches.read',
    CREATE: 'blood_crossmatches.create',
    UPDATE: 'blood_crossmatches.update',
  },

  BLOOD_ISSUES: {
    READ: 'blood_issues.read',
    CREATE: 'blood_issues.create',
    UPDATE: 'blood_issues.update',
    RETURN: 'blood_issues.return',
    RECEIVE: 'blood_issues.receive',
    EMERGENCY: 'blood_issues.emergency',
  },

  BLOOD_SCREENING: {
    READ: 'blood_screening.read',
    CREATE: 'blood_screening.create',
    QUALIFY: 'blood_screening.qualify',
  },

  BLOOD_GROUPING: {
    READ: 'blood_grouping.read',
    RECORD: 'blood_grouping.record',
  },

  BLOOD_RESERVATIONS: {
    READ: 'blood_reservations.read',
    CREATE: 'blood_reservations.create',
    RELEASE: 'blood_reservations.release',
  },

  BLOOD_TRANSFUSIONS: {
    READ: 'blood_transfusions.read',
    CREATE: 'blood_transfusions.create',
    UPDATE: 'blood_transfusions.update',
    START: 'blood_transfusions.start',
    COMPLETE: 'blood_transfusions.complete',
    CANCEL: 'blood_transfusions.cancel',
  },

  BLOOD_REACTIONS: {
    READ: 'blood_reactions.read',
    CREATE: 'blood_reactions.create',
    UPDATE: 'blood_reactions.update',
    CLOSE: 'blood_reactions.close',
  },

  BLOOD_POLICIES: {
    READ: 'blood_policies.read',
    MANAGE: 'blood_policies.manage',
  },

  BLOOD_COMPONENTS: {
    MANAGE: 'blood_components.manage',
  },

  BLOOD_TRACEABILITY: {
    READ: 'blood_traceability.read',
  },

  SUPPLIERS: {
    READ: 'suppliers.read',
    CREATE: 'suppliers.create',
    UPDATE: 'suppliers.update',
    DELETE: 'suppliers.delete',
    ACTIVATE: 'suppliers.activate',
    DEACTIVATE: 'suppliers.deactivate',
  },
SURGERY_PROCEDURES: {
  READ: 'surgery_procedures.read',
  CREATE: 'surgery_procedures.create',
  UPDATE: 'surgery_procedures.update',
},
POSTOP_RECOVERIES: {
  READ: 'postop_recoveries.read',
  CREATE: 'postop_recoveries.create',
  UPDATE: 'postop_recoveries.update',
},ANESTHESIA_ASSESSMENTS: {
  READ: 'anesthesia_assessments.read',
  CREATE: 'anesthesia_assessments.create',
  UPDATE: 'anesthesia_assessments.update',
},ANESTHESIA_RECORDS: {
  READ: 'anesthesia_records.read',
  CREATE: 'anesthesia_records.create',
  UPDATE: 'anesthesia_records.update',
},ANESTHESIA_RECOVERIES: {
  READ: 'anesthesia_recoveries.read',
  CREATE: 'anesthesia_recoveries.create',
  UPDATE: 'anesthesia_recoveries.update',
},
ICU_ADMISSIONS: {
  READ: 'icu_admissions.read',
  CREATE: 'icu_admissions.create',
  UPDATE: 'icu_admissions.update',
},ICU_BEDS: {
  READ: 'icu_beds.read',
  CREATE: 'icu_beds.create',
  UPDATE: 'icu_beds.update',
},ICU_MONITORING: {
  READ: 'icu_monitoring.read',
  CREATE: 'icu_monitoring.create',
  UPDATE: 'icu_monitoring.update',
},ICU_CARE: {
  READ: 'icu_care.read',
  CREATE: 'icu_care.create',
  UPDATE: 'icu_care.update',
},ANTENATAL: {
  READ: 'antenatal.read',
  CREATE: 'antenatal.create',
  UPDATE: 'antenatal.update',
},LABOR: {
  READ: 'labor.read',
  CREATE: 'labor.create',
  UPDATE: 'labor.update',
},DELIVERIES: {
  READ: 'deliveries.read',
  CREATE: 'deliveries.create',
  UPDATE: 'deliveries.update',
},POSTPARTUM: {
  READ: 'postpartum.read',
  CREATE: 'postpartum.create',
  UPDATE: 'postpartum.update',
},NEWBORNS: {
  READ: 'newborns.read',
  CREATE: 'newborns.create',
  UPDATE: 'newborns.update',
},
  INVENTORY_ITEMS: {
    READ: 'inventory_items.read',
    CREATE: 'inventory_items.create',
    UPDATE: 'inventory_items.update',
    DELETE: 'inventory_items.delete',
  },
  INVENTORY: {
    FEFO_OVERRIDE: 'inventory.fefo_override',
  },
SURGERY_CASES: {
  READ: 'surgery_cases.read',
  CREATE: 'surgery_cases.create',
  UPDATE: 'surgery_cases.update',
},
  INVENTORY_LOCATIONS: {
    READ: 'inventory_locations.read',
    CREATE: 'inventory_locations.create',
    UPDATE: 'inventory_locations.update',
    DELETE: 'inventory_locations.delete',
  },

  INVENTORY_BATCHES: {
    READ: 'inventory_batches.read',
    CREATE: 'inventory_batches.create',
    UPDATE: 'inventory_batches.update',
    DELETE: 'inventory_batches.delete',
  },

  STOCK_BALANCES: {
    READ: 'stock_balances.read',
    UPDATE: 'stock_balances.update',
  },

  STOCK_TRANSACTIONS: {
    READ: 'stock_transactions.read',
    CREATE: 'stock_transactions.create',
    ADJUST: 'stock_transactions.adjust',
    TRANSFER: 'stock_transactions.transfer',
  },

  PURCHASE_ORDERS: {
    READ: 'purchase_orders.read',
    CREATE: 'purchase_orders.create',
    UPDATE: 'purchase_orders.update',
    SUBMIT: 'purchase_orders.submit',
    APPROVE: 'purchase_orders.approve',
    REJECT: 'purchase_orders.reject',
    CANCEL: 'purchase_orders.cancel',
  },

  PURCHASE_ORDER_ITEMS: {
    READ: 'purchase_order_items.read',
    CREATE: 'purchase_order_items.create',
    UPDATE: 'purchase_order_items.update',
    DELETE: 'purchase_order_items.delete',
  },

  GOODS_RECEIPTS: {
    READ: 'goods_receipts.read',
    CREATE: 'goods_receipts.create',
    UPDATE: 'goods_receipts.update',
    POST: 'goods_receipts.post',
    CANCEL: 'goods_receipts.cancel',
  },

  GOODS_RECEIPT_ITEMS: {
    READ: 'goods_receipt_items.read',
    CREATE: 'goods_receipt_items.create',
    UPDATE: 'goods_receipt_items.update',
  },

  STOCK_REQUISITIONS: {
    READ: 'stock_requisitions.read',
    CREATE: 'stock_requisitions.create',
    UPDATE: 'stock_requisitions.update',
    APPROVE: 'stock_requisitions.approve',
    FULFILL: 'stock_requisitions.fulfill',
  },

  STOCK_REQUISITION_ITEMS: {
    READ: 'stock_requisition_items.read',
    CREATE: 'stock_requisition_items.create',
    UPDATE: 'stock_requisition_items.update',
    DELETE: 'stock_requisition_items.delete',
  },

  GAS_TYPES: {
    READ: 'gas_types.read',
    CREATE: 'gas_types.create',
    UPDATE: 'gas_types.update',
    DELETE: 'gas_types.delete',
  },

  GAS_CYLINDERS: {
    READ: 'gas_cylinders.read',
    CREATE: 'gas_cylinders.create',
    UPDATE: 'gas_cylinders.update',
    DELETE: 'gas_cylinders.delete',
  },

  GAS_CYLINDER_MOVEMENTS: {
    READ: 'gas_cylinder_movements.read',
    CREATE: 'gas_cylinder_movements.create',
    UPDATE: 'gas_cylinder_movements.update',
  },

  MEDICAL_GAS: {
    READ: 'medical_gas.read',
    CONFIGURE: 'medical_gas.configure',
    RECORD: 'medical_gas.record',
    INSPECT: 'medical_gas.inspect',
    ACKNOWLEDGE: 'medical_gas.acknowledge',
    APPROVE: 'medical_gas.approve',
    /** Report a fault or alarm only (doctors, nurses; owner decision 2026-11-25). */
    REPORT_FAULT: 'medical_gas.report_fault',
  },

  ASSETS: {
    READ: 'assets.read',
    CREATE: 'assets.create',
    UPDATE: 'assets.update',
    DECOMMISSION: 'assets.decommission',
    DELETE: 'assets.delete',
  },

  ASSET_MAINTENANCE: {
    READ: 'asset_maintenance.read',
    CREATE: 'asset_maintenance.create',
    UPDATE: 'asset_maintenance.update',
    AUTHORIZE: 'asset_maintenance.authorize',
    VERIFY: 'asset_maintenance.verify',
    CONFIGURE: 'asset_maintenance.configure',
    DELETE: 'asset_maintenance.delete',
  },

  HOUSEKEEPING: {
    READ: 'housekeeping.read',
    CREATE: 'housekeeping.create',
    SCHEDULE: 'housekeeping.schedule',
    ASSIGN: 'housekeeping.assign',
    EXECUTE: 'housekeeping.execute',
    VERIFY: 'housekeeping.verify',
    CANCEL: 'housekeeping.cancel',
  },

  SUPPORT: {
    READ: 'support.read',
    CREATE: 'support.create',
    UPDATE: 'support.update',
    ASSIGN: 'support.assign',
    RESOLVE: 'support.resolve',
    CLOSE: 'support.close',
    MANAGE: 'support.manage',
  },

  PRICE_LISTS: {
    READ: 'price_lists.read',
    CREATE: 'price_lists.create',
    UPDATE: 'price_lists.update',
    DELETE: 'price_lists.delete',
  },

  CHARGE_CATALOG: {
    READ: 'charge_catalog.read',
    CREATE: 'charge_catalog.create',
    UPDATE: 'charge_catalog.update',
    DELETE: 'charge_catalog.delete',
  },

  PRICE_LIST_ITEMS: {
    READ: 'price_list_items.read',
    CREATE: 'price_list_items.create',
    UPDATE: 'price_list_items.update',
    DELETE: 'price_list_items.delete',
  },

  PATIENT_ACCOUNTS: {
    READ: 'patient_accounts.read',
    CREATE: 'patient_accounts.create',
    UPDATE: 'patient_accounts.update',
  },

  ENCOUNTER_CHARGES: {
    READ: 'encounter_charges.read',
    CREATE: 'encounter_charges.create',
    UPDATE: 'encounter_charges.update',
    VOID: 'encounter_charges.void',
  },

  INVOICES: {
    READ: 'invoices.read',
    CREATE: 'invoices.create',
    UPDATE: 'invoices.update',
    FINALIZE: 'invoices.finalize',
    VOID: 'invoices.void',
  },

  INVOICE_ITEMS: {
    READ: 'invoice_items.read',
    CREATE: 'invoice_items.create',
    UPDATE: 'invoice_items.update',
    DELETE: 'invoice_items.delete',
  },

  PAYMENTS: {
    READ: 'payments.read',
    CREATE: 'payments.create',
    UPDATE: 'payments.update',
    REVERSE: 'payments.reverse',
  },

  PAYMENT_ALLOCATIONS: {
    READ: 'payment_allocations.read',
    CREATE: 'payment_allocations.create',
    UPDATE: 'payment_allocations.update',
    DELETE: 'payment_allocations.delete',
  },

  REFUNDS: {
    READ: 'refunds.read',
    CREATE: 'refunds.create',
    UPDATE: 'refunds.update',
    APPROVE: 'refunds.approve',
    PROCESS: 'refunds.process',
  },

  BILLING: {
    READ: 'billing.read',
    CREATE: 'billing.create',
    UPDATE: 'billing.update',
    SERVICES_READ: 'billing.services.read',
    SERVICES_CREATE: 'billing.services.create',
    SERVICES_UPDATE: 'billing.services.update',
    PRICING_READ: 'billing.pricing.read',
    PRICING_CREATE: 'billing.pricing.create',
    PRICING_UPDATE: 'billing.pricing.update',
    CHARGES_READ: 'billing.charges.read',
    CHARGES_CREATE: 'billing.charges.create',
    CHARGES_REVERSE: 'billing.charges.reverse',
    ACCOUNTS_READ: 'billing.accounts.read',
    ACCOUNTS_CREATE: 'billing.accounts.create',
    ACCOUNTS_UPDATE: 'billing.accounts.update',
    INVOICES_READ: 'billing.invoices.read',
    INVOICES_CREATE: 'billing.invoices.create',
    INVOICES_ISSUE: 'billing.invoices.issue',
    INVOICES_CANCEL: 'billing.invoices.cancel',
    INVOICES_VOID: 'billing.invoices.void',
    INVOICES_CORRECT: 'billing.invoices.correct',
    PAYMENTS_READ: 'billing.payments.read',
    PAYMENTS_CREATE: 'billing.payments.create',
    PAYMENTS_ALLOCATE: 'billing.payments.allocate',
    PAYMENTS_REVERSE: 'billing.payments.reverse',
    REFUNDS_READ: 'billing.refunds.read',
    REFUNDS_CREATE: 'billing.refunds.create',
    REFUNDS_APPROVE: 'billing.refunds.approve',
    REFUNDS_PROCESS: 'billing.refunds.process',
    DISCOUNTS_READ: 'billing.discounts.read',
    DISCOUNTS_CREATE: 'billing.discounts.create',
    DISCOUNTS_APPROVE: 'billing.discounts.approve',
    REPORTS_READ: 'billing.reports.read',
    // Billing phase 1 (migration 20261127_billing_phase1).
    CLEARANCE_SERVE_UNPAID: 'billing.clearance.serve_unpaid',
    CLEARANCE_DISCHARGE: 'billing.clearance.discharge',
    EXCHANGE_RATES_MANAGE: 'billing.exchange_rates.manage',
    SETTINGS_MANAGE: 'billing.settings.manage',
    CASHUP_READ: 'billing.cashup.read',
  },

  PAYERS: {
    READ: 'payers.read',
    CREATE: 'payers.create',
    UPDATE: 'payers.update',
    DEACTIVATE: 'payers.deactivate',
    DELETE: 'payers.delete',
  },

  PATIENT_COVERAGES: {
    READ: 'patient_coverages.read',
    CREATE: 'patient_coverages.create',
    UPDATE: 'patient_coverages.update',
    ACTIVATE: 'patient_coverages.activate',
    DEACTIVATE: 'patient_coverages.deactivate',
    CANCEL: 'patient_coverages.cancel',
    DELETE: 'patient_coverages.delete',
  },

  CLAIMS: {
    READ: 'claims.read',
    CREATE: 'claims.create',
    UPDATE: 'claims.update',
    SUBMIT: 'claims.submit',
    APPROVE: 'claims.approve',
    REJECT: 'claims.reject',
    CANCEL: 'claims.cancel',
  },

  EXPENSES: {
    READ: 'expenses.read',
    CREATE: 'expenses.create',
    UPDATE: 'expenses.update',
    SUBMIT: 'expenses.submit',
    APPROVE: 'expenses.approve',
    APPROVE_SELF: 'expenses.approve_self',
    REJECT: 'expenses.reject',
    CANCEL: 'expenses.cancel',
    PAY: 'expenses.pay',
    CORRECT: 'expenses.correct',
    VOID: 'expenses.void',
    REPORTS_READ: 'expenses.reports.read',
    // Kept for compatibility only; finalized Expense records are never deleted.
    DELETE: 'expenses.delete',
  },

  STAFF_SHIFTS: {
    READ: 'staff_shifts.read',
    CREATE: 'staff_shifts.create',
    UPDATE: 'staff_shifts.update',
    DELETE: 'staff_shifts.delete',
  },

  STAFF_SCHEDULING: {
    READ: 'staff_scheduling.read',
    CREATE: 'staff_scheduling.create',
    ASSIGN: 'staff_scheduling.assign',
    UPDATE: 'staff_scheduling.update',
    CANCEL: 'staff_scheduling.cancel',
  },

  ATTENDANCE: {
    READ: 'attendance.read',
    CREATE: 'attendance.create',
    UPDATE: 'attendance.update',
    CLOCK: 'attendance.clock',
    CORRECTION_REQUEST: 'attendance.correction_request',
    CORRECTION_REVIEW: 'attendance.correction_review',
  },

  LEAVE_REQUESTS: {
    READ: 'leave_requests.read',
    CREATE: 'leave_requests.create',
    UPDATE: 'leave_requests.update',
    REVIEW: 'leave_requests.review',
    APPROVE: 'leave_requests.approve',
    REJECT: 'leave_requests.reject',
    CANCEL: 'leave_requests.cancel',
  },

  PATIENT_REPORTS: {
    READ: 'patient_reports.read',
    CREATE: 'patient_reports.create',
    UPDATE: 'patient_reports.update',
    DELETE: 'patient_reports.delete',
    ASSIGN: 'patient_reports.assign',
    RESOLVE: 'patient_reports.resolve',
    CLOSE: 'patient_reports.close',
  },

  PATIENT_REPORT_ACTIONS: {
    READ: 'patient_report_actions.read',
    CREATE: 'patient_report_actions.create',
  },

  INCIDENTS: {
    READ: 'incidents.read',
    CREATE: 'incidents.create',
    UPDATE: 'incidents.update',
    ASSIGN: 'incidents.assign',
    CLOSE: 'incidents.close',
    DEPARTMENT_REVIEW: 'incidents.department_review',
    QUALITY_REVIEW: 'incidents.quality_review',
  },

  DOCUMENTS: {
    READ: 'documents.read',
    UPLOAD: 'documents.upload',
    UPDATE: 'documents.update',
    DELETE: 'documents.delete',
  },

  FORM_DEFINITIONS: {
    READ: 'form_definitions.read',
    CREATE: 'form_definitions.create',
    UPDATE: 'form_definitions.update',
    DELETE: 'form_definitions.delete',
    PUBLISH: 'form_definitions.publish',
  },

  FORM_SUBMISSIONS: {
    READ: 'form_submissions.read',
    CREATE: 'form_submissions.create',
    UPDATE: 'form_submissions.update',
    AMEND: 'form_submissions.amend',
  },

  CONSENTS: {
    READ: 'consents.read',
    CREATE: 'consents.create',
    UPDATE: 'consents.update',
    WITHDRAW: 'consents.withdraw',
  },

  TASKS: {
    READ: 'tasks.read',
    CREATE: 'tasks.create',
    UPDATE: 'tasks.update',
    DELETE: 'tasks.delete',
    ASSIGN: 'tasks.assign',
    COMPLETE: 'tasks.complete',
  },

  NOTIFICATIONS: {
    READ: 'notifications.read',
    CREATE: 'notifications.create',
    UPDATE: 'notifications.update',
    DELETE: 'notifications.delete',
    SEND: 'notifications.send',
  },

  AUDIT: {
    READ: 'audit.read',
  },

  LOGIN_EVENTS: {
    READ: 'login_events.read',
  },

  INTEGRATION_ENDPOINTS: {
    READ: 'integration_endpoints.read',
    CREATE: 'integration_endpoints.create',
    UPDATE: 'integration_endpoints.update',
    DELETE: 'integration_endpoints.delete',
    SYNC: 'integration_endpoints.sync',
  },

  EXTERNAL_IDENTIFIERS: {
    READ: 'external_identifiers.read',
    CREATE: 'external_identifiers.create',
    UPDATE: 'external_identifiers.update',
    DELETE: 'external_identifiers.delete',
  },

  INTEGRATION_MESSAGES: {
    READ: 'integration_messages.read',
    CREATE: 'integration_messages.create',
    UPDATE: 'integration_messages.update',
    RETRY: 'integration_messages.retry',
  },

  REPORT_DEFINITIONS: {
    READ: 'report_definitions.read',
    CREATE: 'report_definitions.create',
    UPDATE: 'report_definitions.update',
    DELETE: 'report_definitions.delete',
  },

  REPORT_RUNS: {
    READ: 'report_runs.read',
    CREATE: 'report_runs.create',
    CANCEL: 'report_runs.cancel',
  },

  SYSTEM_SETTINGS: {
    READ: 'system_settings.read',
    CREATE: 'system_settings.create',
    UPDATE: 'system_settings.update',
    DELETE: 'system_settings.delete',
  },

  NUMBER_SEQUENCES: {
    READ: 'number_sequences.read',
    CREATE: 'number_sequences.create',
    UPDATE: 'number_sequences.update',
    DELETE: 'number_sequences.delete',
  },

  REFERENCE_CODES: {
    READ: 'reference_codes.read',
    CREATE: 'reference_codes.create',
    UPDATE: 'reference_codes.update',
    DELETE: 'reference_codes.delete',
  },

  /**
   * Future modules from the schema roadmap.
   *
   * These are vocabulary reserved for future phases.
   * Their database tables are not part of the current schema yet.
   */

  SURGERY: {
    READ: 'surgery.read',
    CREATE: 'surgery.create',
    UPDATE: 'surgery.update',
    DELETE: 'surgery.delete',
    SCHEDULE: 'surgery.schedule',
    CHECKLIST: 'surgery.checklist',
    RECOVERY: 'surgery.recovery',
    CANCEL: 'surgery.cancel',
  },

  ANESTHESIA: {
    READ: 'anesthesia.read',
    CREATE: 'anesthesia.create',
    UPDATE: 'anesthesia.update',
  },

  ICU: {
    READ: 'icu.read',
    CREATE: 'icu.create',
    UPDATE: 'icu.update',
  },

  MATERNITY: {
    READ: 'maternity.read',
    CREATE: 'maternity.create',
    UPDATE: 'maternity.update',
  },

  DIALYSIS: {
    READ: 'dialysis.read',
    CREATE: 'dialysis.create',
    UPDATE: 'dialysis.update',
  },

  PHYSIOTHERAPY: {
    READ: 'physiotherapy.read',
    CREATE: 'physiotherapy.create',
    UPDATE: 'physiotherapy.update',
  },

  VACCINATION: {
    READ: 'vaccination.read',
    CREATE: 'vaccination.create',
    UPDATE: 'vaccination.update',
  },

  DENTAL: {
    READ: 'dental.read',
    CREATE: 'dental.create',
    UPDATE: 'dental.update',
  },

  MENTAL_HEALTH: {
    READ: 'mental_health.read',
    CREATE: 'mental_health.create',
    UPDATE: 'mental_health.update',
  },

  AMBULANCE: {
    READ: 'ambulance.read',
    CREATE: 'ambulance.create',
    UPDATE: 'ambulance.update',
    /** Driver work only: trip milestones and times, handovers, fuel/odometer, daily and equipment checks. */
    TRIP: 'ambulance.trip',
  },

  MORTUARY: {
    READ: 'mortuary.read',
    CREATE: 'mortuary.create',
    UPDATE: 'mortuary.update',
  },

  CSSD: {
    READ: 'cssd.read',
    CREATE: 'cssd.create',
    UPDATE: 'cssd.update',
  },

  INFECTION_PREVENTION: {
    READ: 'infection_prevention.read',
    CREATE: 'infection_prevention.create',
    UPDATE: 'infection_prevention.update',
  },

  LAUNDRY: {
    READ: 'laundry.read',
    CREATE: 'laundry.create',
    UPDATE: 'laundry.update',
  },

  DIETARY: {
    READ: 'dietary.read',
    ORDER_CREATE: 'dietary.order.create',
    ORDER_UPDATE: 'dietary.order.update',
    ORDER_DISCONTINUE: 'dietary.order.discontinue',
    CLINICAL_REVIEW: 'dietary.clinical_review',
    HOLD_READ: 'dietary.hold.read',
    HOLD_MANAGE: 'dietary.hold.manage',
    HOLD_RELEASE: 'dietary.hold.release',
    SERVICE_PREPARE: 'dietary.service.prepare',
    SERVICE_DISPATCH: 'dietary.service.dispatch',
    SERVICE_DELIVER: 'dietary.service.deliver',
    SERVICE_HOLD: 'dietary.service.hold',
    SERVICE_CORRECT: 'dietary.service.correct',
    SERVICE_ACKNOWLEDGE: 'dietary.service.acknowledge',
    CATALOG_READ: 'dietary.catalog.read',
    CATALOG_MANAGE: 'dietary.catalog.manage',
    CONFIG_MANAGE: 'dietary.config.manage',
  },

  PAYROLL: {
    READ: 'payroll.read',
    CREATE: 'payroll.create',
    UPDATE: 'payroll.update',
  },

  GENERAL_LEDGER: {
    READ: 'general_ledger.read',
    CREATE: 'general_ledger.create',
    UPDATE: 'general_ledger.update',
    POST: 'general_ledger.post',
  },

  INSURANCE_ELIGIBILITY: {
    READ: 'insurance_eligibility.read',
    CHECK: 'insurance_eligibility.check',
    UPDATE: 'insurance_eligibility.update',
  },

  INSURANCE_PREAUTHORIZATION: {
    READ: 'insurance_preauthorization.read',
    CREATE: 'insurance_preauthorization.create',
    UPDATE: 'insurance_preauthorization.update',
    APPROVE: 'insurance_preauthorization.approve',
  },

  PATIENT_PORTAL: {
    READ: 'patient_portal.read',
    MANAGE: 'patient_portal.manage',
  },

  TELEMEDICINE: {
    READ: 'telemedicine.read',
    CREATE: 'telemedicine.create',
    UPDATE: 'telemedicine.update',
  },

  FHIR: {
    READ: 'fhir.read',
    EXPORT: 'fhir.export',
    IMPORT: 'fhir.import',
  },

  DICOM: {
    READ: 'dicom.read',
    SEND: 'dicom.send',
    RECEIVE: 'dicom.receive',
  },

  NATIONAL_HEALTH_REPORTING: {
    READ: 'national_health_reporting.read',
    SUBMIT: 'national_health_reporting.submit',
  },

  MULTI_HOSPITAL: {
    READ: 'multi_hospital.read',
    MANAGE: 'multi_hospital.manage',
  },
} as const;

type ExtractPermissionCodes<T> =
  T extends string
    ? T
    : T extends object
      ? {
          [K in keyof T]:
            ExtractPermissionCodes<T[K]>;
        }[keyof T]
      : never;

export type PermissionCode =
  ExtractPermissionCodes<
    typeof PERMISSIONS
  >;

export const ALL_PERMISSION_CODES =
  Object.values(
    PERMISSIONS
  ).flatMap(
    (modulePermissions) =>
      Object.values(
        modulePermissions
      )
  ) as PermissionCode[];

export function isPermissionCode(
  value: string
): value is PermissionCode {
  return ALL_PERMISSION_CODES.includes(
    value as PermissionCode
  );
}
