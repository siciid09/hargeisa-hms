# Main application schema inventory and test-database comparison

Captured: 2026-09-26T08:05:26.141Z
Test project: kncrcyvzyqyzgcsdaoeh; database postgres; role postgres; PostgreSQL 17.6 on aarch64-unknown-linux-gnu.

## Source limitations

The repository has no complete base schema migration or canonical schema dump. Expected table names come from SQL references in application modules and the available migrations; column/constraint expectations cannot be asserted for tables without source DDL.

The inventory is generated from application SQL references plus the committed migrations. It does not claim that a SQL reference is a complete table definition.

## Referenced hms tables

| Object | Expected from application | Exists in test | Difference |
|---|---|---|---|
| hms.admissions | Referenced by 10 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.allergies | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.antenatal_records | Referenced by 5 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.app_users | Referenced by 27 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.appointments | Referenced by 6 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.asset_maintenance | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.assets | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.audit_logs | Referenced by 9 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.bed_assignments | Referenced by 9 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.beds | Referenced by 8 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.blood_crossmatches | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.blood_donations | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.blood_donors | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.blood_issues | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.blood_requests | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.blood_units | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.care_plan_goals | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.care_plans | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.clinical_handovers | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.clinical_notes | Referenced by 12 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.conditions | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.delivery_records | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.departments | Referenced by 24 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.discharges | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.emergency_events | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.encounter_locations | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.encounter_participants | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.encounters | Referenced by 49 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.facilities | Referenced by 76 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.gas_cylinder_movements | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.gas_cylinders | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.gas_types | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.imaging_orders | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.imaging_reports | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.imaging_studies | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.inventory_batches | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.inventory_items | Referenced by 7 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.inventory_locations | Referenced by 5 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.lab_order_items | Referenced by 5 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.lab_orders | Referenced by 6 source file(s) | Yes | base definition only exists in a test fixture; no canonical application DDL found |
| hms.lab_result_items | Referenced by 2 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.lab_result_versions | Referenced by 2 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.lab_results | Referenced by 5 source file(s) | Yes | base definition only exists in a test fixture; no canonical application DDL found |
| hms.lab_test_catalog | Referenced by 4 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.labor_records | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.locations | Referenced by 25 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.medication_administrations | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.medication_dispenses | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.medication_requests | Referenced by 5 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.medications | Referenced by 7 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.newborn_records | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.number_sequences | Referenced by 6 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.nursing_assessments | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.nursing_tasks | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.observations | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.organizations | Referenced by 6 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_addresses | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_contacts | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_flags | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_identifiers | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_preferences | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_related_people | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_transfers | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patient_user_links | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.patients | Referenced by 57 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.permissions | Referenced by 7 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.postpartum_records | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.procedures | Referenced by 7 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.provider_schedules | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.queue_entries | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.queues | Referenced by 2 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.referrals | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.role_permissions | Referenced by 6 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.roles | Referenced by 8 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.rooms | Referenced by 5 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.service_requests | Referenced by 10 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.specimens | Referenced by 4 source file(s) | Yes | base definition only exists in a test fixture; no canonical application DDL found |
| hms.staff | Referenced by 71 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.staff_department_assignments | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.stock_balances | Referenced by 5 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.stock_requisition_items | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.stock_requisitions | Referenced by 4 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.stock_transactions | Referenced by 3 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.suppliers | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.transfer_handovers | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.triage_assessments | Referenced by 1 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |
| hms.user_roles | Referenced by 7 source file(s) | Yes | repository SQL contract; canonical base DDL not present in repository |
| hms.wards | Referenced by 10 source file(s) | No | repository SQL contract; canonical base DDL not present in repository |

Summary: 20/88 referenced tables exist in the test project before this phase.

Complete current catalog details (columns, constraints, indexes, triggers, routines, types and RLS policies) are in [main-system-schema-comparison.json](./main-system-schema-comparison.json).

