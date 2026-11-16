# HMS Read-Only Transaction Preflight

**Result: READ-ONLY TRANSACTION PREFLIGHT: PASS**

**Captured:** 2026-09-30 15:41 UTC  
**Scope:** Connection identity and read-only transaction behavior only. This is not a full schema capture.

## A. Connection Result

- Environment variable: `DATABASE_URL` (value withheld)
- PostgreSQL connection: **PASS**
- Database: `postgres`
- User: `postgres`
- Server address: `2a05:d014:700:dc02:8279:1622:a29d:c903/128`
- Server port: `5432`
- PostgreSQL version: `PostgreSQL 17.6 on x86_64-pc-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit`
- Current schema: `public`

## B. TLS Result

**PASS.** Used the existing bundled CA with `rejectUnauthorized: true`; the TLS socket reported certificate authorization successful. No TLS setting was weakened.

## C. Identity Result

**PASS.** The configured project-ref guard matched `urcwaqwiqsoiomqovxrf`. The SQL identity check returned database `postgres` and user `postgres`, with the server address and port listed above. The connection string and username were not printed.

## D. `BEGIN READ ONLY` Result

**PASS.** `BEGIN READ ONLY;` succeeded.

## E. `SHOW transaction_read_only` Inside Transaction

Returned:

```text
on
```

## F. Catalog-Read Result

Both harmless reads succeeded inside the same read-only transaction:

- `SELECT current_schema();` returned `public`.
- `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'hms';` returned `200` entries.

No application table rows or patient data were read. No full schema inventory was captured.

## G. `ROLLBACK` Result

**PASS.** `ROLLBACK;` completed successfully.

## H. Persistent Setting Check

After rollback, `SHOW transaction_read_only;` returned `off`, matching the session’s original state. No `SET`, `ALTER ROLE`, `ALTER DATABASE`, or persistent configuration operation was issued. No persistent setting was changed.

## I. Data / Schema Modification Check

No data or schema was modified. The session executed seven statements total: one identity `SELECT`, `BEGIN READ ONLY`, `SHOW`, two catalog `SELECT`s, `ROLLBACK`, and a final `SHOW`. No migration, DDL, DML, grant, or revoke was executed.

## J. Can Phase 1 Schema Capture Safely Proceed Using `BEGIN READ ONLY`?

**YES.** This preflight shows that a read-only transaction can query PostgreSQL catalogs on the verified project with strict TLS, then roll back without changing the session’s original setting. The full schema capture has not been performed; it must use the same identity checks and `BEGIN READ ONLY` guard and stop if that guard fails.

**READ-ONLY TRANSACTION PREFLIGHT: PASS**
