# Surgery — Database Connectivity Diagnostic

**Date:** 2026-10-04 (Africa/Nairobi)  
**Final status:** **CONNECTIVITY_BLOCKED**

## Result

- **Environment:** Windows PowerShell workspace `D:\backup\web\hargeisa-hospital`; diagnostic run with Node.js `v24.21.0` against configuration in `.env.local`.
- **`DATABASE_URL`:** Present. Its value and credentials were not printed.
- **Hostname:** `aws-0-eu-central-1.pooler.supabase.com`
- **Port:** `5432`
- **DNS:** Resolved successfully. Returned IPv4 records: `52.59.152.35`, `18.198.145.223`, and `18.198.30.239`.
- **TCP:** Connection attempt failed with `EACCES`. The socket error's message field was empty; no credentials or connection string were included in diagnostic output.
- **TLS:** Not reached because TCP did not connect.
- **PostgreSQL connection/authentication:** Not reached. No PostgreSQL startup/authentication handshake occurred.
- **SQL/query stage:** Not reached; no SQL was run.

## Diagnosis

DNS is working. The failure occurs while opening the TCP connection, before TLS or PostgreSQL authentication. The likely cause is a network-egress/socket permission restriction in the current execution environment. This result does not indicate whether the database credentials or PostgreSQL permissions are valid.

To proceed, allow outbound TCP from this environment to `aws-0-eu-central-1.pooler.supabase.com:5432`, or run the same read-only connectivity/reconciliation task from an approved environment with that network route. No credential change is indicated by this diagnostic.

**The Surgery live-schema reconciliation cannot proceed from this environment.** No application, configuration, database, or production data was changed.

**CONNECTIVITY_BLOCKED**
