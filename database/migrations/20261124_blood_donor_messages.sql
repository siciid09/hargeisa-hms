-- Blood donor contact consent and message outbox (backlog 2026-11-21 item 9).
--
-- 1. Donors say whether the blood bank may contact them by SMS (consent, when, recorded by whom).
-- 2. hms.blood_donor_messages is an OUTBOX: appeals ("blood type X needed") and thank-you
--    messages are queued here. No SMS or push provider is connected yet (owner decision pending),
--    so nothing is sent; staff can see and cancel what would be sent. A future sender marks rows
--    sent / failed. Thank-you messages never name or describe the patient (owner rule).
-- Additive only: four nullable/defaulted donor columns, one new table, indexes. Nothing removed.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE hms.blood_donors
  ADD COLUMN contact_consent boolean NOT NULL DEFAULT false,
  ADD COLUMN contact_consent_channel text
    CONSTRAINT blood_donors_contact_consent_channel_check CHECK (contact_consent_channel IS NULL OR contact_consent_channel IN ('sms')),
  ADD COLUMN contact_consent_at timestamptz,
  ADD COLUMN contact_consent_by_user_id uuid REFERENCES hms.app_users(id);

CREATE TABLE hms.blood_donor_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid REFERENCES hms.facilities(id),
  donor_id uuid NOT NULL REFERENCES hms.blood_donors(id),
  message_type text NOT NULL CHECK (message_type IN ('blood_needed', 'thank_you')),
  channel text NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms')),
  recipient_phone text NOT NULL CHECK (length(btrim(recipient_phone)) BETWEEN 7 AND 30),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 5 AND 480),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'cancelled')),
  appeal_id uuid,
  related_unit_id uuid REFERENCES hms.blood_units(id),
  created_by_user_id uuid REFERENCES hms.app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  provider_reference text,
  failure_reason text,
  cancelled_at timestamptz,
  CONSTRAINT blood_donor_messages_thank_you_unit_check CHECK (message_type <> 'thank_you' OR related_unit_id IS NOT NULL)
);
CREATE INDEX blood_donor_messages_org_status_idx ON hms.blood_donor_messages (organization_id, status, created_at DESC);
CREATE INDEX blood_donor_messages_donor_idx ON hms.blood_donor_messages (donor_id, created_at DESC);
-- One thank-you per donor per used unit.
CREATE UNIQUE INDEX blood_donor_messages_thank_you_uq ON hms.blood_donor_messages (donor_id, related_unit_id) WHERE message_type = 'thank_you';

COMMIT;
