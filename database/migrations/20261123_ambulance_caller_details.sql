-- Ambulance requests from outside callers and the patient app (backlog 2026-11-21 item 8).
-- Adds who called and how to reach them, and an optional GPS pickup point (the patient app can
-- send the phone's location). All columns are nullable; existing requests are unchanged.
-- Additive only: four new columns with range checks, one index for the patient app's
-- "my requests" lookup. Nothing removed.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE hms.ambulance_requests
  ADD COLUMN caller_name text
    CONSTRAINT ambulance_requests_caller_name_check CHECK (caller_name IS NULL OR (caller_name = btrim(caller_name) AND length(caller_name) BETWEEN 1 AND 160)),
  ADD COLUMN caller_phone text
    CONSTRAINT ambulance_requests_caller_phone_check CHECK (caller_phone IS NULL OR caller_phone ~ '^\+?[0-9() .-]{7,30}$'),
  ADD COLUMN pickup_latitude numeric(9,6)
    CONSTRAINT ambulance_requests_pickup_latitude_check CHECK (pickup_latitude IS NULL OR pickup_latitude BETWEEN -90 AND 90),
  ADD COLUMN pickup_longitude numeric(9,6)
    CONSTRAINT ambulance_requests_pickup_longitude_check CHECK (pickup_longitude IS NULL OR pickup_longitude BETWEEN -180 AND 180);

ALTER TABLE hms.ambulance_requests
  ADD CONSTRAINT ambulance_requests_pickup_point_check CHECK ((pickup_latitude IS NULL) = (pickup_longitude IS NULL));

CREATE INDEX ambulance_requests_patient_requested_idx ON hms.ambulance_requests (patient_id, requested_at DESC) WHERE patient_id IS NOT NULL;

COMMIT;
