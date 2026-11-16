# HMS Schema Fingerprint Reconciliation — 2026-10-01

**Status: BLOCKED for reference/replay equivalence.** The reference capture has a reproducible repository-owned fingerprint. The existing disposable local replay does not match that captured HMS structure, so it is not accepted as a clean equivalent replay.

## Reconciliation

| Item | Value |
|---|---|
| Previous manifest digest | `0ef4cfd2debe55353f71227e95db2ae2516869b85baed5bb5b35857c48940b5c` |
| Why the previous digest cannot be reproduced | The Phase 4 verifier was temporary and its serializer was not retained. The Phase 3 decision record says the format was proposed and not yet calculated. |
| Canonicalizer | `hms-schema-fingerprint/v1` in `scripts/hms-schema-fingerprint.mjs` |
| Pinned capture SHA-256 | `462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8` |
| Recomputed reference SHA-256 | `d8381c8f9f615e466bc91f2cae5ebfb99bab3dbab3f2027fee7451d9d665dd92` |
| Local replay | `hms_baseline_replay`, PostgreSQL 17.11, loopback `127.0.0.1:5433`, verified in a read-only transaction |
| Recomputed local replay SHA-256 | `d45d52a6bca845d3d763c01d86f5c9c49d1e3bdd84d474f8bbe9a3a6053faa42` |
| Reference/replay match | **No** |

The baseline manifest’s reference digest was updated from the unreproducible value to the digest computed directly from the pinned reference capture. The manifest pins this reconciliation report by SHA-256. This records the reference capture fingerprint only; it does not approve or normalize the divergent local replay.

## Local Replay Differences

The local replay contains these three HMS tables absent from the capture: `emergency_action_requests`, `patient_identity_history`, and `triage_assessment_history`. The local schema has 66 additional columns, 58 additional constraints, 18 additional indexes, 5 additional routines, and 10 additional triggers. The existing `patients.medical_record_number` and `patients.first_name` columns are nullable in the local replay but `NOT NULL` in the capture. All matched constraints, indexes, routines, triggers and views otherwise canonicalize equally across PostgreSQL 17.6 capture metadata and PostgreSQL 17.11 replay metadata. These are schema catalog observations only; no application rows or clinical values were selected.

The canonicalizer normalizes PostgreSQL’s redundant check-expression parentheses, numeric arithmetic grouping, and text-array cast placement. Tests verify that equivalent deparser formatting produces the same digest while arithmetic grouping changes that affect meaning remain distinguishable. No attempt was made to rewrite the replay or suppress structural differences.

## Safety

- The capture file bytes and local database were not modified.
- Local fingerprint queries ran after `BEGIN TRANSACTION READ ONLY` and ended with `ROLLBACK`.
- No Supabase connection was made for this reconciliation.
- Remote writes: **0**; Supabase migrations: **0**; remote migration ledger creation: **false**.
- Emergency/Triage schema changes in this task: **false**.
