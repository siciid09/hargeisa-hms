# HMS Phase 4 — First Local Baseline Replay

**Result: PASS — the first local replay completed and matched the recorded reference catalog.** This result applies to the authorized disposable local target and this first replay only. No second replay or later phase was started.

## 1. Target Identity and Pre-Replay Gate

The explicitly authorized local target was `127.0.0.1:5433/hms_baseline_replay`, user `postgres`, with `sslmode=disable` limited to localhost.

| Check | Result |
|---|---|
| `pg_isready` | PASS — accepting connections; PostgreSQL client/server tools are 17.11 |
| `current_database()` | `hms_baseline_replay` |
| `current_user` | `postgres` |
| `inet_server_addr()` / port | `127.0.0.1` / `5433` |
| Server version | PostgreSQL 17.11 on x86_64-windows, compiled by msvc-19.44.35228, 64-bit |
| Configured server port | `5433` |
| Pre-replay HMS schema | Absent |
| Pre-replay HMS/public relations and routines | Zero |
| Pre-replay non-system custom schemas | Zero |

Identity and empty-target checks were completed against the exact local database before any replay. Supabase and all remote endpoints were excluded.

## 2. Source Verification and Static Inspection

Source: `tests/artifacts/hms-reference-2026-10-01-schema.sql`

- Size: 589,621 bytes
- SHA-256: `DBACFF624428B4FC5500E00749CF803235D872711E2114D422843EA9414342D5`
- Expected digest: matched
- The source was not modified.

Static inspection found one `CREATE SCHEMA hms`, 199 tables, 42 functions, 3 sequences, 1 view, 104 triggers, and 233 explicit index statements (174 non-unique and 59 unique). It contains no extension/type creation, owner changes, grants/revokes, COPY, or destructive schema statements. The single INSERT and single UPDATE token occurrence are inside stored routine bodies; they were not top-level statements and those routines were created, not invoked, during replay. No application rows or patient data were loaded. Qualified external schema references found by the scan were limited to `pg_catalog`.

The source defines both `hms.emergency_events` and `hms.triage_assessments`.

## 3. Replay Result

The schema file was applied once to the exact local target with `psql`, `ON_ERROR_STOP=1`, and `--single-transaction`.

- Exit code: `0`
- Transaction: committed successfully
- SQL errors: none
- Full log: [hms-reference-2026-10-01-replay.log](/D:/backup/web/hargeisa-hospital/tests/artifacts/hms-reference-2026-10-01-replay.log)
- Log size: 45,356 bytes; 1,684 lines
- Log SHA-256: `9E517E391FBB8E4717829BBA48831315320D2E8E47FCD8C2E23B2D994157F449`

The command targeted only `127.0.0.1:5433/hms_baseline_replay`; it contained no password:

```text
C:\pgsql\bin\psql.exe --no-psqlrc --no-password --set=ON_ERROR_STOP=1 --single-transaction --file=tests/artifacts/hms-reference-2026-10-01-schema.sql --dbname="host=127.0.0.1 port=5433 dbname=hms_baseline_replay user=postgres sslmode=disable"
```

An initial identity probe emitted this non-fatal warning because an extra positional connection string was supplied: `psql: warning: extra command-line argument "host=127.0.0.1 port=5433 dbname=hms_baseline_replay user=postgres sslmode=disable" ignored`. The corrected explicit-target identity check then passed before replay. The replay command above used the explicit connection string as the `--dbname` value and completed successfully.

## 4. Post-Replay Catalog Comparison

All post-replay inventory queries ran as read-only catalog reads inside a read-only transaction, followed by rollback. Counts match the 2026-09-30 Phase 1 reference capture.

| Object | Local replay | Reference | Match |
|---|---:|---:|---|
| Ordinary tables | 199 | 199 | Yes |
| Partitioned tables | 0 | 0 | Yes |
| Foreign tables | 0 | 0 | Yes |
| Columns (tables and view) | 3,004 | 3,004 | Yes |
| Primary keys | 199 | 199 | Yes |
| Foreign keys | 783 | 783 | Yes |
| Unique constraints | 86 | 86 | Yes |
| Check constraints | 182 | 182 | Yes |
| Total constraints | 1,250 | 1,250 | Yes |
| Catalog indexes | 518 | 518 | Yes |
| Sequences | 3 | 3 | Yes |
| Routines | 42 | 42 | Yes |
| Triggers | 104 | 104 | Yes |
| Views | 1 | 1 | Yes |
| Materialized views | 0 | 0 | Yes |
| RLS-enabled HMS tables | 0 | 0 | Yes |
| HMS policies | 0 | 0 | Yes |

The 233 explicit `CREATE INDEX` statements plus 285 primary-key/unique-constraint backing indexes account for the 518 catalog indexes.

### Emergency and Triage

| Relation | Columns | Constraints | Indexes | Triggers | RLS / policies |
|---|---:|---:|---:|---:|---|
| `hms.emergency_events` | 11 | 4 | 1 | 0 | disabled / 0 |
| `hms.triage_assessments` | 12 | 4 | 1 | 0 | disabled / 0 |

Both relations are present with the expected live-capture column counts and constraints. No Emergency/Triage-specific schema change was made beyond replaying their existing definitions from the approved reference schema file.

## 5. Canonical Fingerprint

No approved `hms-schema-fingerprint/v1` implementation was present, so a temporary local read-only verifier applied the proposed canonicalization to both the Phase 1 JSON capture and the replay catalog. It was removed after verification and did not modify application source.

- Fingerprint: `hms-schema-fingerprint/v1`
- SHA-256: `19899931dce0fe2e2620c34a1e42db35a9fe4b5701217b2e2d74caae824ded81`
- Replay/reference result: **MATCH**
- All compared sections matched: schema, relations, columns, constraints, indexes, sequences, views, routines, triggers, and policies.

The reference fingerprint was derived during this replay from the recorded Phase 1 catalog JSON using the same canonicalization; it was not a previously recorded or approved fingerprint. The canonical form uses stable object ordering and keys and normalized catalog-deparsed SQL. Environment-specific ownership/ACLs, OIDs, timestamps, planner estimates, and sequence current values are excluded. The PostgreSQL 17.6/17.11 deparser difference in the view's text-array casts was normalized as equivalent SQL before comparison.

## 6. Historical Migration Check

All 24 migration files exist locally and their SHA-256 hashes match the Phase 3 decision-record manifest: **24/24 matched; 0 mismatches**. None of these migrations was executed. The September 27 backup was not used.

## 7. Safety and Scope Record

- Local disposable target: one schema replay transaction committed; subsequent verification was read-only and rolled back.
- Operational/application rows loaded: none; patient data queried: none.
- Supabase connections, SQL, and writes: 0.
- Historical migrations executed: 0.
- Source schema file modified: no.
- Application source, migration files, UI, navigation, or Emergency/Triage workflow modified: no.
- Temporary fingerprint verifier: removed after use.
- Files created/updated for this run: this Markdown report, its JSON companion, and the full replay log.
- Tests and a second replay: not run.

## Final Gate

**PASS — FIRST LOCAL HMS BASELINE REPLAY AND REFERENCE CATALOG/FINGERPRINT MATCH.** The authorized first replay succeeded on the empty disposable local target and matched the recorded Phase 1 catalog under the documented fingerprint method. This does not claim a second deterministic replay, production adoption, or completion of a later phase.
