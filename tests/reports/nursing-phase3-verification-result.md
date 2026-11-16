# Nursing Phase 3 Main HMS Verification Result

**Date:** 2026-09-28  
**Outcome:** **DATABASE MIGRATIONS AND READ-ONLY POSTFLIGHT PASS; AUTHENTICATED WORKFLOW VERIFICATION NOT VERIFIED**  
**Scope:** The existing main HMS Supabase project, which the user confirmed contains development/test data only. This report supersedes the earlier disposable-project stop report.

## Target and safety checks

| Check | Result | Evidence |
|---|---|---|
| `DATABASE_URL` target | PASS | Exactly one setting was present and its project ref matched `SUPABASE_URL`: `urcwaqwiqsoiomqovxrf`. No disposable project was used. |
| PostgreSQL identity | PASS | Read-only transaction returned project ref `urcwaqwiqsoiomqovxrf`, database `postgres`, user `postgres`, PostgreSQL 17.6, `transaction_read_only=on`. |
| TLS | PASS | `.local-certs/prod-ca-2021.crt` was readable and used as the trusted CA with certificate and hostname verification enabled (`rejectUnauthorized=true`). |
| Organization inventory | PASS | Three organizations were present: Hargeisa Group Hospital, Test Hospital, and Test Hospital B. Organization fingerprint stayed `eb48f1ff37a56a36b32795f835170473`. |
| Environment/navigation/RLS | PASS | `.env.local` and navigation were not changed. RLS remains disabled on all `hms` tables. |

No credentials, connection strings, tokens, patient identifiers, or clinical values were selected or included in this report. No test users or clinical rows were created. No existing patient or Nursing rows were deleted or reset.

## Nursing data preflight and postflight

Counts and status aggregates matched before and after both migrations:

| Organization | Assessments | Tasks | Observations | Care plans / goals | MAR | Clinical / transfer handovers |
|---|---:|---:|---:|---:|---:|---:|
| Hargeisa Group Hospital | 0 | 0 | 0 | 0 / 0 | 0 | 0 / 0 |
| Test Hospital | 0 | 0 | 0 | 0 / 0 | 0 | 0 / 0 |
| Test Hospital B | 1 | 1 | 6 | 1 / 1 | 0 | 1 / 1 |

Existing statuses are preserved: one completed task, six final observations, one active care plan, and one active goal. The pre-existing assessment has a null workflow status and remains a legacy row; it was not rewritten. New history, intervention, general-ward fluid, and wound tables contain zero rows. No scheduled MAR rows or duplicate scheduled doses exist.

Read-only integrity checks returned zero invalid task/assessment/intervention/wound statuses, zero cross-organization relationship mismatches across assessments, tasks, observations, care plans, MAR, handovers, fluid entries, and wounds, and zero unvalidated `hms` constraints. The preflight also found zero orphan references in the inspected Nursing relations. All three `hms` organizations and all existing Nursing row aggregates remain intact.

## Applied migrations

Each migration was applied to the verified main project in its own transaction, and its postflight passed.

| Migration | Result | SHA-256 |
|---|---|---|
| `20260928_nursing_workflow.sql` | PASS — additive workflow schema, history tables, validation, scope/immutability triggers and indexes installed; 11 new tables verified; existing row totals/statuses preserved. | `19ed69d27918a66c1dc788272ba66c2ad954151a69c292cb661a4249b429a63b` |
| `20260928_nursing_rbac_catalog.sql` | PASS — 18 Nursing permission catalog entries installed; catalog addition did not change existing role grants. | `c54ff286438cfff9d7e5ca7d2b258d98135559fa22e46a0d831b9dc894b88c43` |
| `20260928_nursing_rbac_assignments.sql` | PASS — separate Hargeisa role mapping applied and verified. | `8af5a8631c39da228d92f6ed9b05836c0fa078766ce3111b7bd01e64c54c427c` |

The 11 new workflow tables are `nursing_assessment_revisions`, `nursing_task_events`, `nursing_observation_revisions`, `care_plan_revisions`, `care_plan_goal_revisions`, `care_plan_interventions`, `medication_administration_revisions`, `nursing_fluid_entries`, `nursing_fluid_entry_revisions`, `nursing_wound_records`, and `nursing_wound_revisions`.

## RBAC verification

The new Hargeisa `Nurse` role is organization-scoped and has not been assigned to a user. No `user_roles` rows were added or changed.

| Organization / role | Nursing permissions after | Total permission count after | Verification |
|---|---:|---:|---|
| Hargeisa / Administrator | 42 | 139 | Exact reviewed Nursing action set present. |
| Hargeisa / Nurse | 41 | 41 | Exact Nursing work set present; excludes `medication_administrations.update` and destructive delete grants. |
| Hargeisa / Senior Doctor | 14 | 16 | Read access plus shared care-plan updates only. |
| Hargeisa / Laboratory Technician | 0 | 2 | Existing full permission fingerprint unchanged. |
| Hargeisa / Laboratory Verifier | 0 | 3 | Existing full permission fingerprint unchanged. |
| Test Hospital B / Org B Administrator | 31 existing | 210 | No new grant; full permission fingerprint unchanged. |

The Hargeisa Administrator’s non-Nursing fingerprint stayed `c088b262e7bee98cff69914b9f1e56b4`; the Senior Doctor’s stayed `98fff5ca4f60160cdf861b0269477de7`. Test Hospital B’s full fingerprint stayed `e9b91717d35e4f88bedcc91fbcd1bd64`. The five existing role assignments and their fingerprint stayed unchanged (`dc01483285a4a7dac82a47a5ee853512`). The only role catalog addition was Hargeisa Nurse; the organization count and fingerprint did not change.

| Existing role | Full permission fingerprint before → after |
|---|---|
| Hargeisa Administrator | `f956023d2c59c0ae9621fc6eb155922d` → `756175e0009ac02fda09e4689253ab5f` |
| Hargeisa Senior Doctor | `98fff5ca4f60160cdf861b0269477de7` → `e61fdb59bd7e73f3832a3cc2faabd3e8` |
| Hargeisa Laboratory Technician | `a4d6aa7fd0639d892daa664cc0c6219d` → unchanged |
| Hargeisa Laboratory Verifier | `f8cbf1234a90ce282e438bc60003bcfe` → unchanged |
| Test Hospital B Org B Administrator | `e9b91717d35e4f88bedcc91fbcd1bd64` → unchanged |

Role catalog fingerprint changed from `4bf34648660b16f3013a802d6613b2d5` (5 roles) to `9b7f006610afcc17a350f3044ffb6b19` (6 roles), solely for the new Hargeisa Nurse role. User-role fingerprint remained `dc01483285a4a7dac82a47a5ee853512`.

## Verification run

| Check | Result | Limit |
|---|---|---|
| PostgreSQL schema/data/RBAC postflight | PASS | Read-only queries verified tables, counts, statuses, relationship consistency, constraints, role grants, organization scope, user-role stability, MAR duplicate count and RLS state. |
| TypeScript (`npx.cmd tsc --noEmit`) | PASS | Exit code 0. |
| ESLint (`npm.cmd run lint`) | PASS WITH WARNINGS | Exit code 0; 51 unused-variable warnings, 0 errors. |
| Application build (`npm.cmd run build`) | PASS | Exit code 0; Next.js compilation, TypeScript, static generation and route collection completed. |
| Nursing + Inventory + Laboratory + Radiology regression tests | PASS | Combined `node --test`: 48 passed, 0 failed. These are repository unit/workflow/static contract tests, not authenticated HTTP tests against this database. |
| Authenticated HTTP / RBAC behavior | NOT VERIFIED | No existing authenticated test session or safely usable test credentials were available. No users were manufactured. |
| Runtime cross-organization denial | NOT VERIFIED | Stored-data relationship checks were clean; an authenticated adversarial HTTP request was not run. |
| Runtime actor spoofing denial | NOT VERIFIED | Source-contract tests pass, but no authenticated request was submitted. |
| Database workflow/concurrency behavior | NOT VERIFIED | Lifecycle/unit and source-contract tests pass; no concurrent clinical writes were performed against this project. |
| MAR duplicate-dose rejection | NOT VERIFIED | Unique partial index is installed and current duplicate count is zero; no test dose was inserted. |
| Runtime audit atomicity | NOT VERIFIED | Audit-writing source-contract tests pass. No clinical write was made, so there is no runtime audit event to inspect (Nursing-related audit row count remains zero). |

**Overall:** The Nursing schema and RBAC migrations are installed and database integrity, role grants, preserved counts, organization fingerprints and regression checks pass. Authenticated HTTP and write-path behavior remain **NOT VERIFIED**; this report does not claim those tests passed.
