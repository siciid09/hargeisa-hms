-- HMS Laboratory workflow diagnostic for manual use in Supabase SQL Editor.
-- All executable statements in this file are SELECT queries.
-- No transaction, DDL, DML, permission change, or HMS write function is invoked.
-- Patient names and clinical result text are intentionally excluded.

-- 1. Confirm the supplied organization ID resolves to the expected organization.
SELECT
  o.id AS organization_id,
  o.name AS organization_name,
  o.active
FROM hms.organizations o
WHERE o.id = '0e101720-386e-490a-9a64-d733420f9047'::uuid;

-- 2. Show the live columns for tables used by the role, permission, and care workflow checks.
-- An absent expected column/table indicates live schema drift from the checked-in baseline.
SELECT
  c.table_name,
  c.column_name,
  c.data_type,
  c.is_nullable
FROM information_schema.columns c
WHERE c.table_schema = 'hms'
  AND c.table_name = ANY (ARRAY[
    'app_users', 'staff', 'user_roles', 'roles', 'role_permissions', 'permissions',
    'organizations', 'facilities', 'patients', 'appointments', 'encounters',
    'service_requests', 'lab_test_catalog', 'lab_orders', 'lab_order_items',
    'specimens', 'lab_results', 'medication_requests', 'medication_dispenses'
  ]::text[])
ORDER BY c.table_name, c.ordinal_position;

-- 3. Show actual foreign-key relationships among the workflow tables in the live database.
-- This reveals which links are enforced by constraints and which rely on application logic.
SELECT
  source_schema.nspname AS source_schema,
  source_table.relname AS source_table,
  source_column.attname AS source_column,
  target_schema.nspname AS referenced_schema,
  target_table.relname AS referenced_table,
  target_column.attname AS referenced_column,
  constraint_row.conname AS constraint_name
FROM pg_catalog.pg_constraint constraint_row
JOIN pg_catalog.pg_class source_table
  ON source_table.oid = constraint_row.conrelid
JOIN pg_catalog.pg_namespace source_schema
  ON source_schema.oid = source_table.relnamespace
JOIN pg_catalog.pg_class target_table
  ON target_table.oid = constraint_row.confrelid
JOIN pg_catalog.pg_namespace target_schema
  ON target_schema.oid = target_table.relnamespace
JOIN LATERAL unnest(constraint_row.conkey) WITH ORDINALITY AS source_key(attnum, key_ordinal)
  ON true
JOIN LATERAL unnest(constraint_row.confkey) WITH ORDINALITY AS target_key(attnum, key_ordinal)
  ON target_key.key_ordinal = source_key.key_ordinal
JOIN pg_catalog.pg_attribute source_column
  ON source_column.attrelid = source_table.oid
  AND source_column.attnum = source_key.attnum
JOIN pg_catalog.pg_attribute target_column
  ON target_column.attrelid = target_table.oid
  AND target_column.attnum = target_key.attnum
WHERE constraint_row.contype = 'f'
  AND source_schema.nspname = 'hms'
  AND source_table.relname = ANY (ARRAY[
    'app_users', 'staff', 'user_roles', 'role_permissions', 'facilities', 'patients',
    'appointments', 'encounters', 'service_requests', 'lab_orders', 'lab_order_items',
    'lab_test_catalog', 'specimens', 'lab_results', 'medication_requests', 'medication_dispenses'
  ]::text[])
ORDER BY source_table.relname, constraint_row.conname, source_key.key_ordinal;

-- 4. Show this HMS user's organization and role assignments, including scope and current effectiveness.
-- The supplied user UUID is matched as auth_user_id first, then as app_users.id if no auth match exists.
WITH params AS (
  SELECT
    '05b4f369-efc7-4afb-a48f-d0526faa8dba'::uuid AS supplied_user_id,
    '0e101720-386e-490a-9a64-d733420f9047'::uuid AS organization_id
), target_user AS (
  SELECT u.id, u.auth_user_id, u.status
  FROM hms.app_users u
  CROSS JOIN params p
  WHERE u.auth_user_id = p.supplied_user_id
  UNION ALL
  SELECT u.id, u.auth_user_id, u.status
  FROM hms.app_users u
  CROSS JOIN params p
  WHERE u.id = p.supplied_user_id
    AND NOT EXISTS (
      SELECT 1
      FROM hms.app_users auth_match
      WHERE auth_match.auth_user_id = p.supplied_user_id
    )
)
SELECT
  p.organization_id AS requested_organization_id,
  s.organization_id AS staff_organization_id,
  u.id AS hms_user_id,
  u.auth_user_id,
  u.status AS user_status,
  ur.id AS user_role_assignment_id,
  r.code AS role_code,
  r.name AS role_name,
  r.organization_id AS role_organization_id,
  r.active AS role_active,
  ur.active AS assignment_active,
  ur.facility_id,
  ur.department_id,
  ur.starts_at,
  ur.ends_at,
  (
    u.status = 'active'
    AND ur.active = true
    AND r.active = true
    AND (r.organization_id = p.organization_id OR r.organization_id IS NULL)
    AND (ur.starts_at IS NULL OR ur.starts_at <= CURRENT_TIMESTAMP)
    AND (ur.ends_at IS NULL OR ur.ends_at >= CURRENT_TIMESTAMP)
  ) AS currently_effective,
  (
    u.status = 'active'
    AND ur.active = true
    AND r.active = true
    AND ur.facility_id IS NULL
    AND ur.department_id IS NULL
    AND (r.organization_id = p.organization_id OR r.organization_id IS NULL)
    AND (ur.starts_at IS NULL OR ur.starts_at <= CURRENT_TIMESTAMP)
    AND (ur.ends_at IS NULL OR ur.ends_at >= CURRENT_TIMESTAMP)
  ) AS effective_for_unscoped_api_checks
FROM target_user u
CROSS JOIN params p
JOIN hms.staff s ON s.user_id = u.id
JOIN hms.user_roles ur ON ur.user_id = u.id
JOIN hms.roles r ON r.id = ur.role_id
WHERE s.organization_id = p.organization_id
ORDER BY r.code, ur.facility_id NULLS FIRST, ur.department_id NULLS FIRST;

-- 5. Show the requested effective permissions using the application's organization-wide,
-- unscoped permission rules. A permission absent from permissions or not granted by an
-- active/current qualifying role appears with granted = false.
WITH params AS (
  SELECT
    '05b4f369-efc7-4afb-a48f-d0526faa8dba'::uuid AS supplied_user_id,
    '0e101720-386e-490a-9a64-d733420f9047'::uuid AS organization_id
), requested_permissions AS (
  SELECT requested.code, requested.ordinality
  FROM unnest(ARRAY[
    'service_requests.read',
    'service_requests.create',
    'lab_orders.create',
    'lab_orders.submit',
    'patients.read',
    'lab_test_catalog.read',
    'specimens.create',
    'specimens.update',
    'specimens.process',
    'specimens.reject',
    'lab_results.read',
    'lab_results.create',
    'lab_results.update',
    'lab_results.verify',
    'medication_requests.read',
    'medication_requests.create',
    'medication_dispenses.create'
  ]::text[]) WITH ORDINALITY AS requested(code, ordinality)
), target_user AS (
  SELECT u.id, u.status
  FROM hms.app_users u
  CROSS JOIN params p
  WHERE u.auth_user_id = p.supplied_user_id
  UNION ALL
  SELECT u.id, u.status
  FROM hms.app_users u
  CROSS JOIN params p
  WHERE u.id = p.supplied_user_id
    AND NOT EXISTS (
      SELECT 1
      FROM hms.app_users auth_match
      WHERE auth_match.auth_user_id = p.supplied_user_id
    )
), permission_grants AS (
  SELECT
    permission_row.code AS permission_code,
    assigned_role.code AS role_code,
    assigned_role.name AS role_name,
    assigned_role.organization_id AS role_organization_id,
    assignment.facility_id,
    assignment.department_id
  FROM target_user app_user
  CROSS JOIN params p
  JOIN hms.staff staff
    ON staff.user_id = app_user.id
   AND staff.organization_id = p.organization_id
  JOIN hms.user_roles assignment
    ON assignment.user_id = app_user.id
  JOIN hms.roles assigned_role
    ON assigned_role.id = assignment.role_id
  JOIN hms.role_permissions role_permission
    ON role_permission.role_id = assigned_role.id
  JOIN hms.permissions permission_row
    ON permission_row.id = role_permission.permission_id
  JOIN requested_permissions requested
    ON requested.code = permission_row.code
  WHERE app_user.status = 'active'
    AND assignment.active = true
    AND assignment.facility_id IS NULL
    AND assignment.department_id IS NULL
    AND assigned_role.active = true
    AND (assigned_role.organization_id = p.organization_id OR assigned_role.organization_id IS NULL)
    AND (assignment.starts_at IS NULL OR assignment.starts_at <= CURRENT_TIMESTAMP)
    AND (assignment.ends_at IS NULL OR assignment.ends_at >= CURRENT_TIMESTAMP)
)
SELECT
  requested.code AS permission_code,
  (COUNT(permission_grants.permission_code) > 0) AS granted,
  COALESCE(
    jsonb_agg(DISTINCT jsonb_build_object(
      'role_code', permission_grants.role_code,
      'role_name', permission_grants.role_name,
      'role_organization_id', permission_grants.role_organization_id,
      'facility_id', permission_grants.facility_id,
      'department_id', permission_grants.department_id
    )) FILTER (WHERE permission_grants.permission_code IS NOT NULL),
    '[]'::jsonb
  ) AS granting_roles
FROM requested_permissions requested
LEFT JOIN permission_grants ON permission_grants.permission_code = requested.code
GROUP BY requested.code, requested.ordinality
ORDER BY requested.ordinality;

-- 6. Catalog totals for the target organization, including organization ID in the summary.
SELECT
  '0e101720-386e-490a-9a64-d733420f9047'::uuid AS organization_id,
  COUNT(*) AS total_tests,
  COUNT(*) FILTER (WHERE catalog.active = true) AS active_tests,
  COUNT(*) FILTER (WHERE catalog.active = false) AS inactive_tests
FROM hms.lab_test_catalog catalog
WHERE catalog.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid;

-- 7. Active test names/codes and organization IDs for the target organization.
SELECT
  catalog.organization_id,
  catalog.id AS test_id,
  catalog.code AS test_code,
  catalog.name AS test_name,
  catalog.active
FROM hms.lab_test_catalog catalog
WHERE catalog.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
  AND catalog.active = true
ORDER BY catalog.code, catalog.name;

-- 8. Organization-wide service request totals, including the laboratory subset.
SELECT
  '0e101720-386e-490a-9a64-d733420f9047'::uuid AS organization_id,
  (
    SELECT COUNT(*)
    FROM hms.service_requests sr
    JOIN hms.facilities f ON f.id = sr.facility_id
    WHERE f.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
  ) AS total_service_requests,
  (
    SELECT COUNT(*)
    FROM hms.service_requests sr
    JOIN hms.facilities f ON f.id = sr.facility_id
    WHERE f.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
      AND sr.request_type = 'laboratory'
  ) AS laboratory_service_requests;

-- 9. Service request counts by request type and status; laboratory rows give lab-request statuses.
SELECT
  f.organization_id,
  sr.request_type,
  sr.status,
  COUNT(*) AS request_count
FROM hms.service_requests sr
JOIN hms.facilities f ON f.id = sr.facility_id
WHERE f.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
GROUP BY f.organization_id, sr.request_type, sr.status
ORDER BY sr.request_type, sr.status;

-- 10. Trace each laboratory service request through encounter/appointment, lab orders,
-- ordered test snapshots, specimens, and results. IDs/statuses and consistency flags are
-- returned; patient names and result values are not.
WITH organization_laboratory_requests AS (
  SELECT
    sr.id AS service_request_id,
    sr.request_number,
    sr.status AS service_request_status,
    sr.patient_id AS service_request_patient_id,
    sr.encounter_id AS service_request_encounter_id,
    sr.facility_id,
    f.organization_id,
    patient.organization_id AS patient_organization_id,
    encounter.id AS matched_encounter_id,
    encounter.patient_id AS encounter_patient_id,
    encounter.facility_id AS encounter_facility_id,
    encounter.status AS encounter_status,
    encounter.appointment_id,
    appointment.patient_id AS appointment_patient_id,
    appointment.facility_id AS appointment_facility_id,
    appointment.status AS appointment_status
  FROM hms.service_requests sr
  JOIN hms.facilities f ON f.id = sr.facility_id
  LEFT JOIN hms.patients patient ON patient.id = sr.patient_id
  LEFT JOIN hms.encounters encounter ON encounter.id = sr.encounter_id
  LEFT JOIN hms.appointments appointment ON appointment.id = encounter.appointment_id
  WHERE f.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
    AND sr.request_type = 'laboratory'
)
SELECT
  request.organization_id,
  request.facility_id,
  request.service_request_id,
  request.request_number,
  request.service_request_status,
  request.service_request_patient_id AS patient_id,
  request.patient_organization_id,
  (request.patient_organization_id = request.organization_id) AS patient_organization_matches,
  request.service_request_encounter_id AS encounter_id,
  request.matched_encounter_id IS NOT NULL AS encounter_found,
  request.encounter_status,
  request.encounter_patient_id,
  (request.encounter_patient_id = request.service_request_patient_id) AS encounter_patient_matches,
  request.encounter_facility_id,
  (request.encounter_facility_id = request.facility_id) AS encounter_facility_matches,
  request.appointment_id,
  request.appointment_status,
  (request.appointment_patient_id IS NOT NULL) AS appointment_found,
  request.appointment_patient_id,
  request.appointment_facility_id,
  (request.appointment_id IS NOT NULL
    AND request.appointment_patient_id = request.service_request_patient_id) AS appointment_patient_matches,
  (request.appointment_id IS NOT NULL
    AND request.appointment_facility_id = request.facility_id) AS appointment_facility_matches,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'lab_order_id', lab_order.id,
      'status', lab_order.status,
      'patient_id', lab_order.patient_id,
      'encounter_id', lab_order.encounter_id,
      'patient_matches_service_request', lab_order.patient_id = request.service_request_patient_id,
      'encounter_matches_service_request', lab_order.encounter_id IS NOT DISTINCT FROM request.service_request_encounter_id,
      'order_items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'lab_order_item_id', order_item.id,
          'test_id', order_item.test_id,
          'test_code', order_item.test_code_snapshot,
          'test_name', order_item.test_name_snapshot,
          'status', order_item.status
        ) ORDER BY order_item.created_at, order_item.id)
        FROM hms.lab_order_items order_item
        WHERE order_item.lab_order_id = lab_order.id
      ), '[]'::jsonb),
      'specimens', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'specimen_id', specimen.id,
          'status', specimen.status,
          'patient_id', specimen.patient_id,
          'encounter_id', specimen.encounter_id,
          'patient_matches_order', specimen.patient_id = lab_order.patient_id,
          'encounter_matches_order', specimen.encounter_id IS NOT DISTINCT FROM lab_order.encounter_id
        ) ORDER BY specimen.created_at, specimen.id)
        FROM hms.specimens specimen
        WHERE specimen.lab_order_id = lab_order.id
      ), '[]'::jsonb),
      'results', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'lab_result_id', lab_result.id,
          'status', lab_result.result_status,
          'lab_order_item_id', lab_result.lab_order_item_id,
          'specimen_id', lab_result.specimen_id,
          'patient_id', lab_result.patient_id,
          'encounter_id', lab_result.encounter_id,
          'verified_by_staff_id', lab_result.verified_by_staff_id,
          'verified_at', lab_result.verified_at,
          'patient_matches_order', lab_result.patient_id = lab_order.patient_id,
          'encounter_matches_order', lab_result.encounter_id IS NOT DISTINCT FROM lab_order.encounter_id,
          'specimen_matches_order', CASE
            WHEN lab_result.specimen_id IS NULL THEN NULL
            ELSE EXISTS (
              SELECT 1
              FROM hms.specimens result_specimen
              WHERE result_specimen.id = lab_result.specimen_id
                AND result_specimen.lab_order_id = lab_order.id
                AND result_specimen.patient_id = lab_order.patient_id
            )
          END
        ) ORDER BY lab_result.created_at, lab_result.id)
        FROM hms.lab_results lab_result
        WHERE lab_result.lab_order_id = lab_order.id
      ), '[]'::jsonb)
    ) ORDER BY lab_order.ordered_at, lab_order.id)
    FROM hms.lab_orders lab_order
    WHERE lab_order.service_request_id = request.service_request_id
  ), '[]'::jsonb) AS lab_orders
FROM organization_laboratory_requests request
ORDER BY request.request_number;

-- 11. For each organization lab result, show prescriptions associated through the same
-- patient and non-null encounter, then their linked pharmacy dispenses. The schema has no
-- direct lab_result-to-medication_request key; this query tests the shared-encounter path.
SELECT
  f.organization_id,
  sr.id AS service_request_id,
  lab_order.id AS lab_order_id,
  lab_result.id AS lab_result_id,
  lab_result.result_status,
  lab_result.patient_id,
  lab_result.encounter_id AS result_encounter_id,
  lab_order.encounter_id AS order_encounter_id,
  sr.encounter_id AS service_request_encounter_id,
  COALESCE(lab_result.encounter_id, lab_order.encounter_id, sr.encounter_id) AS resolved_encounter_id,
  (lab_result.encounter_id IS NOT NULL
    AND lab_result.encounter_id = lab_order.encounter_id
    AND lab_result.encounter_id = sr.encounter_id) AS all_lab_stages_share_encounter,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'medication_request_id', medication_request.id,
      'status', medication_request.status,
      'medication_id', medication_request.medication_id,
      'patient_id', medication_request.patient_id,
      'encounter_id', medication_request.encounter_id,
      'dispenses', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'medication_dispense_id', dispense.id,
          'status', dispense.status,
          'medication_request_id', dispense.medication_request_id,
          'patient_id', dispense.patient_id,
          'encounter_id', dispense.encounter_id,
          'patient_matches_request', dispense.patient_id = medication_request.patient_id,
          'encounter_matches_request', dispense.encounter_id IS NOT DISTINCT FROM medication_request.encounter_id
        ) ORDER BY dispense.dispensed_at, dispense.id)
        FROM hms.medication_dispenses dispense
        WHERE dispense.medication_request_id = medication_request.id
      ), '[]'::jsonb)
    ) ORDER BY medication_request.authored_at, medication_request.id)
    FROM hms.medication_requests medication_request
    WHERE lab_result.patient_id = medication_request.patient_id
      AND COALESCE(lab_result.encounter_id, lab_order.encounter_id, sr.encounter_id) IS NOT NULL
      AND medication_request.encounter_id = COALESCE(lab_result.encounter_id, lab_order.encounter_id, sr.encounter_id)
      AND EXISTS (
        SELECT 1
        FROM hms.patients medication_patient
        WHERE medication_patient.id = medication_request.patient_id
          AND medication_patient.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
      )
  ), '[]'::jsonb) AS prescriptions_for_same_patient_encounter
FROM hms.lab_results lab_result
JOIN hms.lab_orders lab_order ON lab_order.id = lab_result.lab_order_id
JOIN hms.service_requests sr ON sr.id = lab_order.service_request_id
JOIN hms.facilities f ON f.id = sr.facility_id
WHERE f.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
  AND sr.request_type = 'laboratory'
ORDER BY lab_result.created_at, lab_result.id;

-- 12. Organization-wide prescription/dispense linkage totals and consistency counts.
WITH organization_medication_requests AS (
  SELECT medication_request.id, medication_request.patient_id, medication_request.encounter_id
  FROM hms.medication_requests medication_request
  JOIN hms.patients patient ON patient.id = medication_request.patient_id
  WHERE patient.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
), organization_medication_dispenses AS (
  SELECT
    dispense.id,
    dispense.medication_request_id,
    dispense.patient_id,
    dispense.encounter_id,
    dispense.status
  FROM hms.medication_dispenses dispense
  JOIN hms.patients patient ON patient.id = dispense.patient_id
  WHERE patient.organization_id = '0e101720-386e-490a-9a64-d733420f9047'::uuid
)
SELECT
  (SELECT COUNT(*) FROM organization_medication_requests) AS medication_request_count,
  (SELECT COUNT(*) FROM organization_medication_dispenses) AS medication_dispense_count,
  (SELECT COUNT(*)
   FROM organization_medication_dispenses dispense
   WHERE dispense.medication_request_id IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM organization_medication_requests med_request
       WHERE med_request.id = dispense.medication_request_id
     )) AS dispenses_linked_to_request,
  (SELECT COUNT(*)
   FROM organization_medication_dispenses dispense
   WHERE dispense.medication_request_id IS NULL
      OR NOT EXISTS (
        SELECT 1
       FROM organization_medication_requests med_request
       WHERE med_request.id = dispense.medication_request_id
      )) AS dispenses_without_organization_request_link,
  (SELECT COUNT(*)
   FROM organization_medication_dispenses dispense
   JOIN organization_medication_requests med_request
     ON med_request.id = dispense.medication_request_id
   WHERE dispense.patient_id <> med_request.patient_id) AS patient_reference_mismatches,
  (SELECT COUNT(*)
   FROM organization_medication_dispenses dispense
   JOIN organization_medication_requests med_request
     ON med_request.id = dispense.medication_request_id
   WHERE dispense.encounter_id IS DISTINCT FROM med_request.encounter_id) AS encounter_reference_mismatches,
  (SELECT COALESCE(
     jsonb_agg(jsonb_build_object('status', status, 'count', status_count) ORDER BY status),
     '[]'::jsonb
   )
   FROM (
     SELECT dispense.status, COUNT(*) AS status_count
     FROM organization_medication_dispenses dispense
     GROUP BY dispense.status
   ) dispense_statuses) AS dispense_status_counts;
