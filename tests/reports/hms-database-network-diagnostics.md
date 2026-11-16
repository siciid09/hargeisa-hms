# HMS Database Network Diagnostics

**Scope:** Local configuration and DNS/TCP diagnostics only. No PostgreSQL protocol, TLS, or authentication was attempted. No database connection was established and no SQL was executed.

**Captured:** 2026-09-30 15:26 UTC  
**Project:** `D:\backup\web\hargeisa-hospital`

## A. Environment

- Windows PowerShell execution environment.
- Node.js `v24.21.0`.
- Read `DATABASE_URL` from the current process environment or `.env.local` in memory. The value, username, password, and query parameters were not printed or saved.
- No configuration, source, network, proxy, firewall, or database settings were changed.

## B. Database Hostname / Port

| Field | Value |
|---|---|
| Protocol | `postgresql` |
| Hostname | `aws-0-eu-central-1.pooler.supabase.com` |
| Port | `5432` |

## C. DNS Result

- `Resolve-DnsName` succeeded and returned three IPv4 addresses: `18.198.145.223`, `52.59.152.35`, and `18.198.30.239`.
- Node.js `dns.lookup` also returned the same three IPv4 addresses.
- Neither resolver returned an IPv6 address.
- `nslookup` did not complete: it reported `DNS request timed out.` repeatedly while querying the configured DNS server `10.43.254.12` (reported as `Unknown`).

**Interpretation:** Hostname resolution is available through the Windows/Node resolver paths used by the successful calls, but the direct `nslookup` request to the configured resolver timed out. DNS is therefore not wholly unavailable; resolver-path behavior differs.

## D. TCP Connectivity Result

- `Test-NetConnection` to the exact hostname and port returned `TcpTestSucceeded: False` and selected remote address `18.198.145.223`.
- Its `SourceAddress` and `InterfaceAlias` fields were empty.
- Node.js TCP socket attempts to the hostname and each resolved address failed before a TCP connection was established.
- No PostgreSQL protocol bytes, TLS handshake, credentials, or SQL were sent.

## E. IPv4 / IPv6 Result

- IPv4: three addresses resolved; each individual Node socket attempt failed with `EACCES`.
- IPv6: no address was returned by either successful resolver result, so no IPv6 socket attempt was applicable.

## F. Node Socket Result

- Hostname attempt: `AggregateError`, code `EACCES`; Node did not provide an outer message.
- `18.198.145.223:5432`: `connect EACCES 18.198.145.223:5432`
- `52.59.152.35:5432`: `connect EACCES 52.59.152.35:5432`
- `18.198.30.239:5432`: `connect EACCES 18.198.30.239:5432`

These errors indicate that the socket connect operation was denied locally for every resolved address. They do not establish a PostgreSQL, TLS, authentication, or Supabase service failure.

## G. Proxy / Network Observations

- Proxy environment variables (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and lowercase variants) were not set. No values were emitted.
- WinHTTP reports: `Direct access (no proxy server).`
- Current-user Internet Settings report proxy disabled and no automatic configuration URL.
- `Get-NetFirewallProfile` could not be read: exact PowerShell error was `Access denied`.
- No proxy or firewall setting was changed. The firewall’s effective outbound policy and any applicable per-process rules remain unknown.

## H. Exact Errors

- DNS direct query: `DNS request timed out.`
- Node hostname TCP attempt: `AggregateError` / `EACCES`.
- Node individual TCP attempts: `connect EACCES 18.198.145.223:5432`; `connect EACCES 52.59.152.35:5432`; `connect EACCES 18.198.30.239:5432`.
- `Test-NetConnection`: completed with `TcpTestSucceeded: False` (no TCP connection established).
- Windows firewall profile inspection: `Access denied`.

## I. Most Likely Failure Layer

**Most likely: execution sandbox restriction / local socket permission.** DNS returned usable addresses, but Node received `EACCES` for TCP socket creation/connect to each address. The available diagnostics cannot distinguish a Codex execution restriction from another local OS policy. A firewall or network-path issue also cannot be fully ruled out because firewall policy inspection was denied and `Test-NetConnection` only reported failure. The proxy checks found no configured proxy.

DNS is not the leading explanation for the TCP failure because both `Resolve-DnsName` and Node lookup resolved the hostname. The `nslookup` timeout is a separate resolver-path observation.

## J. Can Phase 1 Gate 1 Be Retried From This Environment?

**Not successfully from this execution context as currently configured.** The DNS lookup can return addresses, but the TCP socket operation is denied before PostgreSQL, TLS, or authentication can be reached. Do not infer that the database service is broken.

**Exact next action:** Run the same hostname/DNS/TCP-only diagnostics from an approved interactive PowerShell environment that permits outbound TCP, without changing credentials, certificates, TLS verification, proxy, firewall, Supabase, or application settings. Retry the read-only schema capture only after the TCP diagnostic succeeds and the main-project identity can be verified.

## Safety Record

- PostgreSQL authentication attempted: No
- TLS attempted: No
- SQL executed: No
- Database writes/migrations/resets/restores: None
- Files changed: only this diagnostic report was created
- Secrets or patient information printed: None

**Conclusion: FAIL — TCP access to the configured host/port is denied in this execution context. DNS resolution partially succeeds; the likely blocker is a local socket/execution restriction, while the exact enforcing layer remains unverified.**
