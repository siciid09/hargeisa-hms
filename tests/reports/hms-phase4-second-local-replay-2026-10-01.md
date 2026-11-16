# HMS Phase 4 — Second Local Baseline Replay

**Final result: PASS_WITH_DOCUMENTED_DISCREPANCIES.** The second replay’s current HMS catalog matches the 2026-09-30 reference under a read-only `hms-schema-fingerprint/v1` comparison, and the matching catalog sections also match the first replay’s recorded result. No replay or reset was repeated during verification.

The report was initially blocked because PostgreSQL stopped accepting connections after replay. The local target later became available, and the following verification resumes that same second replay.

## 1. Target Identity and Read-Only Guard

Verified over the explicitly authorized localhost connection only:

| Check | Result |
|---|---|
| Database / user | `hms_baseline_replay` / `postgres` |
| Server address / port | `127.0.0.1` / `5433` |
| PostgreSQL | 17.11 (`server_version_num=170011`) |
| `BEGIN READ ONLY` | Passed |
| `SHOW transaction_read_only` | `on` |
| `ROLLBACK` | Passed |
| Information-schema HMS tables | 200 (199 tables + 1 view) |

No `DATABASE_URL` was read, and no Supabase connection was made.

## 2. Second Replay History

The previous run dropped/recreated only `hms_baseline_replay`, verified it empty, then replayed the source once. The replay returned exit code 0. Its log is byte-for-byte identical to the first replay log (45,356 bytes; SHA-256 `9E517E391FBB8E4717829BBA48831315320D2E8E47FCD8C2E23B2D994157F449`).

The post-replay verification in this update queried only PostgreSQL catalogs inside a read-only transaction. No schema file was replayed again, and the database was not reset.

## 3. Reference and First-Replay Comparison

The complete local catalog sections compared equal to the Phase 1 reference after the documented SQL normalization. The earlier verification query confirmed equality for relations, columns, constraints, indexes, sequences, routines, and policies. A focused follow-up confirmed the view definition and trigger definitions/enabled state also match.

| Object | Second replay | 2026-09-30 reference | Result |
|---|---:|---:|---|
| Ordinary tables | 199 | 199 | Match |
| Columns | 3,004 | 3,004 | Match |
| Primary keys | 199 | 199 | Match |
| Foreign keys | 783 | 783 | Match |
| Unique constraints | 86 | 86 | Match |
| Check constraints | 182 | 182 | Match |
| Total constraints | 1,250 | 1,250 | Match |
| Indexes | 518 | 518 | Match |
| Sequences | 3 | 3 | Match |
| Routines | 42 | 42 | Match |
| Triggers | 104 | 104 | Match |
| Views | 1 | 1 | Match |
| RLS-enabled tables | 0 | 0 | Match |
| Policies | 0 | 0 | Match |

The first replay report records the same counts and says all fingerprint sections matched the Phase 1 reference. The second replay’s catalog sections match that reference, so the first and second replay structures match by section comparison. Their `psql` replay logs also match byte-for-byte.

### Emergency and Triage

| Relation | Columns | Constraints | Indexes | Triggers | RLS / policies |
|---|---:|---:|---:|---:|---|
| `hms.emergency_events` | 11 | 4 | 1 | 0 | disabled / 0 |
| `hms.triage_assessments` | 12 | 4 | 1 | 0 | disabled / 0 |

Both were present in the second replay. These are catalog reads only; neither table was altered after replay.

## 4. Fingerprint Result and Audit Caveats

A read-only verifier compared the reference capture and current local catalog using stable object ordering, canonical JSON keys, SQL whitespace normalization, and the same fingerprint sections: relations, columns, constraints, indexes, sequences, views, routines, triggers, and policies. Ownership, ACLs, planner estimates, OIDs, parent-constraint OIDs, and sequence current values were excluded. PostgreSQL 17.6/17.11 text-array cast placement in the view was normalized as equivalent.

- Recomputed reference fingerprint: `0ef4cfd2debe55353f71227e95db2ae2516869b85baed5bb5b35857c48940b5c`
- Recomputed second-replay fingerprint: `0ef4cfd2debe55353f71227e95db2ae2516869b85baed5bb5b35857c48940b5c`
- Recomputed reference/second result: **MATCH**
- First report’s recorded fingerprint: `19899931dce0fe2e2620c34a1e42db35a9fe4b5701217b2e2d74caae824ded81`

The new reference and second-run hashes match each other. The earlier temporary fingerprint verifier was removed after the first replay, so its exact byte-serialization implementation was not available to reproduce the earlier aggregate digest. The different aggregate digest is therefore documented as a verifier-serialization discrepancy; the object-section comparison itself matches.

One redundant trigger summary in the Phase 1 JSON is internally inconsistent: for `hms.purchase_order_items.procurement_purchase_order_item_totals`, the stored `orientation`/`timing` fields say `STATEMENT`/`BEFORE`, while the captured trigger definition says `FOR EACH ROW`/`AFTER`. The current trigger definition matches the captured definition. The fingerprint comparison uses the authoritative trigger definition and enabled state, and excludes those contradictory redundant summary fields. This is a reference-artifact metadata issue, not a local schema difference.

## 5. Historical Migration Hashes

All 24 migration hashes match the approved Phase 3 manifest: **24/24 matched; 0 mismatches**. None was executed.

## 6. Safety Record

- Supabase connections / SQL / writes: `0 / 0 / 0`.
- `DATABASE_URL` read: no.
- Second schema replay or reset during this verification: no.
- Historical migrations executed: 0.
- Local verification queries: read-only transaction, rolled back successfully.
- Application/source files, migrations, UI, and navigation modified: no.
- Emergency/Triage post-replay modifications: none.
- Patient or application data queried/imported: none.
- Temporary verifier: removed after use.
- Report updated: this Markdown file and its JSON companion.

## Final Status

**PASS_WITH_DOCUMENTED_DISCREPANCIES.** The second replay’s catalog and recomputed fingerprint match the Phase 1 reference; its structural sections match the first replay result. The prior aggregate fingerprint digest cannot be reproduced exactly because its temporary serializer was not retained, and one redundant trigger-summary field pair in the reference capture conflicts with the trigger definition. No unresolved schema difference was found.
