# HMS Emergency/Triage Local Pre/Post Fingerprint Verification

**Final status: PASS**

## Target and fingerprints

- Target: local disposable `hms_baseline_replay` on `127.0.0.1/32:5433` (PostgreSQL 17.11; data directory `C:/pgsql/hms-replay-data`).
- Fingerprint queries ran in `BEGIN TRANSACTION READ ONLY` and ended with `ROLLBACK`.
- Pre-migration baseline fingerprint: `d8381c8f9f615e466bc91f2cae5ebfb99bab3dbab3f2027fee7451d9d665dd92` (MATCHED the approved baseline).
- Expected post-migration fingerprint: `d45d52a6bca845d3d763c01d86f5c9c49d1e3bdd84d474f8bbe9a3a6053faa42` (MATCHED the local result).
- Baseline replay SQL SHA-256: `DBACFF624428B4FC5500E00749CF803235D872711E2114D422843EA9414342D5`.
- Applied migration SHA-256: `4311642FDA31DD94B6B7B1EF499EE84E4EA35940EA5CCFA8B0D6CC8119C21A27`.

The baseline schema was reconstructed in the existing disposable database. Before reconstruction, the only table with rows was `hms.permissions` (6 rows); those rows were preserved exactly. All other HMS tables were empty. The Emergency/Triage migration update statements affected zero rows.

## Structural comparison

| Category | Reference | Post-migration | Added | Missing | Changed existing |
|---|---:|---:|---:|---:|---:|
| relations | 203 | 206 | 3 | 0 | 0 |
| columns | 3004 | 3070 | 66 | 0 | 2 |
| constraints | 1250 | 1308 | 58 | 0 | 0 |
| indexes | 518 | 536 | 18 | 0 | 0 |
| sequences | 3 | 3 | 0 | 0 | 0 |
| routines | 42 | 47 | 5 | 0 | 0 |
| triggers | 104 | 114 | 10 | 0 | 0 |
| views | 1 | 1 | 0 | 0 | 0 |
| materializedViews | 0 | 0 | 0 | 0 | 0 |
| policies | 0 | 0 | 0 | 0 | 0 |

All additions match the Emergency/Triage workflow migration. No unrelated changes were found. The only changed existing columns are `patients.first_name` and `patients.medical_record_number`, both changed from NOT NULL to nullable for provisional identity support. Full object-level names and definitions are in the JSON report.

## Scope record

- Supabase/production connections: **0**.
- Remote writes: **0**.
- Remote migrations: **0**.
- Remote migration ledger: **not accessed or created**.
- Migration runner and Emergency/Triage migration source files: **unchanged**.
- Synthetic patient or clinical records created: **none**.
