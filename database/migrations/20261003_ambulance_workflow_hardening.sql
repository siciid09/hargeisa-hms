BEGIN;

-- Add concurrency state and a shared-transfer reference to the existing
-- Ambulance records. The existing workflow tables remain authoritative.
ALTER TABLE hms.ambulances
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE hms.ambulance_requests
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS patient_transfer_id uuid;

ALTER TABLE hms.ambulance_dispatches
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE hms.ambulance_transports
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE hms.ambulance_handovers
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE hms.ambulance_crew_assignments
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulances'::regclass AND conname='ambulances_version_positive_check') THEN
    ALTER TABLE hms.ambulances ADD CONSTRAINT ambulances_version_positive_check CHECK (version > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulance_requests'::regclass AND conname='ambulance_requests_version_positive_check') THEN
    ALTER TABLE hms.ambulance_requests ADD CONSTRAINT ambulance_requests_version_positive_check CHECK (version > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulance_dispatches'::regclass AND conname='ambulance_dispatches_version_positive_check') THEN
    ALTER TABLE hms.ambulance_dispatches ADD CONSTRAINT ambulance_dispatches_version_positive_check CHECK (version > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulance_transports'::regclass AND conname='ambulance_transports_version_positive_check') THEN
    ALTER TABLE hms.ambulance_transports ADD CONSTRAINT ambulance_transports_version_positive_check CHECK (version > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulance_handovers'::regclass AND conname='ambulance_handovers_version_positive_check') THEN
    ALTER TABLE hms.ambulance_handovers ADD CONSTRAINT ambulance_handovers_version_positive_check CHECK (version > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulance_crew_assignments'::regclass AND conname='ambulance_crew_assignments_version_positive_check') THEN
    ALTER TABLE hms.ambulance_crew_assignments ADD CONSTRAINT ambulance_crew_assignments_version_positive_check CHECK (version > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulances'::regclass AND conname='ambulances_status_v1_check') THEN
    ALTER TABLE hms.ambulances
      ADD CONSTRAINT ambulances_status_v1_check
      CHECK (status IN ('available','dispatched','maintenance','out_of_service')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.ambulance_requests'::regclass AND conname='ambulance_requests_patient_transfer_id_fkey') THEN
    ALTER TABLE hms.ambulance_requests
      ADD CONSTRAINT ambulance_requests_patient_transfer_id_fkey
      FOREIGN KEY (patient_transfer_id) REFERENCES hms.patient_transfers(id) ON DELETE RESTRICT NOT VALID;
  END IF;
END;
$$;

ALTER TABLE hms.ambulances VALIDATE CONSTRAINT ambulances_version_positive_check;
ALTER TABLE hms.ambulance_requests VALIDATE CONSTRAINT ambulance_requests_version_positive_check;
ALTER TABLE hms.ambulance_dispatches VALIDATE CONSTRAINT ambulance_dispatches_version_positive_check;
ALTER TABLE hms.ambulance_transports VALIDATE CONSTRAINT ambulance_transports_version_positive_check;
ALTER TABLE hms.ambulance_handovers VALIDATE CONSTRAINT ambulance_handovers_version_positive_check;
ALTER TABLE hms.ambulance_crew_assignments VALIDATE CONSTRAINT ambulance_crew_assignments_version_positive_check;
ALTER TABLE hms.ambulances VALIDATE CONSTRAINT ambulances_status_v1_check;
ALTER TABLE hms.ambulance_requests VALIDATE CONSTRAINT ambulance_requests_patient_transfer_id_fkey;

CREATE INDEX IF NOT EXISTS ambulance_requests_patient_transfer_idx
  ON hms.ambulance_requests (patient_transfer_id)
  WHERE patient_transfer_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ambulance_dispatches_one_active_vehicle_uq
  ON hms.ambulance_dispatches (ambulance_id)
  WHERE status IN ('assigned','dispatched');

COMMIT;
