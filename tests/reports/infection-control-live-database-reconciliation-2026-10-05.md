# Infection Control / Infection Prevention — Phase B Live Database Reconciliation

**Audit date:** 2026-10-05  
**Audit type:** Live-database reconciliation preflight; stopped at target classification gate  
**Scope:** Configuration review only; no database connection or SQL performed  
**Final classification:** LIVE DATABASE RECONCILIATION BLOCKED — TARGET CLASSIFICATION

## 1. Executive summary

The application is configured to use a Supabase PostgreSQL pooler endpoint. The configured `DATABASE_URL` identity matches the configured `SUPABASE_URL` project, but the available configuration does not explicitly classify that project as development, test, or other non-production. No explicit non-production marker appears in the host/database name, and no production comparison endpoint is configured. A matching project identity proves the two settings point to the same project; it does not establish that the project is safe for this live-data inspection.

Per the required target-safety rule, the database connection was **not attempted**. No read-only transaction was started and no catalog, data, RBAC, RLS, or migration-ledger query was run. All live database findings below are therefore marked unknown or not inspected. This report does not infer a live state from the dated schema artifact.

## 2. Target database classification

The application database helper uses `process.env.DATABASE_URL` (`src/lib/database.ts`). In the inspected shell, no process-level `DATABASE_URL` override was present; `.env.local` supplies the configured `DATABASE_URL` and `SUPABASE_URL`.

| Configuration item | Sanitized finding |
| --- | --- |
| Database host | `aws-0-eu-central-1.pooler.supabase.com` |
| Port | `5432` |
| Database name | `postgres` |
| Connection endpoint | Supabase PostgreSQL pooler; connection mode is pooled/session behavior not tested because no connection was made |
| Supabase API host | `urcwaqwiqsoiomqovxrf.supabase.co` |
| Project identity | Database URL identity and `SUPABASE_URL` both resolve to project ref `urcwaqwiqsoiomqovxrf` |
| Credentials | Not included in this report; secrets and URL credentials were redacted during inspection |
| Explicit development/test/non-production marker | Not found in the configured endpoint or database name |
| Production comparison endpoint | `PRODUCTION_DATABASE_URL` and `PRODUCTION_SUPABASE_URL` are absent from `.env.local` and the inspected process environment |
| Explicit expected project ref | No `HMS_EXPECTED_PROJECT_REF` or `EXPECTED_SUPABASE_PROJECT_REF` setting was present |
| Local replay/test database URL | No active local target was selected for this Phase B request |

**Classification result:** The target is **not confidently classified as non-production**. A Supabase pooler hostname, a matching API/database project ref, and the absence of production endpoint variables do not establish that the configured project is disposable or non-production. Inspection stopped here as required.

The checked-in migration runner supports an explicit `development` target and expected project ref, and checks configured production refs when those are supplied. This repository guard is not itself a declaration that this configured project is non-production; in this configuration the production-reference comparison values are absent. No migration-runner command was run.

## 3. Connectivity result

**NOT ATTEMPTED.** The target classification gate failed before connection. There was no network probe, PostgreSQL handshake, TLS negotiation, or connection retry. This is not a connectivity failure; connectivity remains unknown.

The application source configures PostgreSQL TLS with `rejectUnauthorized: true` and uses a configured or bundled CA where available. The effective TLS certificate chain was not negotiated or verified in this run.

## 4. Read-only transaction result

**NOT STARTED.** No connection was made, so `BEGIN READ ONLY` could not be established or verified. No transaction was committed or rolled back. No SQL, including catalog-only or aggregate SQL, was executed.

## 5. Live schema inventory

No live schemas, tables, views, materialized views, functions, triggers, indexes, constraints, foreign keys, policies/RLS, or grants were queried. The requested live inventory is **UNKNOWN** pending confirmed target classification and a later authorized read-only inspection.

The repository snapshot `tests/artifacts/hms-reference-2026-10-01-schema.sql` and checked-in migration files are repository artifacts only; they are not substituted for a live inventory here.

## 6. Infection-related object search

No live database metadata search was run. Live matching objects, relevant columns/FKs, application use, ownership, legacy status, IPC suitability, and confidence are all **UNKNOWN**.

Phase A repository review found no active Infection Control module or canonical IPC table in the reviewed artifact. It found infection-related source-domain fields in ICU, Anesthesia, Pre-op, and Newborn records, and generic incident/public-report structures whose ownership is unresolved. These are repository findings, not live object findings.

## 7. Phase A finding verification

The following Phase A observations could not be verified against the live target:

- Whether the listed patient, encounter, admission, transfer, nursing, lab, medication, ICU, specialty, incident, staff, facility, department, organization, audit, and notification tables exist in the current database.
- Whether additional later-migration or manually created objects exist.
- Whether live Infection Control tables, columns, views, routines, triggers, indexes, constraints, policies, or grants exist.
- Whether the live schema materially differs from the dated Phase A artifact.

For every object listed by Phase A, live status is **UNKNOWN**. The Phase A report remains the repository/schema-artifact baseline only.

## 8. Aggregate data inventory

**No counts collected.** No total row counts, status/type counts, organization/facility counts, or infection-field populated counts were queried. No identifiers, clinical values, or patient/staff records were selected or reported.

## 9. Infection-related field inventory

No live columns, types, nullability, defaults, constraints, populated counts, or value vocabularies were inspected. Live presence and values for `infection_risk`, `infection_status`, `infectionRisk`, isolation fields, `infection_prevention_plan`, `special_precautions`, flags, and condition categories are **UNKNOWN**.

The Phase A artifact contains some similarly named source-domain columns, but their current live status and populated counts are unverified. No value was interpreted as an infection diagnosis, HAI, outbreak, or isolation decision.

## 10. Laboratory reconciliation

No live laboratory tables, catalog vocabulary, organism-specific structures/columns, specimen/body-site fields, result statuses, critical-result fields, or correction/version structures were queried. Aggregate laboratory counts were not collected and no individual result was viewed. Live laboratory reconciliation is **UNKNOWN**.

Phase A identified checked-in Laboratory modules and schema-artifact structures for orders, specimens, results, result items, and result versions. Laboratory remains the source owner for laboratory data; this is not live verification.

## 11. Patient flags/conditions reconciliation

No live `hms.patient_flags`, `hms.conditions`, or `hms.allergies` structures, types/categories, values, or counts were queried. Infection-related type/category vocabularies and row counts are **UNKNOWN**. No existing flag, condition, or allergy was reclassified as IPC data.

Phase A source review found patient-flag, condition, and allergy structures in the dated artifact and active patient/allergy code, but did not establish live contents or IPC meaning.

## 12. Incident / Quality / Patient Safety reconciliation

No live incident, public-report, investigation, action, status-history, relationship/tag, communication, or attachment structures/counts were queried. Whether live incident/public-report records contain potentially relevant categories is **UNKNOWN**. No record was classified as an Infection Control case.

Phase A found generic legacy incident and public-report schema structures with no established canonical relationship or approved Infection Control mapping. That overlap still requires governance and data reconciliation after safe access is authorized.

## 13. Staff / occupational-health reconciliation

No live staff-exposure, occupational-health, employee-health, immunity/vaccination, or staff-screening tables were queried. Live presence or absence is **UNKNOWN**; this report cannot conclude that such tables do not exist in the target.

Phase A repository search found no checked-in Occupational Health workflow/model. Any ownership decision remains open.

## 14. Permissions / RBAC reconciliation

No live `hms.permissions`, `hms.role_permissions`, `hms.roles`, `hms.user_roles`, or app-user role assignments were queried. Live existence or assignment of `infection_prevention.read`, `.create`, or `.update` is **UNKNOWN**. Other relevant live permission codes and assignments are also unknown. No permissions or role assignments were changed.

Phase A found those three Infection Prevention constants in source, with no source consumer identified. A constant is not evidence of a live catalog row or grant.

## 15. RLS / database security reconciliation

No live RLS-enabled state or policies were queried for any relevant table. Live RLS and policy names/expressions are **UNKNOWN**. No RLS or permission policy was changed.

Phase A’s dated schema artifact did not include RLS policies. That repository fact does not establish current live security state.

## 16. Migration ledger / provenance

No live `hms.schema_migrations` or runner ledger was queried. Latest applied migration, applied Infection Control migrations, and live object provenance are **UNKNOWN**. No ledger was modified and no migration command was run.

Phase A found no checked-in Infection Control migration in the repository at review time. Live absence cannot be concluded from that finding.

## 17. Application/schema drift

No live schema was available for comparison. All requested live reconciliation statuses are **UNKNOWN**; this report does not label a table “missing live,” “live but unexpected,” or “matches.”

Phase A’s repository expectation is that there is no active Infection Control implementation/canonical model and that its artifact contains several source-domain infection-related fields plus generic incident/public-report structures. Whether these expectations match the current database is unverified.

## 18. Organization/facility context

No counts for organizations, facilities, departments, locations, or candidate IPC records were queried. Live ability to scope a candidate by organization, facility, department, patient, encounter, or admission is **UNKNOWN**. No tenant relationship was inferred from repository foreign keys for the live database.

## 19. Candidate ownership findings

No live records or ownership metadata were inspected. The repository baseline continues to assign canonical identity to Patients; clinical notes and nursing records to their source domains; specimens/results to Laboratory; medication records to Pharmacy/prescribing/Nursing; admissions and movement to Admissions/Transfers; ICU documentation to ICU; cleaning execution to Housekeeping; safety-event workflow to Quality / Patient Safety; and staff identity/employment to Staff/HR. These are Phase A boundaries, not confirmation of live data ownership.

## 20. Canonical-model blockers

The live-database questions remain unanswered:

1. Whether a canonical Infection Control table exists: **UNKNOWN**.
2. Whether any live table implements an Infection Control workflow: **UNKNOWN**.
3. Whether infection-related values are embedded in other live domains: **UNKNOWN** (Phase A repository fields exist).
4. Whether live incident/public-report records overlap with possible IPC concerns: **UNKNOWN**.
5. Whether historical IPC data exists: **UNKNOWN**.
6. Whether the live schema materially differs from the Phase A artifact: **UNKNOWN**.
7. What must be reconciled before choosing a canonical model: first obtain explicit non-production target identification; then conduct the approved read-only schema/aggregate inventory; then reconcile live structures, source ownership, policy decisions, and any ambiguous historical records. This phase selected no canonical model.

## 21. Data migration risks

No live data was inspected or migrated. The Phase A risk remains: converting specialty free-text/risk fields, laboratory results, notes, patient flags, or generic incidents into IPC classifications may change their meaning, lose provenance, or create an unsupported HAI/isolation inference. Preserve source-domain ownership and history; do not map or migrate until source records, clinical meaning, identity/linkage, and retention rules are approved. No migration proposal is made from this blocked technical review.

## 22. Clinical decisions still required

This technical phase made no clinical decisions. HAI/infection/colonization definitions, surveillance and attribution criteria, isolation indications/types/start-stop authority, screening rules, exposure/contact definitions and follow-up, outbreak thresholds/declaration, device-associated and SSI definitions, required evidence, clinical escalation, and relevant laboratory interpretation remain for approved clinical governance.

## 23. Local policy decisions still required

Confidentiality and access; Infection Control and Occupational Health ownership; quality-event referral; facility/department scope; notification recipients, timing and acknowledgement; internal/external reporting; record correction, reopening, retention and archive; and report audiences remain subject to local hospital policy. The target’s non-production classification must also be explicitly confirmed before a later database inspection.

## 24. Exact next step

The database owner/project owner must identify the configured project ref `urcwaqwiqsoiomqovxrf` in the approved environment inventory and explicitly confirm in reviewable configuration or written target metadata that it is a non-production development/test target authorized for aggregate read-only inspection. Supply the explicit expected project ref and a production reference or equivalent environment attestation so the target can be checked without exposing credentials. After that gate is satisfied, perform one TLS-verified PostgreSQL read-only transaction, inventory structure and approved aggregate metadata only, and roll it back. If the target is production or cannot be classified, do not connect; retain this blocked status.

## Safety counters

| Action | Count |
| --- | ---: |
| Remote database writes | 0 |
| Remote migrations | 0 |
| Remote schema changes | 0 |
| Local database writes | 0 |
| Source changes | 0 |
| Permission changes | 0 |
| Role changes | 0 |
| Navigation changes | 0 |
| Clinical workflow changes | 0 |

LIVE DATABASE RECONCILIATION BLOCKED — TARGET CLASSIFICATION
