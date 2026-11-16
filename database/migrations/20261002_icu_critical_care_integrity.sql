BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '180s';

-- This migration is intentionally additive. It does not seed data, grant
-- permissions, change RLS, or modify shared clinical records.
-- Mutation lock contract for the application layer: lock the ICU stay first;
-- then lock every source/destination bed or device in UUID order; then the
-- active assignment rows; then append clinical history and the audit and
-- idempotency outcome in the same transaction. Row guards acquire parent locks
-- before relationship checks; a physical-bed guard locks its unit, bed/ward,
-- then optional locations in UUID order. Guards never rewrite shared records.
DO $$
BEGIN
  IF to_regclass('hms.icu_stays') IS NULL
     OR to_regclass('hms.icu_units') IS NULL
     OR to_regclass('hms.icu_beds') IS NULL
     OR to_regclass('hms.icu_bed_assignments') IS NULL
     OR to_regclass('hms.icu_monitoring_records') IS NULL
     OR to_regclass('hms.icu_assessments') IS NULL
     OR to_regclass('hms.icu_fluid_records') IS NULL
     OR to_regclass('hms.icu_rounds') IS NULL
     OR to_regclass('hms.icu_clinical_events') IS NULL
     OR to_regclass('hms.icu_handovers') IS NULL
     OR to_regclass('hms.icu_discharge_summaries') IS NULL
     OR to_regclass('hms.ventilators') IS NULL
     OR to_regclass('hms.ventilator_assignments') IS NULL
     OR to_regclass('hms.ventilator_settings') IS NULL
     OR to_regclass('hms.ventilator_events') IS NULL
     OR to_regclass('hms.facilities') IS NULL
     OR to_regclass('hms.organizations') IS NULL
     OR to_regclass('hms.patients') IS NULL
     OR to_regclass('hms.encounters') IS NULL
     OR to_regclass('hms.admissions') IS NULL
     OR to_regclass('hms.staff') IS NULL
     OR to_regclass('hms.app_users') IS NULL
     OR to_regclass('hms.departments') IS NULL
     OR to_regclass('hms.locations') IS NULL
     OR to_regclass('hms.wards') IS NULL
     OR to_regclass('hms.beds') IS NULL
     OR to_regclass('hms.assets') IS NULL THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: a required baseline relation is missing';
  END IF;

  -- The new persisted assessment state cannot safely classify pre-existing
  -- assessments as draft. Require a reviewed mapping if any have appeared.
  IF EXISTS (SELECT 1 FROM hms.icu_assessments) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: existing assessments need an approved draft/final status mapping';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_stays s
    JOIN hms.encounters e ON e.id = s.encounter_id
    WHERE s.encounter_id IS NULL
       OR e.patient_id IS DISTINCT FROM s.patient_id
       OR e.facility_id IS DISTINCT FROM s.facility_id
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_stays s
    LEFT JOIN hms.encounters e ON e.id = s.encounter_id
    WHERE s.encounter_id IS NULL OR e.id IS NULL
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: stay patient/encounter/facility links need review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_stays s
    JOIN hms.admissions a ON a.id = s.admission_id
    WHERE a.patient_id IS DISTINCT FROM s.patient_id
       OR a.encounter_id IS DISTINCT FROM s.encounter_id
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: stay admission links need review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_stays s
    JOIN hms.facilities f ON f.id = s.facility_id
    JOIN hms.patients p ON p.id = s.patient_id
    WHERE p.organization_id IS DISTINCT FROM f.organization_id
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: stay patient/facility organizations differ';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_stays s
    JOIN hms.icu_units u ON u.id = s.icu_unit_id
    WHERE u.facility_id IS DISTINCT FROM s.facility_id
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_units u
    JOIN hms.departments d ON d.id = u.department_id
    WHERE d.facility_id IS DISTINCT FROM u.facility_id
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_units u
    JOIN hms.locations l ON l.id = u.location_id
    WHERE l.facility_id IS DISTINCT FROM u.facility_id
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: ICU unit facility links need review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_stays s
    JOIN hms.facilities f ON f.id = s.facility_id
    JOIN hms.staff st ON st.id IN (s.attending_staff_id, s.admitting_staff_id)
    WHERE st.organization_id IS DISTINCT FROM f.organization_id
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: stay staff organization links need review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_beds ib
    JOIN hms.icu_units u ON u.id = ib.icu_unit_id
    JOIN hms.beds b ON b.id = ib.bed_id
    JOIN hms.wards w ON w.id = b.ward_id
    WHERE w.facility_id IS DISTINCT FROM u.facility_id
       OR (b.location_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM hms.locations l
         WHERE l.id = b.location_id AND l.facility_id = u.facility_id
       ))
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: ICU overlay and physical-bed facilities differ';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_bed_assignments ba
    JOIN hms.icu_stays s ON s.id = ba.icu_stay_id
    JOIN hms.icu_beds ib ON ib.id = ba.icu_bed_id
    JOIN hms.icu_units u ON u.id = ib.icu_unit_id
    WHERE s.facility_id IS DISTINCT FROM u.facility_id
       OR (ba.released_at IS NULL AND (
         s.icu_bed_id IS DISTINCT FROM ba.icu_bed_id
         OR s.icu_unit_id IS DISTINCT FROM ib.icu_unit_id
         OR s.status IN ('transferred','discharged','deceased','cancelled')
       ))
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_stays s
    LEFT JOIN hms.icu_bed_assignments ba
      ON ba.icu_stay_id = s.id AND ba.released_at IS NULL
    WHERE s.icu_bed_id IS DISTINCT FROM ba.icu_bed_id
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: current bed projections and open assignments differ';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.ventilators v
    JOIN hms.assets a ON a.id = v.asset_id
    WHERE a.facility_id IS DISTINCT FROM v.facility_id
  ) OR EXISTS (
    SELECT 1 FROM hms.ventilator_assignments va
    JOIN hms.icu_stays s ON s.id = va.icu_stay_id
    JOIN hms.ventilators v ON v.id = va.ventilator_id
    WHERE va.patient_id IS DISTINCT FROM s.patient_id
       OR v.facility_id IS DISTINCT FROM s.facility_id
       OR (va.released_at IS NULL AND (
         s.status IN ('transferred','discharged','deceased','cancelled')
         OR v.current_icu_bed_id IS DISTINCT FROM s.icu_bed_id
       ))
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: ventilator asset/stay relationships need review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_bed_assignments
    WHERE released_at IS NULL
    GROUP BY icu_bed_id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_bed_assignments
    WHERE released_at IS NULL
    GROUP BY icu_stay_id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.ventilator_assignments
    WHERE released_at IS NULL
    GROUP BY ventilator_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: duplicate open bed/device assignments require review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.icu_stays
    WHERE status NOT IN (
      'planned','awaiting_admission','admitted','active','discharge_pending',
      'transferred','discharged','deceased','cancelled'
    )
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: existing stay status is outside the approved lifecycle';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.encounters
    GROUP BY id, patient_id, facility_id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.admissions
    GROUP BY id, patient_id, encounter_id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.staff
    GROUP BY organization_id, id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.locations
    GROUP BY facility_id, id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.wards
    GROUP BY facility_id, id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.assets
    GROUP BY facility_id, id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_units
    GROUP BY facility_id, id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_beds
    GROUP BY id, icu_unit_id HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_stays
    GROUP BY id, patient_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: a composite parent key contains duplicate tuples';
  END IF;

  IF EXISTS (SELECT 1 FROM hms.icu_beds WHERE bed_id IS NULL) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: an ICU overlay has no shared physical bed';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.icu_stays WHERE created_by IS NULL) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: existing stays need an attributable creator';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM hms.icu_stays s
    JOIN hms.facilities f ON f.id = s.facility_id
    WHERE NOT EXISTS (
      SELECT 1 FROM hms.staff st
      WHERE st.user_id = s.created_by
        AND st.organization_id = f.organization_id
    )
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: stay creators need same-organization staff mappings';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.icu_bed_assignments
    WHERE assigned_by IS NULL
       OR ((released_at IS NULL) <> (released_by IS NULL))
  ) OR EXISTS (
    SELECT 1 FROM hms.ventilator_assignments
    WHERE assigned_by IS NULL
       OR ((released_at IS NULL) <> (released_by IS NULL))
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: assignment actor/time pairs need review';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.icu_handovers
    WHERE acknowledged_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: acknowledged handovers need an approved actor mapping';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM hms.icu_bed_assignments ba
    JOIN hms.icu_stays s ON s.id = ba.icu_stay_id
    JOIN hms.facilities f ON f.id = s.facility_id
    WHERE NOT EXISTS (
      SELECT 1 FROM hms.staff st
      WHERE st.user_id = ba.assigned_by
        AND st.organization_id = f.organization_id
    )
       OR (ba.released_by IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM hms.staff st
         WHERE st.user_id = ba.released_by
           AND st.organization_id = f.organization_id
       ))
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: bed-assignment app-user actors need same-organization staff mappings';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.icu_stays
    WHERE encounter_id IS NULL
       OR (status IN ('admitted','active','discharge_pending','transferred','discharged','deceased') AND admission_id IS NULL)
       OR status = 'cancelled'
       OR (status IN ('transferred','discharged','deceased') AND (
         discharge_datetime IS NULL OR nullif(btrim(discharge_reason), '') IS NULL
         OR (status <> 'deceased' AND nullif(btrim(discharge_destination), '') IS NULL)
       ))
       OR (status NOT IN ('transferred','discharged','deceased') AND discharge_datetime IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'ICU integrity migration stopped: existing stays do not satisfy the approved lifecycle fields';
  END IF;
END;
$$;

-- Parent keys reused by the composite foreign keys below. Facilities,
-- patients, and departments already have matching unique keys in the baseline.
ALTER TABLE hms.encounters
  ADD CONSTRAINT encounters_icu_patient_facility_uq UNIQUE (id, patient_id, facility_id);
ALTER TABLE hms.admissions
  ADD CONSTRAINT admissions_icu_patient_encounter_uq UNIQUE (id, patient_id, encounter_id);
ALTER TABLE hms.staff
  ADD CONSTRAINT staff_icu_organization_id_uq UNIQUE (organization_id, id);
ALTER TABLE hms.locations
  ADD CONSTRAINT locations_icu_facility_id_uq UNIQUE (facility_id, id);
ALTER TABLE hms.wards
  ADD CONSTRAINT wards_icu_facility_id_uq UNIQUE (facility_id, id);
ALTER TABLE hms.assets
  ADD CONSTRAINT assets_icu_facility_id_uq UNIQUE (facility_id, id);
ALTER TABLE hms.icu_units
  ADD CONSTRAINT icu_units_facility_id_uq UNIQUE (facility_id, id);
ALTER TABLE hms.icu_beds
  ADD CONSTRAINT icu_beds_id_unit_uq UNIQUE (id, icu_unit_id);
ALTER TABLE hms.icu_stays
  ADD CONSTRAINT icu_stays_id_patient_uq UNIQUE (id, patient_id);

ALTER TABLE hms.icu_stays
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN cancellation_reason text;

ALTER TABLE hms.icu_stays ALTER COLUMN status SET DEFAULT 'planned';
ALTER TABLE hms.icu_stays ALTER COLUMN encounter_id SET NOT NULL;
ALTER TABLE hms.icu_stays ALTER COLUMN created_by SET NOT NULL;
ALTER TABLE hms.icu_beds ALTER COLUMN bed_id SET NOT NULL;
ALTER TABLE hms.icu_bed_assignments ALTER COLUMN assigned_by SET NOT NULL;
ALTER TABLE hms.ventilator_assignments ALTER COLUMN assigned_by SET NOT NULL;

ALTER TABLE hms.icu_handovers
  ADD COLUMN acknowledged_by_staff_id uuid;

ALTER TABLE hms.icu_bed_assignments
  ADD CONSTRAINT icu_bed_assignments_release_actor_pair_check
    CHECK ((released_at IS NULL) = (released_by IS NULL));
ALTER TABLE hms.ventilator_assignments
  ADD CONSTRAINT ventilator_assignments_release_actor_pair_check
    CHECK ((released_at IS NULL) = (released_by IS NULL));

ALTER TABLE hms.icu_assessments
  ADD COLUMN assessment_status text NOT NULL DEFAULT 'draft',
  ADD COLUMN finalized_at timestamp with time zone,
  ADD COLUMN finalized_by uuid,
  ADD COLUMN supersedes_id uuid,
  ADD COLUMN correction_reason text;

ALTER TABLE hms.icu_monitoring_records
  ADD COLUMN supersedes_id uuid,
  ADD COLUMN correction_reason text;
ALTER TABLE hms.icu_fluid_records
  ADD COLUMN supersedes_id uuid,
  ADD COLUMN correction_reason text;
ALTER TABLE hms.ventilator_settings
  ADD COLUMN supersedes_id uuid,
  ADD COLUMN correction_reason text;
ALTER TABLE hms.ventilator_events
  ADD COLUMN supersedes_id uuid,
  ADD COLUMN correction_reason text;

CREATE TABLE hms.icu_stay_staff_assignments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  icu_stay_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  role text NOT NULL,
  starts_at timestamp with time zone NOT NULL DEFAULT now(),
  ends_at timestamp with time zone,
  assigned_by_user_id uuid NOT NULL,
  assigned_by_staff_id uuid NOT NULL,
  reason text NOT NULL,
  context text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT icu_stay_staff_assignments_pkey PRIMARY KEY (id),
  CONSTRAINT icu_stay_staff_assignments_interval_check
    CHECK (ends_at IS NULL OR ends_at >= starts_at),
  CONSTRAINT icu_stay_staff_assignments_reason_check
    CHECK (length(btrim(reason)) > 0),
  CONSTRAINT icu_stay_staff_assignments_role_check
    CHECK (length(btrim(role)) > 0),
  CONSTRAINT icu_stay_staff_assignments_stay_fkey
    FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id),
  CONSTRAINT icu_stay_staff_assignments_staff_fkey
    FOREIGN KEY (staff_id) REFERENCES hms.staff(id),
  CONSTRAINT icu_stay_staff_assignments_assigned_user_fkey
    FOREIGN KEY (assigned_by_user_id) REFERENCES hms.app_users(id),
  CONSTRAINT icu_stay_staff_assignments_assigned_staff_fkey
    FOREIGN KEY (assigned_by_staff_id) REFERENCES hms.staff(id)
);

CREATE TABLE hms.icu_action_requests (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  organization_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  operation text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash character(64) NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  outcome jsonb NOT NULL DEFAULT '{}'::jsonb,
  resource_type text,
  resource_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  completed_at timestamp with time zone,
  CONSTRAINT icu_action_requests_pkey PRIMARY KEY (id),
  CONSTRAINT icu_action_requests_org_fkey
    FOREIGN KEY (organization_id) REFERENCES hms.organizations(id),
  CONSTRAINT icu_action_requests_actor_fkey
    FOREIGN KEY (actor_user_id) REFERENCES hms.app_users(id),
  CONSTRAINT icu_action_requests_operation_check
    CHECK (length(btrim(operation)) > 0),
  CONSTRAINT icu_action_requests_key_check
    CHECK (length(btrim(idempotency_key)) > 0),
  CONSTRAINT icu_action_requests_hash_check
    CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT icu_action_requests_status_check
    CHECK (status IN ('pending','completed')),
  CONSTRAINT icu_action_requests_outcome_check
    CHECK (jsonb_typeof(outcome) = 'object'),
  CONSTRAINT icu_action_requests_resource_pair_check
    CHECK ((resource_type IS NULL) = (resource_id IS NULL)),
  CONSTRAINT icu_action_requests_completion_check
    CHECK (
      (status = 'pending' AND completed_at IS NULL)
      OR (status = 'completed' AND completed_at IS NOT NULL)
    ),
  CONSTRAINT icu_action_requests_time_order_check
    CHECK (completed_at IS NULL OR completed_at >= created_at),
  CONSTRAINT icu_action_requests_resource_type_check
    CHECK (resource_type IS NULL OR length(btrim(resource_type)) > 0),
  CONSTRAINT icu_action_requests_scope_key_uq
    UNIQUE (organization_id, actor_user_id, operation, idempotency_key)
);

COMMENT ON COLUMN hms.icu_stay_staff_assignments.role IS
  'Must use the separately approved clinical role vocabulary; this migration intentionally defines no role values.';
COMMENT ON COLUMN hms.icu_action_requests.outcome IS
  'Minimal replay outcome only; do not store the clinical request payload or clinical narrative here.';

ALTER TABLE hms.icu_stays
  ADD CONSTRAINT icu_stays_version_positive_check CHECK (version > 0),
  ADD CONSTRAINT icu_stays_lifecycle_status_check CHECK (status IN (
    'planned','awaiting_admission','admitted','active','discharge_pending',
    'transferred','discharged','deceased','cancelled'
  )),
  ADD CONSTRAINT icu_stays_encounter_required_check CHECK (encounter_id IS NOT NULL),
  ADD CONSTRAINT icu_stays_admission_lifecycle_check CHECK (
    status NOT IN ('admitted','active','discharge_pending','transferred','discharged','deceased')
    OR admission_id IS NOT NULL
  ),
  ADD CONSTRAINT icu_stays_cancellation_reason_check CHECK (
    (status = 'cancelled' AND cancellation_reason IS NOT NULL AND length(btrim(cancellation_reason)) > 0)
    OR (status <> 'cancelled' AND cancellation_reason IS NULL)
  ),
  ADD CONSTRAINT icu_stays_disposition_check CHECK (
    (
      status IN ('transferred','discharged','deceased')
      AND discharge_datetime IS NOT NULL
      AND discharge_reason IS NOT NULL
      AND length(btrim(discharge_reason)) > 0
      AND (status = 'deceased' OR (discharge_destination IS NOT NULL AND length(btrim(discharge_destination)) > 0))
    )
    OR (status NOT IN ('transferred','discharged','deceased') AND discharge_datetime IS NULL)
  ),
  ADD CONSTRAINT icu_stays_encounter_patient_facility_fkey
    FOREIGN KEY (encounter_id, patient_id, facility_id)
    REFERENCES hms.encounters(id, patient_id, facility_id),
  ADD CONSTRAINT icu_stays_admission_patient_encounter_fkey
    FOREIGN KEY (admission_id, patient_id, encounter_id)
    REFERENCES hms.admissions(id, patient_id, encounter_id),
  ADD CONSTRAINT icu_stays_unit_facility_fkey
    FOREIGN KEY (facility_id, icu_unit_id)
    REFERENCES hms.icu_units(facility_id, id),
  ADD CONSTRAINT icu_stays_bed_unit_fkey
    FOREIGN KEY (icu_bed_id, icu_unit_id)
    REFERENCES hms.icu_beds(id, icu_unit_id);

ALTER TABLE hms.icu_units
  ADD CONSTRAINT icu_units_department_facility_fkey
    FOREIGN KEY (facility_id, department_id)
    REFERENCES hms.departments(facility_id, id),
  ADD CONSTRAINT icu_units_location_facility_fkey
    FOREIGN KEY (facility_id, location_id)
    REFERENCES hms.locations(facility_id, id);

ALTER TABLE hms.icu_assessments
  ADD CONSTRAINT icu_assessments_status_check
    CHECK (assessment_status IN ('draft','finalized')),
  ADD CONSTRAINT icu_assessments_finalization_check
    CHECK (
      (assessment_status = 'draft' AND finalized_at IS NULL AND finalized_by IS NULL)
      OR (assessment_status = 'finalized' AND finalized_at IS NOT NULL AND finalized_by IS NOT NULL)
    ),
  ADD CONSTRAINT icu_assessments_correction_check
    CHECK (
      (supersedes_id IS NULL AND correction_reason IS NULL)
      OR (supersedes_id IS NOT NULL AND supersedes_id <> id
          AND correction_reason IS NOT NULL AND length(btrim(correction_reason)) > 0
          AND assessed_by IS NOT NULL)
    ),
  ADD CONSTRAINT icu_assessments_id_stay_uq UNIQUE (id, icu_stay_id),
  ADD CONSTRAINT icu_assessments_supersedes_fkey
    FOREIGN KEY (supersedes_id, icu_stay_id)
    REFERENCES hms.icu_assessments(id, icu_stay_id),
  ADD CONSTRAINT icu_assessments_finalized_by_fkey
    FOREIGN KEY (finalized_by) REFERENCES hms.staff(id);

ALTER TABLE hms.icu_monitoring_records
  ADD CONSTRAINT icu_monitoring_records_correction_check
    CHECK (
      (supersedes_id IS NULL AND correction_reason IS NULL)
      OR (supersedes_id IS NOT NULL AND supersedes_id <> id
          AND correction_reason IS NOT NULL AND length(btrim(correction_reason)) > 0
          AND recorded_by IS NOT NULL)
    ),
  ADD CONSTRAINT icu_monitoring_records_id_stay_uq UNIQUE (id, icu_stay_id),
  ADD CONSTRAINT icu_monitoring_records_supersedes_fkey
    FOREIGN KEY (supersedes_id, icu_stay_id)
    REFERENCES hms.icu_monitoring_records(id, icu_stay_id);

ALTER TABLE hms.icu_fluid_records
  ADD CONSTRAINT icu_fluid_records_correction_check
    CHECK (
      (supersedes_id IS NULL AND correction_reason IS NULL)
      OR (supersedes_id IS NOT NULL AND supersedes_id <> id
          AND correction_reason IS NOT NULL AND length(btrim(correction_reason)) > 0
          AND recorded_by IS NOT NULL)
    ),
  ADD CONSTRAINT icu_fluid_records_id_stay_uq UNIQUE (id, icu_stay_id),
  ADD CONSTRAINT icu_fluid_records_supersedes_fkey
    FOREIGN KEY (supersedes_id, icu_stay_id)
    REFERENCES hms.icu_fluid_records(id, icu_stay_id);

ALTER TABLE hms.ventilator_settings
  ADD CONSTRAINT ventilator_settings_correction_check
    CHECK (
      (supersedes_id IS NULL AND correction_reason IS NULL)
      OR (supersedes_id IS NOT NULL AND supersedes_id <> id
          AND correction_reason IS NOT NULL AND length(btrim(correction_reason)) > 0
          AND recorded_by IS NOT NULL)
    ),
  ADD CONSTRAINT ventilator_settings_id_assignment_uq UNIQUE (id, ventilator_assignment_id),
  ADD CONSTRAINT ventilator_settings_supersedes_fkey
    FOREIGN KEY (supersedes_id, ventilator_assignment_id)
    REFERENCES hms.ventilator_settings(id, ventilator_assignment_id);

ALTER TABLE hms.ventilator_events
  ADD CONSTRAINT ventilator_events_correction_check
    CHECK (
      (supersedes_id IS NULL AND correction_reason IS NULL)
      OR (supersedes_id IS NOT NULL AND supersedes_id <> id
          AND correction_reason IS NOT NULL AND length(btrim(correction_reason)) > 0
          AND staff_id IS NOT NULL)
    ),
  ADD CONSTRAINT ventilator_events_id_assignment_uq UNIQUE (id, ventilator_assignment_id),
  ADD CONSTRAINT ventilator_events_supersedes_fkey
    FOREIGN KEY (supersedes_id, ventilator_assignment_id)
    REFERENCES hms.ventilator_events(id, ventilator_assignment_id);

ALTER TABLE hms.icu_handovers
  ADD CONSTRAINT icu_handovers_acknowledgement_pair_check
    CHECK ((acknowledged_at IS NULL) = (acknowledged_by_staff_id IS NULL)),
  ADD CONSTRAINT icu_handovers_acknowledged_by_fkey
    FOREIGN KEY (acknowledged_by_staff_id) REFERENCES hms.staff(id);

ALTER TABLE hms.ventilators
  ADD CONSTRAINT ventilators_asset_facility_fkey
    FOREIGN KEY (facility_id, asset_id)
    REFERENCES hms.assets(facility_id, id);

ALTER TABLE hms.icu_monitoring_records
  ADD CONSTRAINT icu_monitoring_records_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);
ALTER TABLE hms.icu_assessments
  ADD CONSTRAINT icu_assessments_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);
ALTER TABLE hms.icu_fluid_records
  ADD CONSTRAINT icu_fluid_records_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);
ALTER TABLE hms.icu_rounds
  ADD CONSTRAINT icu_rounds_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);
ALTER TABLE hms.icu_clinical_events
  ADD CONSTRAINT icu_clinical_events_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);
ALTER TABLE hms.icu_handovers
  ADD CONSTRAINT icu_handovers_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);
ALTER TABLE hms.icu_discharge_summaries
  ADD CONSTRAINT icu_discharge_summaries_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);
ALTER TABLE hms.ventilator_assignments
  ADD CONSTRAINT ventilator_assignments_stay_patient_fkey
    FOREIGN KEY (icu_stay_id, patient_id) REFERENCES hms.icu_stays(id, patient_id);

CREATE INDEX icu_stay_staff_assignments_stay_timeline_idx
  ON hms.icu_stay_staff_assignments (icu_stay_id, starts_at DESC, id);
CREATE UNIQUE INDEX icu_stay_staff_assignments_one_active_role_uq
  ON hms.icu_stay_staff_assignments (icu_stay_id, staff_id, role)
  WHERE ends_at IS NULL;
CREATE INDEX icu_stay_staff_assignments_active_staff_idx
  ON hms.icu_stay_staff_assignments (staff_id, icu_stay_id)
  WHERE ends_at IS NULL;
CREATE INDEX icu_stay_staff_assignments_staff_history_idx
  ON hms.icu_stay_staff_assignments (staff_id, starts_at DESC, id);
CREATE INDEX icu_stay_staff_assignments_assigned_user_idx
  ON hms.icu_stay_staff_assignments (assigned_by_user_id);
CREATE INDEX icu_stay_staff_assignments_assigned_staff_idx
  ON hms.icu_stay_staff_assignments (assigned_by_staff_id);
CREATE INDEX icu_action_requests_actor_history_idx
  ON hms.icu_action_requests (actor_user_id, created_at DESC);
CREATE INDEX icu_stays_created_by_idx
  ON hms.icu_stays (created_by);
CREATE INDEX icu_stays_unit_facility_idx
  ON hms.icu_stays (facility_id, icu_unit_id);
CREATE INDEX icu_units_department_facility_idx
  ON hms.icu_units (facility_id, department_id);
CREATE INDEX icu_assessments_finalized_by_idx
  ON hms.icu_assessments (finalized_by);
CREATE INDEX icu_handovers_acknowledged_by_idx
  ON hms.icu_handovers (acknowledged_by_staff_id);
CREATE INDEX ventilators_asset_facility_idx
  ON hms.ventilators (facility_id, asset_id);
CREATE INDEX icu_bed_assignments_assigned_by_idx
  ON hms.icu_bed_assignments (assigned_by);
CREATE INDEX icu_bed_assignments_released_by_idx
  ON hms.icu_bed_assignments (released_by)
  WHERE released_by IS NOT NULL;
CREATE UNIQUE INDEX icu_bed_assignments_one_open_per_bed_uq
  ON hms.icu_bed_assignments (icu_bed_id)
  WHERE released_at IS NULL;
CREATE UNIQUE INDEX icu_bed_assignments_one_open_per_stay_uq
  ON hms.icu_bed_assignments (icu_stay_id)
  WHERE released_at IS NULL;
CREATE UNIQUE INDEX ventilator_assignments_one_open_per_ventilator_uq
  ON hms.ventilator_assignments (ventilator_id)
  WHERE released_at IS NULL;
CREATE INDEX icu_units_department_facility_nonnull_idx
  ON hms.icu_units (facility_id, department_id) WHERE department_id IS NOT NULL;
CREATE INDEX icu_units_location_facility_idx
  ON hms.icu_units (facility_id, location_id) WHERE location_id IS NOT NULL;
CREATE INDEX icu_beds_physical_bed_idx
  ON hms.icu_beds (bed_id);
CREATE INDEX icu_stays_encounter_idx
  ON hms.icu_stays (encounter_id, patient_id, facility_id);
CREATE INDEX icu_stays_admission_idx
  ON hms.icu_stays (admission_id, patient_id, encounter_id) WHERE admission_id IS NOT NULL;
CREATE INDEX icu_stays_current_bed_idx
  ON hms.icu_stays (icu_bed_id, icu_unit_id) WHERE icu_bed_id IS NOT NULL;
CREATE INDEX icu_bed_assignments_stay_timeline_idx
  ON hms.icu_bed_assignments (icu_stay_id, assigned_at DESC, id);
CREATE INDEX icu_bed_assignments_bed_timeline_idx
  ON hms.icu_bed_assignments (icu_bed_id, assigned_at DESC, id);
CREATE INDEX icu_monitoring_records_stay_patient_idx
  ON hms.icu_monitoring_records (icu_stay_id, patient_id);
CREATE INDEX icu_assessments_stay_patient_idx
  ON hms.icu_assessments (icu_stay_id, patient_id);
CREATE INDEX icu_fluid_records_stay_patient_idx
  ON hms.icu_fluid_records (icu_stay_id, patient_id);
CREATE INDEX icu_rounds_stay_patient_idx
  ON hms.icu_rounds (icu_stay_id, patient_id);
CREATE INDEX icu_clinical_events_stay_patient_idx
  ON hms.icu_clinical_events (icu_stay_id, patient_id);
CREATE INDEX icu_handovers_stay_patient_idx
  ON hms.icu_handovers (icu_stay_id, patient_id);
CREATE INDEX icu_discharge_summaries_stay_patient_idx
  ON hms.icu_discharge_summaries (icu_stay_id, patient_id);
CREATE INDEX ventilator_assignments_stay_patient_idx
  ON hms.ventilator_assignments (icu_stay_id, patient_id);
CREATE INDEX ventilator_assignments_ventilator_timeline_idx
  ON hms.ventilator_assignments (ventilator_id, assigned_at DESC, id);
CREATE INDEX icu_monitoring_records_correction_idx
  ON hms.icu_monitoring_records (supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX icu_assessments_correction_idx
  ON hms.icu_assessments (supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX icu_fluid_records_correction_idx
  ON hms.icu_fluid_records (supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX ventilator_settings_correction_idx
  ON hms.ventilator_settings (supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX ventilator_events_correction_idx
  ON hms.ventilator_events (supersedes_id) WHERE supersedes_id IS NOT NULL;

-- Used by stay, child, and parent guards to preserve actor/staff tenancy.
CREATE FUNCTION hms.icu_assert_staff_scope(
  p_staff_id uuid,
  p_organization_id uuid,
  p_require_active boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_organization_id uuid;
  v_employment_status text;
  v_termination_date date;
BEGIN
  IF p_staff_id IS NULL THEN
    RETURN;
  END IF;
  SELECT organization_id, employment_status, termination_date
    INTO v_organization_id, v_employment_status, v_termination_date
  FROM hms.staff
  WHERE id = p_staff_id
  FOR SHARE;
  IF NOT FOUND OR v_organization_id IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'ICU staff reference is outside the stay organization'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF p_require_active AND (
    v_employment_status IS DISTINCT FROM 'active'
    OR (v_termination_date IS NOT NULL AND v_termination_date <= current_date)
  ) THEN
    RAISE EXCEPTION 'ICU care-team assignee is not active'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE FUNCTION hms.icu_assert_user_staff_scope(
  p_user_id uuid,
  p_organization_id uuid,
  p_require_active boolean DEFAULT true
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_organization_id uuid;
  v_employment_status text;
  v_termination_date date;
BEGIN
  IF p_user_id IS NULL OR p_organization_id IS NULL THEN
    RAISE EXCEPTION 'ICU mutation actor must map to one active same-organization staff record'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT organization_id, employment_status, termination_date
    INTO v_organization_id, v_employment_status, v_termination_date
  FROM hms.staff
  WHERE user_id = p_user_id
  FOR SHARE;
  IF NOT FOUND OR v_organization_id IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'ICU mutation actor must map to one same-organization staff record'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF p_require_active AND (
    v_employment_status IS DISTINCT FROM 'active'
    OR (v_termination_date IS NOT NULL AND v_termination_date <= current_date)
  ) THEN
    RAISE EXCEPTION 'ICU mutation actor must map to an active same-organization staff record'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
END;
$$;

CREATE FUNCTION hms.icu_guard_stay_tenant_and_actors()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_organization_id uuid;
  v_patient_organization_id uuid;
BEGIN
  SELECT organization_id INTO v_organization_id
  FROM hms.facilities WHERE id = NEW.facility_id FOR SHARE;
  SELECT organization_id INTO v_patient_organization_id
  FROM hms.patients WHERE id = NEW.patient_id FOR SHARE;
  IF v_organization_id IS NULL OR v_patient_organization_id IS DISTINCT FROM v_organization_id THEN
    RAISE EXCEPTION 'ICU stay patient and facility organizations must match'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM hms.icu_assert_user_staff_scope(NEW.created_by, v_organization_id);
  END IF;
  PERFORM hms.icu_assert_staff_scope(NEW.attending_staff_id, v_organization_id, false);
  PERFORM hms.icu_assert_staff_scope(NEW.admitting_staff_id, v_organization_id, false);
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_child_staff_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_row jsonb;
  v_stay_id uuid;
  v_assignment_id uuid;
  v_facility_id uuid;
  v_organization_id uuid;
  v_staff_id uuid;
  v_field text;
BEGIN
  v_row := to_jsonb(NEW);
  IF v_row ? 'icu_stay_id' THEN
    v_stay_id := (v_row ->> 'icu_stay_id')::uuid;
  ELSIF v_row ? 'ventilator_assignment_id' THEN
    v_assignment_id := (v_row ->> 'ventilator_assignment_id')::uuid;
    SELECT icu_stay_id INTO v_stay_id
    FROM hms.ventilator_assignments
    WHERE id = v_assignment_id;
  END IF;

  SELECT facility_id INTO v_facility_id
  FROM hms.icu_stays WHERE id = v_stay_id FOR KEY SHARE;
  SELECT organization_id INTO v_organization_id
  FROM hms.facilities WHERE id = v_facility_id FOR SHARE;
  IF v_organization_id IS NULL THEN
    RAISE EXCEPTION 'ICU clinical actor requires a valid stay and facility'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  FOREACH v_field IN ARRAY TG_ARGV LOOP
    v_staff_id := NULLIF(v_row ->> v_field, '')::uuid;
    PERFORM hms.icu_assert_staff_scope(v_staff_id, v_organization_id, false);
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_unit_bed_relationship()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_unit_facility_id uuid;
  v_ward_facility_id uuid;
  v_bed_location_id uuid;
  v_ward_location_id uuid;
BEGIN
  SELECT facility_id INTO v_unit_facility_id
  FROM hms.icu_units WHERE id = NEW.icu_unit_id FOR SHARE;
  IF v_unit_facility_id IS NULL THEN
    RAISE EXCEPTION 'ICU bed requires a valid ICU unit' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.bed_id IS NULL THEN
    RAISE EXCEPTION 'ICU bed overlay must reference an existing physical bed'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT w.facility_id, b.location_id, w.location_id
    INTO v_ward_facility_id, v_bed_location_id, v_ward_location_id
  FROM hms.beds b
  JOIN hms.wards w ON w.id = b.ward_id
  WHERE b.id = NEW.bed_id
  FOR SHARE OF b, w;
  IF NOT FOUND OR v_ward_facility_id IS DISTINCT FROM v_unit_facility_id THEN
    RAISE EXCEPTION 'ICU overlay and physical bed must belong to the same facility'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  -- Lock optional location parents in ascending UUID order before checking
  -- facility values, so concurrent location moves cannot invalidate the test.
  PERFORM l.id
  FROM hms.locations l
  WHERE l.id IN (v_bed_location_id, v_ward_location_id)
  ORDER BY l.id
  FOR SHARE;
  IF v_bed_location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM hms.locations l
    WHERE l.id = v_bed_location_id AND l.facility_id = v_unit_facility_id
  ) THEN
    RAISE EXCEPTION 'ICU physical bed location must belong to the ICU facility'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_ward_location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM hms.locations l
    WHERE l.id = v_ward_location_id AND l.facility_id = v_unit_facility_id
  ) THEN
    RAISE EXCEPTION 'ICU physical-bed ward location must belong to the ICU facility'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.icu_stays s
    WHERE s.icu_bed_id = NEW.id AND s.icu_unit_id IS DISTINCT FROM NEW.icu_unit_id
  ) OR EXISTS (
    SELECT 1 FROM hms.icu_bed_assignments ba
    JOIN hms.icu_stays s ON s.id = ba.icu_stay_id
    WHERE ba.icu_bed_id = NEW.id AND s.facility_id IS DISTINCT FROM v_unit_facility_id
  ) OR EXISTS (
    SELECT 1 FROM hms.ventilators v
    WHERE v.current_icu_bed_id = NEW.id AND v.facility_id IS DISTINCT FROM v_unit_facility_id
  ) THEN
    RAISE EXCEPTION 'ICU bed unit/facility cannot be changed while referenced by ICU history'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF TG_OP = 'UPDATE'
     AND (NEW.icu_unit_id IS DISTINCT FROM OLD.icu_unit_id OR NEW.bed_id IS DISTINCT FROM OLD.bed_id)
     AND (
       EXISTS (SELECT 1 FROM hms.icu_bed_assignments ba WHERE ba.icu_bed_id = OLD.id)
       OR EXISTS (SELECT 1 FROM hms.icu_stays s WHERE s.icu_bed_id = OLD.id)
       OR EXISTS (SELECT 1 FROM hms.ventilators v WHERE v.current_icu_bed_id = OLD.id)
     ) THEN
    RAISE EXCEPTION 'An ICU bed overlay linked to clinical history cannot be reclassified; retire it and create a new overlay'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_bed_assignment_relationship()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_stay_facility_id uuid;
  v_bed_facility_id uuid;
BEGIN
  SELECT facility_id INTO v_stay_facility_id
  FROM hms.icu_stays WHERE id = NEW.icu_stay_id FOR KEY SHARE;
  SELECT u.facility_id INTO v_bed_facility_id
  FROM hms.icu_beds ib
  JOIN hms.icu_units u ON u.id = ib.icu_unit_id
  WHERE ib.id = NEW.icu_bed_id
  FOR SHARE OF ib, u;
  IF v_stay_facility_id IS NULL OR v_stay_facility_id IS DISTINCT FROM v_bed_facility_id THEN
    RAISE EXCEPTION 'ICU bed assignment stay and bed must belong to the same facility'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- icu_bed_assignments stores app_users IDs (unlike ventilator_assignments,
-- which stores staff IDs). Resolve and lock the authenticated user's mapping.
CREATE FUNCTION hms.icu_guard_bed_assignment_user_actors()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_organization_id uuid;
BEGIN
  SELECT f.organization_id INTO v_organization_id
  FROM hms.icu_stays s
  JOIN hms.facilities f ON f.id = s.facility_id
  WHERE s.id = NEW.icu_stay_id
  FOR SHARE OF s, f;
  IF v_organization_id IS NULL THEN
    RAISE EXCEPTION 'ICU bed assignment requires a stay with a valid facility organization'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  PERFORM hms.icu_assert_user_staff_scope(
    NEW.assigned_by,
    v_organization_id,
    TG_OP = 'INSERT'
  );
  IF NEW.released_by IS NOT NULL THEN
    PERFORM hms.icu_assert_user_staff_scope(NEW.released_by, v_organization_id, true);
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_ventilator_relationship()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_stay_facility_id uuid;
  v_ventilator_facility_id uuid;
BEGIN
  SELECT facility_id INTO v_stay_facility_id
  FROM hms.icu_stays WHERE id = NEW.icu_stay_id FOR KEY SHARE;
  SELECT facility_id INTO v_ventilator_facility_id
  FROM hms.ventilators WHERE id = NEW.ventilator_id FOR SHARE;
  IF v_stay_facility_id IS NULL OR v_stay_facility_id IS DISTINCT FROM v_ventilator_facility_id THEN
    RAISE EXCEPTION 'Ventilator assignment stay and device must belong to the same facility'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_ventilator_current_bed()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_bed_facility_id uuid;
BEGIN
  IF NEW.current_icu_bed_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM hms.ventilator_assignments va
      JOIN hms.icu_stays s ON s.id = va.icu_stay_id
      WHERE va.ventilator_id = NEW.id AND s.facility_id IS DISTINCT FROM NEW.facility_id
    ) THEN
      RAISE EXCEPTION 'Ventilator facility cannot change across existing ICU assignments'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT u.facility_id INTO v_bed_facility_id
  FROM hms.icu_beds ib
  JOIN hms.icu_units u ON u.id = ib.icu_unit_id
  WHERE ib.id = NEW.current_icu_bed_id
  FOR SHARE OF ib, u;
  IF v_bed_facility_id IS NULL OR v_bed_facility_id IS DISTINCT FROM NEW.facility_id THEN
    RAISE EXCEPTION 'Ventilator and current ICU bed must belong to the same facility'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.ventilator_assignments va
    JOIN hms.icu_stays s ON s.id = va.icu_stay_id
    WHERE va.ventilator_id = NEW.id AND s.facility_id IS DISTINCT FROM NEW.facility_id
  ) THEN
    RAISE EXCEPTION 'Ventilator facility cannot change across existing ICU assignments'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_assert_ventilator_projection()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_ventilator_id uuid;
  v_stay_id uuid;
  v_current_bed_id uuid;
  v_active_assignment_count bigint;
  v_stay_bed_id uuid;
  v_assignment record;
BEGIN
  IF TG_TABLE_NAME = 'ventilators' THEN
    v_ventilator_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSIF TG_TABLE_NAME = 'icu_stays' THEN
    v_stay_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
    IF TG_OP = 'DELETE' THEN
      RETURN NULL;
    END IF;
    FOR v_assignment IN
      SELECT va.ventilator_id, v.current_icu_bed_id
      FROM hms.ventilator_assignments va
      JOIN hms.ventilators v ON v.id = va.ventilator_id
      WHERE va.icu_stay_id = v_stay_id AND va.released_at IS NULL
    LOOP
      IF NEW.status IN ('transferred','discharged','deceased','cancelled') THEN
        RAISE EXCEPTION 'A terminal ICU stay cannot retain an open ventilator assignment'
          USING ERRCODE = 'check_violation';
      END IF;
      IF v_assignment.current_icu_bed_id IS DISTINCT FROM NEW.icu_bed_id THEN
        RAISE EXCEPTION 'Ventilator current-bed projection must match its assigned stay'
          USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
    RETURN NULL;
  ELSE
    v_ventilator_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.ventilator_id ELSE NEW.ventilator_id END;
  END IF;
  SELECT current_icu_bed_id INTO v_current_bed_id
  FROM hms.ventilators WHERE id = v_ventilator_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT count(*), (array_agg(s.icu_bed_id))[1]
    INTO v_active_assignment_count, v_stay_bed_id
  FROM hms.ventilator_assignments va
  JOIN hms.icu_stays s ON s.id = va.icu_stay_id
  WHERE va.ventilator_id = v_ventilator_id AND va.released_at IS NULL;
  IF v_active_assignment_count > 1 THEN
    RAISE EXCEPTION 'A ventilator may have only one open ICU assignment'
      USING ERRCODE = 'unique_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.ventilator_assignments va
    JOIN hms.icu_stays s ON s.id = va.icu_stay_id
    WHERE va.ventilator_id = v_ventilator_id
      AND va.released_at IS NULL
      AND s.status IN ('transferred','discharged','deceased','cancelled')
  ) THEN
    RAISE EXCEPTION 'A terminal ICU stay cannot retain an open ventilator assignment'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_active_assignment_count = 1 AND v_current_bed_id IS DISTINCT FROM v_stay_bed_id THEN
    RAISE EXCEPTION 'Ventilator current-bed projection must match its assigned stay'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

-- Deferred so a same-stay move can close the source and establish the target
-- assignment/projection atomically within one transaction.
CREATE FUNCTION hms.icu_assert_bed_projection()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_stay_id uuid;
  v_stay_bed_id uuid;
  v_stay_unit_id uuid;
  v_open_bed_id uuid;
  v_open_unit_id uuid;
  v_open_count bigint;
  v_stay_status text;
BEGIN
  IF TG_TABLE_NAME = 'icu_stays' THEN
    v_stay_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    v_stay_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.icu_stay_id ELSE NEW.icu_stay_id END;
  END IF;

  SELECT icu_bed_id, icu_unit_id, status
    INTO v_stay_bed_id, v_stay_unit_id, v_stay_status
  FROM hms.icu_stays WHERE id = v_stay_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO v_open_count
  FROM hms.icu_bed_assignments ba
  WHERE ba.icu_stay_id = v_stay_id AND ba.released_at IS NULL;
  SELECT ba.icu_bed_id INTO v_open_bed_id
  FROM hms.icu_bed_assignments ba
  WHERE ba.icu_stay_id = v_stay_id AND ba.released_at IS NULL
  LIMIT 1;
  IF v_open_count > 1 OR v_stay_bed_id IS DISTINCT FROM v_open_bed_id THEN
    RAISE EXCEPTION 'ICU stay current-bed projection must match its single open assignment'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_stay_status IN ('transferred','discharged','deceased','cancelled') AND v_open_count <> 0 THEN
    RAISE EXCEPTION 'A terminal ICU stay cannot retain an open bed assignment'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_open_bed_id IS NOT NULL THEN
    SELECT icu_unit_id INTO v_open_unit_id
    FROM hms.icu_beds WHERE id = v_open_bed_id;
    IF v_open_unit_id IS DISTINCT FROM v_stay_unit_id THEN
      RAISE EXCEPTION 'ICU stay current unit must match its open bed assignment'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION hms.icu_guard_stay_lifecycle_and_version()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_allowed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('planned','awaiting_admission') THEN
      RAISE EXCEPTION 'New ICU stays must begin planned or awaiting_admission'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.version <> 1 THEN
      RAISE EXCEPTION 'New ICU stay version must begin at 1' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.created_by IS NULL THEN
      RAISE EXCEPTION 'New ICU stays require a server-derived creating user'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('transferred','discharged','deceased','cancelled') THEN
    RAISE EXCEPTION 'Terminal ICU stays are immutable; create a correction record or a new readmission stay'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.facility_id IS DISTINCT FROM OLD.facility_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
     OR NEW.encounter_id IS DISTINCT FROM OLD.encounter_id
     OR NEW.admission_id IS DISTINCT FROM OLD.admission_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'ICU stay patient, encounter, admission, and facility identity is immutable; create a new stay for a transfer or readmission'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_allowed :=
      (OLD.status = 'planned' AND NEW.status IN ('awaiting_admission','cancelled')) OR
      (OLD.status = 'awaiting_admission' AND NEW.status IN ('admitted','cancelled')) OR
      (OLD.status = 'admitted' AND NEW.status IN ('active','cancelled')) OR
      (OLD.status = 'active' AND NEW.status IN ('discharge_pending','transferred','deceased')) OR
      (OLD.status = 'discharge_pending' AND NEW.status IN ('active','transferred','discharged','deceased'));
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'Invalid ICU stay lifecycle transition: % -> %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF OLD.version = 2147483647 THEN
    RAISE EXCEPTION 'ICU stay version exhausted' USING ERRCODE = 'numeric_value_out_of_range';
  END IF;
  IF NEW.version = OLD.version THEN
    NEW.version := OLD.version + 1;
  ELSIF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'ICU stay version must advance by exactly one'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_assessment_finalization()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_parent_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.assessment_status = 'finalized' THEN
      RAISE EXCEPTION 'Finalized ICU assessments are immutable; append a correction'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.assessment_status = 'finalized' THEN
    RAISE EXCEPTION 'Finalized ICU assessments are immutable; append a correction'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.supersedes_id IS NOT NULL THEN
    SELECT assessment_status INTO v_parent_status
    FROM hms.icu_assessments
    WHERE id = NEW.supersedes_id AND icu_stay_id = NEW.icu_stay_id
    FOR KEY SHARE;
    IF v_parent_status IS DISTINCT FROM 'finalized' THEN
      RAISE EXCEPTION 'An ICU assessment correction must reference a finalized assessment in the same stay'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.assessment_status = 'finalized'
     AND (NEW.finalized_at IS NULL OR NEW.finalized_by IS NULL) THEN
    RAISE EXCEPTION 'Finalized ICU assessments require finalization actor and timestamp'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_reject_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ICU clinical history is append-only; add a linked correction instead'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION hms.icu_guard_handover_acknowledgement()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.acknowledged_at IS NOT NULL OR NEW.acknowledged_by_staff_id IS NOT NULL THEN
      RAISE EXCEPTION 'ICU handovers must be acknowledged in a separate authenticated action'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ICU handover history cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.acknowledged_at IS NOT NULL
     OR NEW.acknowledged_at IS NULL
     OR NEW.acknowledged_by_staff_id IS NULL
     OR (to_jsonb(NEW) - ARRAY['acknowledged_at','acknowledged_by_staff_id'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['acknowledged_at','acknowledged_by_staff_id']) THEN
    RAISE EXCEPTION 'An ICU handover may only be acknowledged once without editing its content'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_bed_assignment_history()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ICU bed assignment history cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.released_at IS NOT NULL
     OR NEW.released_at IS NULL
     OR NEW.released_by IS NULL
     OR (to_jsonb(NEW) - ARRAY['released_at','released_by','notes'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['released_at','released_by','notes']) THEN
    RAISE EXCEPTION 'An ICU bed assignment may only be closed once; create a new assignment for placement changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_ventilator_assignment_history()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Ventilator assignment history cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.released_at IS NOT NULL
     OR NEW.released_at IS NULL
     OR NEW.released_by IS NULL
     OR (to_jsonb(NEW) - ARRAY['released_at','released_by','notes'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['released_at','released_by','notes']) THEN
    RAISE EXCEPTION 'A ventilator assignment may only be closed once; create a new assignment for device changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_staff_assignment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_facility_id uuid;
  v_organization_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ICU stay staff history cannot be deleted; close the assignment interval'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT facility_id INTO v_facility_id
  FROM hms.icu_stays WHERE id = NEW.icu_stay_id FOR KEY SHARE;
  SELECT organization_id INTO v_organization_id
  FROM hms.facilities WHERE id = v_facility_id FOR SHARE;
  PERFORM hms.icu_assert_staff_scope(NEW.staff_id, v_organization_id, NEW.ends_at IS NULL);
  PERFORM hms.icu_assert_staff_scope(NEW.assigned_by_staff_id, v_organization_id, false);
  IF NOT EXISTS (
    SELECT 1 FROM hms.staff st
    WHERE st.id = NEW.assigned_by_staff_id
      AND st.user_id = NEW.assigned_by_user_id
  ) THEN
    RAISE EXCEPTION 'ICU assignment actor user and staff identity must match'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    OLD.ends_at IS NOT NULL OR NEW.ends_at IS NULL
    OR (to_jsonb(NEW) - 'ends_at') IS DISTINCT FROM (to_jsonb(OLD) - 'ends_at')
  ) THEN
    RAISE EXCEPTION 'An ICU staff assignment may only be closed once'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_staff_references()
RETURNS TABLE (staff_id uuid, facility_id uuid)
LANGUAGE sql
STABLE
AS $$
  SELECT s.attending_staff_id, s.facility_id FROM hms.icu_stays s WHERE s.attending_staff_id IS NOT NULL
  UNION ALL SELECT s.admitting_staff_id, s.facility_id FROM hms.icu_stays s WHERE s.admitting_staff_id IS NOT NULL
  UNION ALL SELECT a.assessed_by, s.facility_id FROM hms.icu_assessments a JOIN hms.icu_stays s ON s.id=a.icu_stay_id WHERE a.assessed_by IS NOT NULL
  UNION ALL SELECT a.finalized_by, s.facility_id FROM hms.icu_assessments a JOIN hms.icu_stays s ON s.id=a.icu_stay_id WHERE a.finalized_by IS NOT NULL
  UNION ALL SELECT m.recorded_by, s.facility_id FROM hms.icu_monitoring_records m JOIN hms.icu_stays s ON s.id=m.icu_stay_id WHERE m.recorded_by IS NOT NULL
  UNION ALL SELECT f.recorded_by, s.facility_id FROM hms.icu_fluid_records f JOIN hms.icu_stays s ON s.id=f.icu_stay_id WHERE f.recorded_by IS NOT NULL
  UNION ALL SELECT r.lead_staff_id, s.facility_id FROM hms.icu_rounds r JOIN hms.icu_stays s ON s.id=r.icu_stay_id WHERE r.lead_staff_id IS NOT NULL
  UNION ALL SELECT e.staff_id, s.facility_id FROM hms.icu_clinical_events e JOIN hms.icu_stays s ON s.id=e.icu_stay_id WHERE e.staff_id IS NOT NULL
  UNION ALL SELECT h.from_staff_id, s.facility_id FROM hms.icu_handovers h JOIN hms.icu_stays s ON s.id=h.icu_stay_id WHERE h.from_staff_id IS NOT NULL
  UNION ALL SELECT h.to_staff_id, s.facility_id FROM hms.icu_handovers h JOIN hms.icu_stays s ON s.id=h.icu_stay_id WHERE h.to_staff_id IS NOT NULL
  UNION ALL SELECT h.acknowledged_by_staff_id, s.facility_id FROM hms.icu_handovers h JOIN hms.icu_stays s ON s.id=h.icu_stay_id WHERE h.acknowledged_by_staff_id IS NOT NULL
  UNION ALL SELECT d.prepared_by, s.facility_id FROM hms.icu_discharge_summaries d JOIN hms.icu_stays s ON s.id=d.icu_stay_id WHERE d.prepared_by IS NOT NULL
  UNION ALL SELECT a.staff_id, s.facility_id FROM hms.icu_stay_staff_assignments a JOIN hms.icu_stays s ON s.id=a.icu_stay_id WHERE a.staff_id IS NOT NULL
  UNION ALL SELECT a.assigned_by_staff_id, s.facility_id FROM hms.icu_stay_staff_assignments a JOIN hms.icu_stays s ON s.id=a.icu_stay_id WHERE a.assigned_by_staff_id IS NOT NULL
  UNION ALL SELECT va.assigned_by, s.facility_id FROM hms.ventilator_assignments va JOIN hms.icu_stays s ON s.id=va.icu_stay_id WHERE va.assigned_by IS NOT NULL
  UNION ALL SELECT va.released_by, s.facility_id FROM hms.ventilator_assignments va JOIN hms.icu_stays s ON s.id=va.icu_stay_id WHERE va.released_by IS NOT NULL
  UNION ALL SELECT vs.recorded_by, s.facility_id FROM hms.ventilator_settings vs JOIN hms.ventilator_assignments va ON va.id=vs.ventilator_assignment_id JOIN hms.icu_stays s ON s.id=va.icu_stay_id WHERE vs.recorded_by IS NOT NULL
  UNION ALL SELECT ve.staff_id, s.facility_id FROM hms.ventilator_events ve JOIN hms.ventilator_assignments va ON va.id=ve.ventilator_assignment_id JOIN hms.icu_stays s ON s.id=va.icu_stay_id WHERE ve.staff_id IS NOT NULL
$$;

CREATE FUNCTION hms.icu_guard_shared_parent_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'facilities' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    IF EXISTS (
      SELECT 1 FROM hms.icu_stays s JOIN hms.patients p ON p.id=s.patient_id
      WHERE s.facility_id=OLD.id AND p.organization_id IS DISTINCT FROM NEW.organization_id
    ) OR EXISTS (
      SELECT 1 FROM hms.icu_staff_references() r JOIN hms.staff st ON st.id=r.staff_id
      WHERE r.facility_id=OLD.id AND st.organization_id IS DISTINCT FROM NEW.organization_id
    ) OR EXISTS (
      SELECT 1 FROM hms.icu_stays s
      JOIN hms.staff st ON st.user_id=s.created_by
      WHERE s.facility_id=OLD.id AND st.organization_id IS DISTINCT FROM NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'Facility organization cannot change while ICU relationships would cross organizations'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'patients' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    IF EXISTS (
      SELECT 1 FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
      WHERE s.patient_id=OLD.id AND f.organization_id IS DISTINCT FROM NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'Patient organization cannot change while linked to an incompatible ICU stay'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'staff' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id AND EXISTS (
      SELECT 1 FROM hms.icu_stay_staff_assignments a
      WHERE a.assigned_by_staff_id = OLD.id
        AND a.assigned_by_user_id IS DISTINCT FROM NEW.user_id
    ) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND (
      EXISTS (SELECT 1 FROM hms.icu_stays s WHERE s.created_by=OLD.user_id)
      OR EXISTS (SELECT 1 FROM hms.icu_action_requests ar WHERE ar.actor_user_id=OLD.user_id)
      OR EXISTS (
        SELECT 1 FROM hms.icu_bed_assignments ba
        WHERE ba.assigned_by = OLD.user_id OR ba.released_by = OLD.user_id
      )
    )) THEN
      RAISE EXCEPTION 'Staff user mapping cannot change while it identifies an ICU assignment actor'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id AND EXISTS (
      SELECT 1 FROM hms.icu_staff_references() r JOIN hms.facilities f ON f.id=r.facility_id
      WHERE r.staff_id=OLD.id AND f.organization_id IS DISTINCT FROM NEW.organization_id
    ) OR (NEW.organization_id IS DISTINCT FROM OLD.organization_id AND (
      EXISTS (
        SELECT 1 FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
        WHERE s.created_by=OLD.user_id AND f.organization_id IS DISTINCT FROM NEW.organization_id
      ) OR EXISTS (
        SELECT 1 FROM hms.icu_action_requests ar
        WHERE ar.actor_user_id=OLD.user_id AND ar.organization_id IS DISTINCT FROM NEW.organization_id
      ) OR EXISTS (
        SELECT 1
        FROM hms.icu_bed_assignments ba
        JOIN hms.icu_stays s ON s.id = ba.icu_stay_id
        JOIN hms.facilities f ON f.id = s.facility_id
        WHERE (ba.assigned_by = OLD.user_id OR ba.released_by = OLD.user_id)
          AND f.organization_id IS DISTINCT FROM NEW.organization_id
      )
    )) THEN
      RAISE EXCEPTION 'Staff organization cannot change while referenced by ICU history in another organization'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF (NEW.employment_status IS DISTINCT FROM OLD.employment_status
        OR NEW.termination_date IS DISTINCT FROM OLD.termination_date)
       AND (NEW.employment_status IS DISTINCT FROM 'active'
        OR (NEW.termination_date IS NOT NULL AND NEW.termination_date <= current_date))
       AND EXISTS (
         SELECT 1 FROM hms.icu_stay_staff_assignments a
         WHERE a.staff_id=OLD.id AND a.ends_at IS NULL
       ) THEN
      RAISE EXCEPTION 'Staff cannot be made inactive while an ICU care-team assignment remains open'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'icu_units' AND NEW.facility_id IS DISTINCT FROM OLD.facility_id THEN
    IF EXISTS (
      SELECT 1 FROM hms.icu_beds ib
      JOIN hms.beds b ON b.id=ib.bed_id
      JOIN hms.wards w ON w.id=b.ward_id
      WHERE ib.icu_unit_id=OLD.id AND w.facility_id IS DISTINCT FROM NEW.facility_id
    ) OR EXISTS (
      SELECT 1 FROM hms.icu_beds ib
      JOIN hms.beds b ON b.id=ib.bed_id
      JOIN hms.locations l ON l.id=b.location_id
      WHERE ib.icu_unit_id=OLD.id AND b.location_id IS NOT NULL
        AND l.facility_id IS DISTINCT FROM NEW.facility_id
    ) THEN
      RAISE EXCEPTION 'ICU unit facility cannot change while its physical-bed overlays are in another facility'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'wards' AND (
    NEW.facility_id IS DISTINCT FROM OLD.facility_id
    OR NEW.location_id IS DISTINCT FROM OLD.location_id
  ) THEN
    IF NEW.facility_id IS DISTINCT FROM OLD.facility_id AND EXISTS (
      SELECT 1 FROM hms.beds b JOIN hms.icu_beds ib ON ib.bed_id=b.id
      JOIN hms.icu_units u ON u.id=ib.icu_unit_id
      WHERE b.ward_id=OLD.id AND u.facility_id IS DISTINCT FROM NEW.facility_id
    ) THEN
      RAISE EXCEPTION 'Ward facility cannot change while an ICU overlay references a bed in the ward'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.location_id IS DISTINCT FROM OLD.location_id AND NEW.location_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM hms.beds b JOIN hms.icu_beds ib ON ib.bed_id=b.id
      JOIN hms.icu_units u ON u.id=ib.icu_unit_id
      JOIN hms.locations l ON l.id=NEW.location_id
      WHERE b.ward_id=OLD.id AND u.facility_id IS DISTINCT FROM l.facility_id
    ) THEN
      RAISE EXCEPTION 'Ward location cannot change across an ICU overlay facility boundary'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'locations' AND NEW.facility_id IS DISTINCT FROM OLD.facility_id THEN
    IF EXISTS (
      SELECT 1 FROM hms.icu_units u WHERE u.location_id=OLD.id AND u.facility_id IS DISTINCT FROM NEW.facility_id
    ) OR EXISTS (
      SELECT 1 FROM hms.beds b JOIN hms.icu_beds ib ON ib.bed_id=b.id
      JOIN hms.icu_units u ON u.id=ib.icu_unit_id
      WHERE b.location_id=OLD.id AND u.facility_id IS DISTINCT FROM NEW.facility_id
    ) THEN
      RAISE EXCEPTION 'Location facility cannot change while referenced by an ICU unit or physical ICU bed'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'beds' AND (
    NEW.ward_id IS DISTINCT FROM OLD.ward_id OR NEW.location_id IS DISTINCT FROM OLD.location_id
  ) THEN
    IF EXISTS (
      SELECT 1 FROM hms.icu_beds ib JOIN hms.icu_units u ON u.id=ib.icu_unit_id
      JOIN hms.wards w ON w.id=NEW.ward_id
      WHERE ib.bed_id=OLD.id AND u.facility_id IS DISTINCT FROM w.facility_id
    ) OR EXISTS (
      SELECT 1 FROM hms.icu_beds ib JOIN hms.icu_units u ON u.id=ib.icu_unit_id
      JOIN hms.locations l ON l.id=NEW.location_id
      WHERE ib.bed_id=OLD.id AND NEW.location_id IS NOT NULL
        AND u.facility_id IS DISTINCT FROM l.facility_id
    ) THEN
      RAISE EXCEPTION 'Physical bed location cannot change across an ICU overlay facility boundary'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER icu_stays_tenant_actor_guard
BEFORE INSERT OR UPDATE OF facility_id, patient_id, created_by, attending_staff_id, admitting_staff_id
ON hms.icu_stays
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_stay_tenant_and_actors();
CREATE TRIGGER icu_stays_lifecycle_version_guard
BEFORE INSERT OR UPDATE ON hms.icu_stays
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_stay_lifecycle_and_version();
CREATE CONSTRAINT TRIGGER icu_stays_bed_projection_guard
AFTER INSERT OR UPDATE OR DELETE ON hms.icu_stays
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hms.icu_assert_bed_projection();
CREATE CONSTRAINT TRIGGER icu_bed_assignments_projection_guard
AFTER INSERT OR UPDATE OR DELETE ON hms.icu_bed_assignments
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hms.icu_assert_bed_projection();
CREATE CONSTRAINT TRIGGER ventilators_assignment_projection_guard
AFTER INSERT OR UPDATE OR DELETE ON hms.ventilators
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hms.icu_assert_ventilator_projection();
CREATE CONSTRAINT TRIGGER icu_stays_ventilator_projection_guard
AFTER INSERT OR UPDATE OR DELETE ON hms.icu_stays
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hms.icu_assert_ventilator_projection();
CREATE CONSTRAINT TRIGGER ventilator_assignments_projection_guard
AFTER INSERT OR UPDATE OR DELETE ON hms.ventilator_assignments
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hms.icu_assert_ventilator_projection();
CREATE TRIGGER icu_beds_physical_facility_guard
BEFORE INSERT OR UPDATE OF icu_unit_id, bed_id ON hms.icu_beds
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_unit_bed_relationship();
CREATE TRIGGER icu_bed_assignments_relationship_guard
BEFORE INSERT OR UPDATE ON hms.icu_bed_assignments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_bed_assignment_relationship();
CREATE TRIGGER icu_bed_assignments_user_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_bed_assignments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_bed_assignment_user_actors();
CREATE TRIGGER ventilator_assignments_relationship_guard
BEFORE INSERT OR UPDATE ON hms.ventilator_assignments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_ventilator_relationship();
CREATE TRIGGER ventilators_current_bed_guard
BEFORE INSERT OR UPDATE OF facility_id, current_icu_bed_id ON hms.ventilators
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_ventilator_current_bed();

CREATE TRIGGER icu_assessments_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_assessments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('assessed_by','finalized_by');
CREATE TRIGGER icu_monitoring_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_monitoring_records
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('recorded_by');
CREATE TRIGGER icu_fluids_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_fluid_records
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('recorded_by');
CREATE TRIGGER icu_rounds_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_rounds
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('lead_staff_id');
CREATE TRIGGER icu_events_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_clinical_events
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('staff_id');
CREATE TRIGGER icu_handovers_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_handovers
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('from_staff_id','to_staff_id','acknowledged_by_staff_id');
CREATE TRIGGER icu_discharge_summaries_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.icu_discharge_summaries
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('prepared_by');
CREATE TRIGGER ventilator_assignments_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.ventilator_assignments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('assigned_by','released_by');
CREATE TRIGGER ventilator_settings_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.ventilator_settings
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('recorded_by');
CREATE TRIGGER ventilator_events_actor_scope_guard
BEFORE INSERT OR UPDATE ON hms.ventilator_events
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_child_staff_scope('staff_id');
CREATE TRIGGER icu_stay_staff_assignments_scope_guard
BEFORE INSERT OR UPDATE OR DELETE ON hms.icu_stay_staff_assignments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_staff_assignment();

CREATE TRIGGER icu_assessments_finalization_guard
BEFORE INSERT OR UPDATE OR DELETE ON hms.icu_assessments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_assessment_finalization();
CREATE TRIGGER icu_monitoring_append_only_guard
BEFORE UPDATE OR DELETE ON hms.icu_monitoring_records
FOR EACH ROW EXECUTE FUNCTION hms.icu_reject_history_mutation();
CREATE TRIGGER icu_fluids_append_only_guard
BEFORE UPDATE OR DELETE ON hms.icu_fluid_records
FOR EACH ROW EXECUTE FUNCTION hms.icu_reject_history_mutation();
CREATE TRIGGER icu_rounds_append_only_guard
BEFORE UPDATE OR DELETE ON hms.icu_rounds
FOR EACH ROW EXECUTE FUNCTION hms.icu_reject_history_mutation();
CREATE TRIGGER icu_clinical_events_append_only_guard
BEFORE UPDATE OR DELETE ON hms.icu_clinical_events
FOR EACH ROW EXECUTE FUNCTION hms.icu_reject_history_mutation();
CREATE TRIGGER icu_discharge_summaries_append_only_guard
BEFORE UPDATE OR DELETE ON hms.icu_discharge_summaries
FOR EACH ROW EXECUTE FUNCTION hms.icu_reject_history_mutation();
CREATE TRIGGER ventilator_settings_append_only_guard
BEFORE UPDATE OR DELETE ON hms.ventilator_settings
FOR EACH ROW EXECUTE FUNCTION hms.icu_reject_history_mutation();
CREATE TRIGGER ventilator_events_append_only_guard
BEFORE UPDATE OR DELETE ON hms.ventilator_events
FOR EACH ROW EXECUTE FUNCTION hms.icu_reject_history_mutation();
CREATE TRIGGER icu_handovers_acknowledgement_guard
BEFORE INSERT OR UPDATE OR DELETE ON hms.icu_handovers
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_handover_acknowledgement();
CREATE TRIGGER icu_bed_assignment_history_guard
BEFORE UPDATE OR DELETE ON hms.icu_bed_assignments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_bed_assignment_history();
CREATE TRIGGER ventilator_assignment_history_guard
BEFORE UPDATE OR DELETE ON hms.ventilator_assignments
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_ventilator_assignment_history();
CREATE TRIGGER facilities_icu_parent_guard
BEFORE UPDATE OF organization_id ON hms.facilities
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_shared_parent_change();
CREATE TRIGGER patients_icu_parent_guard
BEFORE UPDATE OF organization_id ON hms.patients
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_shared_parent_change();
CREATE TRIGGER staff_icu_parent_guard
BEFORE UPDATE OF organization_id, employment_status, termination_date, user_id ON hms.staff
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_shared_parent_change();
CREATE TRIGGER icu_units_icu_parent_guard
BEFORE UPDATE OF facility_id ON hms.icu_units
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_shared_parent_change();
CREATE TRIGGER wards_icu_parent_guard
BEFORE UPDATE OF facility_id, location_id ON hms.wards
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_shared_parent_change();
CREATE TRIGGER locations_icu_parent_guard
BEFORE UPDATE OF facility_id ON hms.locations
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_shared_parent_change();
CREATE TRIGGER beds_icu_parent_guard
BEFORE UPDATE OF ward_id, location_id ON hms.beds
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_shared_parent_change();

CREATE FUNCTION hms.icu_guard_action_request_completion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM hms.icu_action_requests WHERE id = NEW.id;
  IF v_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'ICU idempotency outcome must be completed in the clinical transaction'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION hms.icu_guard_action_request_actor_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM hms.icu_assert_user_staff_scope(NEW.actor_user_id, NEW.organization_id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION hms.icu_guard_action_request_history()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ICU idempotency outcomes cannot be deleted'
      USING ERRCODE = 'check_violation';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ICU idempotency requests must begin pending and complete in the same transaction'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'pending'
     OR NEW.status <> 'completed'
     OR NEW.completed_at IS NULL
     OR (to_jsonb(NEW) - ARRAY['status','completed_at','outcome','resource_type','resource_id'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','completed_at','outcome','resource_type','resource_id']) THEN
    RAISE EXCEPTION 'A completed ICU idempotency outcome is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER icu_action_requests_history_guard
BEFORE INSERT OR UPDATE OR DELETE ON hms.icu_action_requests
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_action_request_history();
CREATE TRIGGER icu_action_requests_actor_scope_guard
BEFORE INSERT ON hms.icu_action_requests
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_action_request_actor_scope();
CREATE CONSTRAINT TRIGGER icu_action_requests_completed_before_commit
AFTER INSERT OR UPDATE ON hms.icu_action_requests
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hms.icu_guard_action_request_completion();

COMMENT ON FUNCTION hms.icu_guard_stay_lifecycle_and_version() IS
  'Enforces the approved ICU lifecycle and monotonic stay version; callers still use expected-version compare-and-swap.';
COMMENT ON FUNCTION hms.icu_assert_bed_projection() IS
  'Keeps the stay bed/unit projection synchronized with the authoritative single open ICU bed assignment at transaction commit.';
COMMENT ON FUNCTION hms.icu_guard_shared_parent_change() IS
  'Rejects shared patient/facility/staff/physical-bed moves that would invalidate persisted ICU relationships.';

COMMIT;
