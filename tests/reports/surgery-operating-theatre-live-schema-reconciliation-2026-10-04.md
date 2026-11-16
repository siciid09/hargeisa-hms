# Surgery / Operating Theatre — Live Schema Reconciliation

**Audit date:** 2026-10-04  
**Scope:** Authorized read-only connection attempt and repository-side evidence.  
**Database reads/writes:** No database query completed; no writes attempted.  
**Repository changes:** This report only.  
**Final status:** **BLOCKED — LIVE DATABASE STILL UNAVAILABLE**

## 1. Executive summary

The configured remote HMS PostgreSQL endpoint remains inaccessible from the current environment. A connection attempt to the configured endpoint failed before PostgreSQL authentication or `BEGIN READ ONLY`; therefore no live catalog, migration ledger, permissions, organization data, or record counts were read. This report does not infer live table presence or current counts from the checked-in schema artifact or historical audit.

The repository-side evidence from the completed readiness audit remains useful for framing a future comparison: Surgery APIs reuse generic tables in several places, while the 2026-10-01 schema artifact defines additional dedicated perioperative tables. That is a source/artifact observation only; it is not a live database reconciliation. The live-versus-artifact result is **unknown**.

## 2. Connection/environment used

- Workspace: `D:\backup\web\hargeisa-hospital`, Windows PowerShell environment.
- Configuration source: `.env.local`, `DATABASE_URL`; credentials were not printed or copied into this report.
- Configured target: remote Supabase PostgreSQL pooler, `aws-0-eu-central-1.pooler.supabase.com:5432`, database `postgres`. This identifies the configured endpoint, but the attempted connection alone cannot certify whether that project is currently classified as development or production.
- Client: Node.js `v24.21.0`, application `pg` driver, TLS with certificate verification enabled, matching the application database configuration.
- Attempted operation: connect, then begin a read-only transaction and run a database identity/read-only check. The connection failed before the transaction or SQL query began.
- Exact surfaced error: `AggregateError`; nested error code `EACCES` (permission denied). The outer error's `.message` was empty. No PostgreSQL server response was received, so this is not evidence of bad credentials, a missing database, or a schema error.

No fallback/local database was queried for this reconciliation because the task requires the actual live/development HMS database and the prior audit established that the available local PostgreSQL instance is only an empty schema-only replay.

## 3. Live physical table inventory

**Unavailable.** The actual presence/absence of every requested relation is unknown. No relation was inferred from the snapshot or application source. Specifically, live existence of `service_requests`, `operating_theatre_sessions`, `procedures`, `surgery_preop_assessments`, `surgery_postop_recoveries`, `anesthesia_assessments`, `anesthesia_records`, `anesthesia_recoveries`, `clinical_notes`, `specimens`, and `locations` was not verified.

## 4. Surgery schema reconciliation

**Not completed against live schema.** The checked-in `tests/artifacts/hms-reference-2026-10-01-schema.sql` defines `operating_theatre_sessions`, generic `procedures` and `service_requests`, and the dedicated pre-op/post-op tables. Its definitions, columns, constraints, foreign keys and indexes are a dated repository artifact only. No live definition comparison is possible until a read-only connection succeeds.

## 5. Anesthesia schema reconciliation

**Not completed against live schema.** The same checked-in schema artifact defines `anesthesia_assessments`, `anesthesia_records`, and `anesthesia_recoveries`. Their live existence, columns, constraints, foreign keys and indexes remain unknown.

## 6. Current API-to-table mapping (repository evidence only)

The existing source inspection found these application mappings; they are not proof the corresponding live objects are present:

| API/module | Source-level persistence/use |
|---|---|
| `surgery-cases` | `hms.service_requests`, filtered/written as `request_type = 'surgery'` |
| `surgery-procedures` | Generic `hms.procedures` |
| `operating-theatres` | `hms.locations` with theatre location type; no session scheduling API found |
| `preop-assessments` | Generic `hms.clinical_notes`; dedicated snapshot table not used by this API |
| `postop-recoveries` | Generic `hms.clinical_notes`; dedicated snapshot table not used by this API |
| `anesthesia-assessments`, `anesthesia-records`, `anesthesia-recoveries` | Generic `hms.clinical_notes`; respective dedicated snapshot tables not used by these APIs |
| Lab `specimens` module | Laboratory-owned specimen workflow; do not treat as Surgery-owned persistence |

This reveals a checked-in application-versus-artifact discrepancy: named dedicated perioperative tables exist in the snapshot, while current module code writes corresponding note workflows through `clinical_notes`; the case and surgery-procedure APIs wrap generic request/procedure tables. Whether the live database follows the artifact, the API dependencies, or another deployed state remains unknown.

## 7. Migration provenance

**Live migration provenance unavailable.** No connection was established to inspect a migration ledger or deployed schema history. Existing repository audit/search evidence found no Surgery-specific migration in `database/migrations`; the checked-in 2026-10-01 schema artifact is not itself a migration. The repository does not provide enough evidence to name the creating migration for every requested physical object or prove that the artifact matches the migration history. Provenance for all live objects is therefore **unverified**, not inferred.

## 8. Record counts without patient identifiers

No live counts were queried. Counts for all Surgery, Anesthesia, specimen, request, procedure, note and theatre relations are **unknown**. Historical counts in the 2026-09-30 architecture report and counts in the local empty replay are not current live counts and are intentionally not substituted here. No patient identifiers or clinical content were accessed.

## 9. Permission/grant findings

No live permission or grant rows could be read. Live permissions, role grants, facility assignments and active-role state are **unknown**. Repository permission constants include namespaced `surgery_cases.*`, `surgery_procedures.*`, `operating_theatres.*`, `preop_assessments.*`, `postop_recoveries.*`, and anesthesia namespaces, alongside separate legacy `surgery.*` and `anesthesia.*` vocabulary. These constants do not establish that corresponding database catalog rows or role grants exist in the live environment.

## 10. Live vs checked-in schema mismatches

- **Live vs artifact:** unknown because live catalog access failed.
- **Artifact vs checked-in migration history:** not proven equivalent. The 2026-10-01 schema snapshot is not a migration, and the repository audit found no Surgery-specific migration chain that creates the dedicated Surgery/Anesthesia objects shown there.
- **Current source vs artifact:** repository evidence shows case/procedure wrappers use generic `service_requests`/`procedures`; theatre setup uses `locations`; pre-op, post-op and anesthesia APIs use `clinical_notes`, rather than the corresponding dedicated tables in the artifact. No live conclusion follows from this mismatch.
- **Historical audit counts vs current live:** not comparable; historical counts are excluded from this reconciliation.

## 11. Data and ownership risks

Because no current physical schema or counts were read, data presence, migration state and deployed ownership cannot be certified. Proceeding from the snapshot alone could duplicate or bypass existing records. Repository source already indicates overlapping write concepts through generic service-request, procedure and clinical-note routes. Preserve Admissions for admission/transfer, Clinical Records for note/signature/amendment semantics, Anesthesia for anesthesia documentation, Nursing for nursing care, Laboratory for specimen custody, Blood Bank for transfusion traceability, Pharmacy for medication workflows, ICU for ICU stays, Facilities for location master data, and Billing for charges. This is a source ownership recommendation, not a verified live deployment map.

## 12. Canonical persistence recommendation

Do not choose or migrate canonical storage based on this blocked reconciliation. Once live DDL and migration provenance are available, resolve whether dedicated perioperative tables are deployed and used, and whether they are authoritative or historical. Keep the source-level boundary intact pending that check: surgical request/case orchestration can build on the shared request model; performed procedures should reuse the shared procedure model; anesthesia and clinical note ownership must be resolved with their owners; Laboratory remains authoritative for specimen custody. Do not create shadow tables or backfill until existing live data and consumers are inventoried.

## 13. Is the live schema sufficiently understood for implementation?

**No.** No live database query completed. The existence of required tables, deployed migrations, existing records, permission rows/grants and current relationships is unverified.

## 14. Exact remaining blockers

1. The execution environment cannot open a TCP connection to the configured PostgreSQL pooler; Node surfaced `AggregateError` with nested `EACCES` before PostgreSQL handshake.
2. The current environment needs authorized network egress to `aws-0-eu-central-1.pooler.supabase.com:5432`, or an approved network environment that can reach the configured HMS database.
3. The connection must use an authorized read-only database role. If direct access cannot be provided, supply a current schema/catalog export, deployed migration ledger and aggregate-only counts/grant metadata without patient identifiers or clinical content.
4. Project environment classification (development versus production) and schema snapshot date must be confirmed when access is provided.

## 15. Recommended next step

Have an administrator provide network reachability for this read-only audit or run the reconciliation from an approved HMS-connected environment with a read-only database role. Then inspect catalogs, foreign keys, indexes, migration ledger, grants, aggregate record counts, organization/facility/department counts, and API-related tables in a transaction explicitly set read-only. Do not change schema or data. Re-run the live/artifact/migration/source comparison only after that access is confirmed.

## 16. Final status

**BLOCKED — LIVE DATABASE STILL UNAVAILABLE**
