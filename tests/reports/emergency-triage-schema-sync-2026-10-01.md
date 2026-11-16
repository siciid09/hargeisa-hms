# Emergency/Triage Schema Synchronization — 2026-10-01

**Result: BLOCKED — schema migration was not applied to the configured HMS database.**  
**Database changes made in this task: none.**

## Root cause and migration status

The authenticated runtime error reported by the project owner (`42703: column ee.workflow_status does not exist`) is consistent with the verified catalog: the running implementation expects the Emergency workflow schema, while the configured HMS database still has the original Emergency/Triage schema.

Finding: **C — the Emergency/Triage workflow migration was applied only to the disposable local replay, not to the current Supabase/HMS database.** The existing migration is [`20261001_emergency_triage_workflow.sql`](../../database/migrations/20261001_emergency_triage_workflow.sql), SHA-256 `4311642FDA31DD94B6B7B1EF499EE84E4EA35940EA5CCFA8B0D6CC8119C21A27`. The prior implementation report records its application to `127.0.0.1:5433/hms_baseline_replay`. The current remote catalog has none of its sentinel columns, new support tables, triggers, or workflow indexes, so there is no evidence of a partial application. The separate Administrator RBAC migration is present and all eight permissions remain assigned.

The configured Supabase URL and database URL identify the same project, `urcwaqwiqsoiomqovxrf`. Strict TLS was verified using the repository CA: the client connection was encrypted, the peer chain and hostname were authorized, and the certificate was issued by Supabase Intermediate 2021 CA. The read-only transaction identified database `postgres`, user `postgres`, PostgreSQL 17.6, and `transaction_read_only=on`. This matches the owner-designated main HMS development/test target; the database has three organizations, including Test Hospital and Test Hospital B. No credentials or connection strings were emitted.

## Current database schema

Read-only catalog inspection found:

| Table | Current columns | Constraints | Indexes | Triggers | RLS |
|---|---|---|---|---|---|
| `hms.emergency_events` | `id`, `encounter_id`, `patient_id`, `event_type`, `severity`, `started_at`, `ended_at`, `lead_staff_id`, `summary`, `outcome`, `metadata` | PK plus encounter, patient, and lead-staff FKs | Primary-key index only | None | Disabled; not forced |
| `hms.triage_assessments` | `id`, `patient_id`, `encounter_id`, `triage_level`, `chief_complaint`, `arrival_mode`, `assessed_by_staff_id`, `assessed_at`, `pain_score`, `consciousness_level`, `notes`, `metadata` | PK plus patient, encounter, and assessor FKs | Primary-key index only | None | Disabled; not forced |

The current database contains one Emergency event and one Triage assessment. Counts are aggregates only; no patient values or identifiers were selected. The current Triage row has exactly one Emergency event candidate with the same patient/encounter pair.

## Application expectation and compatibility check

The existing repositories/services continue to use all listed legacy columns. `emergency-workflow.service.ts` additionally selects or mutates these Emergency fields:

- `workflow_status`, `requested_disposition`, `disposition`, `disposition_reason`, `closed_at`, `version`, `cancellation_reason`

It additionally selects or mutates these Triage fields:

- `emergency_event_id`, `assessment_status`, `assessment_type`, `supersedes_assessment_id`, `revision_sequence`, `version`, `acuity_level`, `arrival_mode_code`, `consciousness_code`, `finalized_at`, `voided_at`, `void_reason`, `correction_reason`

The provisional identity endpoints also require `patients.identity_status`, `patients.provisional_identifier`, and `patient_identity_history`.

The strict-TLS, read-only compatibility check compared 45 source-required columns across these tables. **23 were present and 22 were missing**: the seven Emergency fields, thirteen Triage fields, and two patient-identity fields above. The required support tables `triage_assessment_history`, `emergency_action_requests`, and `patient_identity_history` are absent. The reported `/api/v1/emergency-events` 500 is therefore not limited to a single missing column; the current target is incompatible with this implementation as a whole.

## Migration contents and safety review

No duplicate migration was created and the existing migration file was not edited. Its deterministic legacy rules preserve original text fields and do not fabricate clinical history: existing Emergency rows become `legacy_unclassified`; existing Triage rows become `legacy_unclassified`; a Triage row is linked only when exactly one event shares its patient/encounter pair. Read-only checks for all migration guards returned zero invalid patient/encounter links, tenant mismatches, staff-organization mismatches, out-of-range pain scores, invalid event time ranges, or invalid merged-patient targets. The existing Triage row met the unique-link rule.

Two scope details need to remain visible in any eventual deployment review:

1. The migration adds `emergency_events.duplicate_of_event_id` and a self-FK, but no application source references that column. The implementation specification makes duplicate-link behavior conditional on approval.
2. The same migration adds provisional/unknown-patient identity fields, history, and nullable identity columns. The implementation specification records unknown-patient identity policy as unresolved. The current code uses these structures, but schema deployment still includes that broader clinical/data-governance behavior.

These observations do not justify editing or duplicating the existing migration in this task.

## Why the migration was not applied

The project has no configured normal migration runner or machine-readable application ledger: there is no migration command in `package.json`, no `supabase/config.toml` or `supabase/migrations` directory, no `hms` migration ledger, and no `supabase_migrations.schema_migrations` relation in the verified target. The similarly named `auth.schema_migrations`, `realtime.schema_migrations`, and `storage.migrations` relations are service-managed and are not an HMS migration record.

The task explicitly forbids manually applying remote DDL outside the migration system and requires applying/recording through the project’s normal mechanism. Since that mechanism does not exist, applying the SQL directly or writing into a Supabase service ledger would violate the safety instructions. **The schema migration was therefore not executed.** No role grants, workflow records, patient data, schema, RLS settings, navigation, environment values, or unrelated objects were changed.

## Preservation and RBAC

- Existing Emergency/Triage record counts before and after this task remain one event and one assessment; no writes were sent.
- All eight canonical Emergency/Triage permissions remain assigned to the Hargeisa Administrator and the pre-existing Test Hospital B Administrator role. The RBAC catalog and assignments were not changed.
- Duplicate role-permission groups remain zero in the observed catalog.
- RLS remains disabled and unforced on both inspected clinical tables.
- The original Next development server on port 3000 remains reachable. An attempted second server started on port 3001, exited, and did not replace or stop the original server.

## Runtime and tests

The project owner reports that the authenticated `/api/v1/auth/context` request returned 200 and `/api/v1/emergency-events?page=1&limit=50` returned 500 with SQLSTATE 42703. I did not have the owner’s authenticated browser session, so I could not independently repeat those authenticated requests or verify the post-fix `/emergency` page. Since the migration was not applied, no post-fix 200 is claimed.

| Check | Result |
|---|---|
| Emergency/Triage rules and local database suite | PASS — `npm.cmd run test:emergency-triage`: 6 passed, 0 failed. The integration test is hard-bound to the disposable local replay and rolls its synthetic transaction back. |
| RBAC migration safety tests | PASS — 3 passed, 0 failed. |
| TypeScript | PASS — `npx.cmd tsc --noEmit`, exit 0. |
| ESLint | PASS WITH WARNINGS — exit 0, 0 errors, 52 existing warnings. |
| Production build | PASS — optimized build completed and all 130 static pages generated. |
| Remote schema compatibility | FAIL — 22 required columns and three support tables are absent. |
| Authenticated API after migration | NOT VERIFIED — migration not applied and no session available. |
| Authenticated browser workspace after migration | NOT VERIFIED — no safe existing browser session available. |

## Final state

The root cause is established and the existing migration is identified. The current code/database mismatch remains unresolved because the repository and database provide no approved mechanism to apply and record the existing migration. To proceed safely, establish or designate the approved migration runner/ledger for `database/migrations`, then apply this existing file without creating a duplicate and repeat the schema, data, RBAC, RLS, API, and browser postflight checks.
