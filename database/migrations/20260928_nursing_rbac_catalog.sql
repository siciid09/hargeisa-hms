-- Nursing permission catalog only. This migration does not assign roles or users.
BEGIN;

INSERT INTO hms.permissions (code, name, module, description)
VALUES
  ('nursing_workspace.read', 'View Nursing workspace', 'nursing', 'View the authenticated organization Nursing census and permitted patient Nursing sections.'),
  ('nursing_assessments.correct', 'Correct Nursing assessments', 'nursing', 'Create an audited, reasoned correction while preserving the previous assessment version.'),
  ('nursing_tasks.assign', 'Assign Nursing tasks', 'nursing', 'Assign or reassign a Nursing task to staff in the same organization.'),
  ('observations.correct', 'Correct clinical observations', 'nursing', 'Create an audited correction while preserving the previous observation version.'),
  ('care_plans.correct', 'Correct Nursing care plans', 'nursing', 'Create an audited correction while preserving the previous care plan version.'),
  ('medication_administrations.correct', 'Correct medication administrations', 'nursing', 'Create an audited correction while preserving the original administration.'),
  ('clinical_handovers.acknowledge', 'Acknowledge Nursing handovers', 'nursing', 'Acknowledge a handover assigned to the authenticated staff member.'),
  ('nursing_notes.read', 'Read Nursing notes', 'nursing', 'Read Nursing-classified notes stored in the shared clinical_notes model.'),
  ('nursing_notes.create', 'Create Nursing notes', 'nursing', 'Create a draft Nursing note in the shared clinical_notes model.'),
  ('nursing_notes.update', 'Update draft Nursing notes', 'nursing', 'Edit a draft Nursing note while retaining the existing author and recording the authenticated editor.'),
  ('nursing_notes.finalize', 'Finalize Nursing notes', 'nursing', 'Sign and finalize a draft Nursing note as the authenticated staff member.'),
  ('nursing_notes.correct', 'Correct Nursing notes', 'nursing', 'Amend or correct a signed Nursing note using the existing clinical note amendment workflow.'),
  ('intake_output.read', 'Read Nursing intake and output', 'nursing', 'Read organization-scoped general-ward fluid ledger entries and balances.'),
  ('intake_output.create', 'Record Nursing intake and output', 'nursing', 'Append an intake or output event with authenticated actor attribution.'),
  ('intake_output.correct', 'Correct Nursing intake and output', 'nursing', 'Append a reasoned correction to an existing fluid ledger entry.'),
  ('wounds.read', 'Read Nursing wound records', 'nursing', 'Read organization-scoped longitudinal wound and skin assessments.'),
  ('wounds.create', 'Record Nursing wound assessments', 'nursing', 'Append a wound or skin assessment with authenticated actor attribution.'),
  ('wounds.correct', 'Correct Nursing wound assessments', 'nursing', 'Append a reasoned correction while preserving the previous wound assessment.')
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('nursing_workspace.read','View Nursing workspace'),
      ('nursing_assessments.correct','Correct Nursing assessments'),
      ('nursing_tasks.assign','Assign Nursing tasks'),
      ('observations.correct','Correct clinical observations'),
      ('care_plans.correct','Correct Nursing care plans'),
      ('medication_administrations.correct','Correct medication administrations'),
      ('clinical_handovers.acknowledge','Acknowledge Nursing handovers'),
      ('nursing_notes.read','Read Nursing notes'),
      ('nursing_notes.create','Create Nursing notes'),
      ('nursing_notes.update','Update draft Nursing notes'),
      ('nursing_notes.finalize','Finalize Nursing notes'),
      ('nursing_notes.correct','Correct Nursing notes'),
      ('intake_output.read','Read Nursing intake and output'),
      ('intake_output.create','Record Nursing intake and output'),
      ('intake_output.correct','Correct Nursing intake and output'),
      ('wounds.read','Read Nursing wound records'),
      ('wounds.create','Record Nursing wound assessments'),
      ('wounds.correct','Correct Nursing wound assessments')
    ) AS expected(code, name)
    LEFT JOIN hms.permissions p ON p.code=expected.code
    WHERE p.id IS NULL OR p.name<>expected.name OR p.module<>'nursing'
  ) THEN
    RAISE EXCEPTION 'Nursing RBAC catalog stopped: an expected code conflicts with an existing permission row';
  END IF;
END;
$$;

COMMIT;
