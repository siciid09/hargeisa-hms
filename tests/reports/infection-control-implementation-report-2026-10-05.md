# Infection Control / Infection Prevention — Implementation Disposition

**Final status: `REQUIRES_LOCAL_POLICY`**

## Existing state

The Phase A repository review (`infection-control-readiness-audit-2026-10-05.md`) found no Infection Control application workflow, canonical IPC case/surveillance relation, API, page, test suite, or migration. The pinned schema artifact contains related clinical and operational records, including source-domain infection-risk/isolation fields and generic incident/public-report structures. Their ownership and meaning are not equivalent and have not been reconciled. Three `infection_prevention.*` permission constants exist, but no IPC API consumes them and no migration establishes their catalog or role-grant state.

The Phase B target review (`infection-control-live-database-reconciliation-2026-10-05.md`) stopped before connecting: the configured Supabase project is not explicitly classified as non-production and no production comparison/expected-project metadata is configured. Live schema, rows, role grants, and RLS therefore remain unknown.

## Changes

No Infection Control source, route, API, permission definition/grant, migration, UI, navigation, or database was changed. This report records the disposition only.

## Why implementation is blocked

The domain’s core record and actions cannot be safely chosen from the current repository evidence. Clinical approval is required for infection/colonization and HAI definitions, surveillance criteria and attribution, evidence, screening, isolation indications and authority, exposure/contact follow-up, outbreak declaration, device-associated/SSI criteria, and escalation. Local governance must define accountable IPC and Occupational Health ownership, separation from Quality / Patient Safety, facility/department and sensitive-field access, reporting/notification recipients and timing, correction/reopen/retention, and report audiences.

These are not optional implementation details: they determine what an Infection Control record means, who may see or mutate it, and which source data it may reference. Creating a generic report/case table before resolving overlap with existing incidents and source-domain records would risk duplicating ownership or misclassifying clinical facts. Consequently there is no bounded technical V1 established by this repository review that can proceed independently of the policy decisions.

## Safe boundary retained

- Clinical diagnoses and notes remain with the clinical source domains.
- Specimens and results remain with Laboratory.
- ICU precautions and infection fields remain in ICU context.
- Housekeeping retains cleaning-task execution; no infection classification, PPE, chemical, contact-time, or clinical verification rule was added.
- Staff exposure ownership remains unresolved; no Occupational Health model was created.
- No generic incident/public-report data was recast as IPC.
- No external reporting, clinical notification, escalation, or surveillance rule was inferred.

## Required owner decisions and next steps

1. Clinical governance approves definitions, evidence, surveillance and precaution authority.
2. Hospital governance/security names IPC and Occupational Health owners; approves access, confidentiality, reporting, notification, retention, correction, and metrics.
3. The database owner classifies the configured target as an authorized non-production environment and supplies reviewable expected-project/production-reference metadata.
4. After those gates, conduct only the specifically authorized read-only live reconciliation, resolve record ownership and data overlap, then approve a domain model and migration plan before implementation.

No database commands, remote connections, or migration replay were performed for Infection Control during this run. No local or remote database writes or migrations occurred.
