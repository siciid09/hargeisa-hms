# HMS Phase 3 Human Approval Checklist

**Status: PHASE 3 HUMAN APPROVAL COMPLETE - PHASE 4 EXECUTION NOT STARTED**  
Checkpoint date: 2026-09-30, as specified by the Phase 3 decision record.  
Purpose: record explicit decisions only. Approvals were supplied by the project owner and recorded on 2026-10-01. Phase 4 is eligible to begin its own safety gate, but execution has not started and this checklist does not authorize production writes, an unverified target, baseline creation/replay, or migration execution.

## Approval Summary

| ID | Decision | Proposed Value | Approval |
|---|---|---|---|
| D1 | Schema boundary | `hms` | APPROVED |
| D2 | Managed schemas | Provider-managed | APPROVED |
| D3 | Extensions | Platform-provisioned | APPROVED |
| D4 | Roles/grants | Logical application-grant allowlist | APPROVED |
| D5 | RBAC seeds | Approved deterministic catalogs/templates only | APPROVED |
| D6 | Tenant assignments | No production assignments | APPROVED |
| D7 | RLS | Preserve disabled state | APPROVED |
| D8 | Baseline cutoff | 2026-09-30 reference capture | APPROVED |
| D9 | Historical migrations | Preserve unchanged | APPROVED |
| D10 | Ledger | HMS-owned migration ledger table | APPROVED |
| D11 | Version/checksum | Monotonic versions + deterministic order + SHA-256 | APPROVED |
| D12 | Disposable DB | New isolated target | APPROVED |
| D13 | Production gate | Strict verification + independent review | APPROVED |
| D14 | Emergency/Triage | Existing definitions unchanged | STANDARDIZED |
| D15 | Seed data | Approved non-sensitive seeds only | APPROVED |
| D16 | Recovery | Forward/compensating changes + verified recovery | APPROVED |
| D17 | Approval authority | Mubarik / project owner | APPROVED |

## Decisions Requiring Human Approval

### D1 — Canonical application schema boundary

**Recommended decision:** Set the candidate HMS application baseline boundary to the `hms` schema. Do not automatically include `public`; any named application-owned public objects require inventory and separate scope approval.

**Reason:** The recorded live capture inventories `hms`; it does not inventory public objects. The historical backup spans multiple schemas, so it does not establish which public objects belong in the application baseline.

**Approving this means:** The approved application DDL scope is `hms`, subject to identifying and separately approving any required public objects before implementation.

**It does NOT mean:** Public objects are absent; public objects may be discarded; a wider project dump may be replayed; or a baseline may now be created or replayed.

**Risk:** Required public objects could be omitted, or provider/application objects could be replayed under the wrong ownership boundary.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D2 — Supabase-managed schemas

**Recommended decision:** Keep Supabase-managed schemas and state provider/platform managed. Do not blindly replay managed provider DDL; use the HMS application scope as the candidate baseline.

**Reason:** The historical dump includes provider-related schemas, while the complete current provider-managed state and replay boundary were not captured or approved.

**Approving this means:** Provider/platform provisioning is the ownership boundary for managed schemas and prerequisites, subject to the approved baseline scope.

**It does NOT mean:** Any managed schema is currently inventoried, copied, modified, or provisioned by this checklist; it does not authorize replaying provider DDL.

**Risk:** Replaying managed objects could conflict with Supabase provisioning or leave required provider prerequisites incomplete.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D3 — Extension provisioning

**Recommended decision:** Have the platform/provider provision required extensions. Do not blindly issue `CREATE EXTENSION` from the HMS baseline.

**Reason:** Five extension names and versions were recorded, but ownership and provisioning authority remain undecided.

**Approving this means:** Treat required extensions as platform-provisioned prerequisites, with versions and availability checked for a future approved replay.

**It does NOT mean:** Install or update an extension now, authorize extension DDL in the baseline, or approve a specific provider configuration change.

**Risk:** An extension could require unavailable privileges, conflict with provider management, or be missing from a replay target.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D4 — PostgreSQL roles and grants

**Recommended decision:** Keep global PostgreSQL roles platform-owned. Define a separate, explicitly approved logical application-grant allowlist. Never replay production role/password dumps.

**Reason:** The captured privileges and historical dump use different scopes and representations; the exact application grant set is not established.

**Approving this means:** Use platform ownership for global roles and require a reviewed logical allowlist for application grants in a future implementation plan.

**It does NOT mean:** Create roles, apply grants, export passwords, or replay production role/ACL dumps.

**Risk:** An incorrect grant boundary could cause excessive access, lockout, privilege escalation, or environment-specific ownership failures.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D5 — Deterministic HMS RBAC seeds

**Recommended decision:** Seed only explicitly approved deterministic HMS permission catalogs and/or global templates.

**Reason:** Existing migrations contain permission and role inserts, but the live capture is schema-only and does not establish canonical RBAC row contents.

**Approving this means:** Future seed files may contain only the specific deterministic catalog/template rows separately identified and approved.

**It does NOT mean:** Copy production RBAC rows, seed tenant assignments, or insert any permissions or roles now.

**Risk:** Unreviewed seed rows could grant unintended privileges or create authorization differences between environments.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D6 — Organization and user role assignments

**Recommended decision:** Do not seed production organization or user-role assignments. Synthetic test assignments may be used only when separately approved.

**Reason:** Tenant and user assignments are environment-specific, and their live row contents were not captured as baseline evidence.

**Approving this means:** Exclude production assignments from baseline/replay inputs and require separate authorization for synthetic test assignments.

**It does NOT mean:** Create, copy, or change any organization/user assignment, including test assignments.

**Risk:** Copied or mis-scoped assignments could expose one organization’s data or functions to another organization’s users.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D7 — RLS target

**Recommended decision:** Preserve the captured HMS RLS-disabled state and create no RLS policies. The project owner explicitly approved preserving this target; no database security setting was changed.

**Reason:** The 2026-09-30 capture recorded zero RLS-enabled HMS tables and zero policies; the Phase 3 record says the formal security approval is still pending.

**Approving this means:** A future baseline proposal may represent the captured disabled state only after the required security approval.

**It does NOT mean:** The disabled state is certified secure, that application-layer isolation has been re-audited here, or that RLS state or policies may be changed now.

**Risk:** An unreviewed security posture could be formalized as canonical or a later policy change could disrupt access.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D8 — Baseline cutoff

**Approved decision:** Candidate cutoff is the 2026-09-30 reference capture at `2026-09-30T15:56:27.050Z`, SHA-256 `462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8`.

**Reason:** This is the recorded capture identity and digest available to the Phase 3 plan. The capture describes that time and does not establish later database state.

**Approving this means:** Select that capture as the candidate reference cutoff for future baseline planning.

**It does NOT mean:** Claim the cutoff is approved before an explicit decision, assert the database has not changed since capture, or authorize baseline creation/adoption.

**Risk:** An outdated or incorrect cutoff could omit later objects or duplicate changes across the baseline boundary.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D9 — Treatment of the 24 historical migrations

**Recommended decision:** Preserve all 24 existing migration files byte-for-byte as historical forward deltas. Do not replay them as a bootstrap and do not mark them applied merely because their objects exist.

**Reason:** The files extend a pre-existing schema rather than bootstrapping it. Their individual deployment/applied history is unverified.

**Approving this means:** Treat the existing files as preserved historical evidence and require a separately approved adoption policy before future migration work.

**It does NOT mean:** Modify, replay, execute, or mark any historical migration applied; nor does it establish which files ran in any environment.

**Risk:** Replaying a delta twice or falsely recording historical application could cause schema/data errors and unreliable migration history.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D10 — Migration/adoption ledger location

**Approved decision:** HMS-owned migration ledger table. Its design must be reviewed before implementation; no ledger is created during this task.

**Reason:** No runner or ledger was found, and ledger ownership affects privileges, locking, adoption, and fingerprint scope. The project owner selected the HMS-owned table option.

**Approving this means:** Select and record one documented ledger ownership/location option, including the approved existing tool only if one is identified.

**It does NOT mean:** Create or configure a ledger, grant access, adopt a database, or imply that one option has already been chosen.

**Selected option:** HMS-owned migration ledger table.

**Risk:** An unowned or inaccessible ledger could lose migration state, permit concurrent runs, or put control with the wrong principal.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.** — an explicit option selection is required.

**Recorded decision:** APPROVED - selected option: HMS-owned migration ledger table; authority: Mubarik / project owner.

### D11 — Version and checksum policy

**Recommended decision:** Use monotonic migration versions, deterministic ordering, SHA-256 of exact committed migration bytes, immutable applied checksums, and block execution on checksum mismatch.

**Reason:** No migration runner or version policy exists; deterministic order and exact-byte checksums make changes auditable and detect altered applied files.

**Approving this means:** Adopt these as candidate requirements for a future reviewed runner and migration process.

**It does NOT mean:** Implement a runner, create a ledger, change historical files, or execute any migration.

**Risk:** Unclear ordering or mutable migration contents could cause environments to diverge without detection.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D12 — Disposable replay environment

**Approved policy:** Use a brand-new isolated disposable PostgreSQL/Supabase environment. Do not reuse project `kncrcyvzyqyzgcsdaoeh`.

**Reason:** No current full-schema disposable target is authorized; the existing test fixture is partial and does not prove safe full-schema replay.

**Approving this means:** Require selection and verification of a separate non-production target before any future replay plan is executed.

**It does NOT mean:** Provision, connect to, reset, or write to a target now; it does not authorize reuse of the prohibited project.

**Risk:** An incorrect target or reset boundary could destroy operational data or affect production.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D13 — Production verification gate

**Recommended decision:** Require strict-TLS identity verification, a read-only schema/seed fingerprint, independent database/platform review, and explicit approval before any adoption.

**Reason:** The prior read-only capture succeeded, but the future production verification/adoption policy remains undecided.

**Approving this means:** Require these verification and review controls as prerequisites to a separately authorized adoption operation.

**It does NOT mean:** Connect to or change production now, generate a new fingerprint, or adopt the baseline.

**Risk:** Adoption without reliable identity, drift checks, and independent review could formalize the wrong schema or state.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D14 — Emergency/Triage representation

**Recommended decision:** Represent the existing Emergency/Triage table definitions once and unchanged in any separately approved HMS baseline. Do not add a separate invented historical migration or redesign the workflow.

**Reason:** Both tables exist in the recorded live capture and historical backup with matching compared column properties and constraints; none of the 24 migrations creates or alters them. Their original provenance remains unknown.

**This standardization means:** Preserve only the existing definitions once and unchanged if a baseline is separately approved.

**It does NOT mean:** Approve the baseline, workflow redesign, migration, permissions, UI, navigation, or any Emergency/Triage implementation.

**Risk:** Treating this narrow standardization as workflow approval could change clinical behavior or fabricate migration history.

**Approval status: STANDARDIZED — no approval required for this narrow treatment.**

### D15 — Seed data

**Recommended decision:** Exclude operational/production data. Permit only separately reviewed and approved non-sensitive deterministic reference seeds. Never restore production `data.sql` into the baseline or replay environment.

**Reason:** The backup data file contains 214 COPY sections whose row contents were not inspected or classified.

**Approving this means:** Set the boundary that future seed content must be non-sensitive, deterministic, separately reviewed, and explicitly approved.

**It does NOT mean:** Inspect or restore `data.sql`, include production rows, or create seed files now.

**Risk:** Unclassified rows could expose sensitive data or make replays non-deterministic.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D16 — Rollback and recovery standard

**Recommended decision:** Keep the baseline immutable; prefer forward/compensating migrations; require explicit approval for destructive changes; use verified snapshot/PITR recovery to a separate target where available.

**Reason:** No full replay or restore has been proven and no recovery policy is approved.

**Approving this means:** Use the stated recovery principles as requirements for a future reviewed migration/replay process.

**It does NOT mean:** Execute a restore, destructive change, rollback, or migration now, or claim PITR/recovery has been tested.

**Risk:** An untested or destructive rollback could cause irreversible clinical or operational data loss.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED by Mubarik / project owner.

### D17 — Approval authority

**Recommended decision:** Explicitly identify the authorized database/platform and application/security approvers under the project’s governance. Do not infer or invent a person or team.

**Reason:** No named approval authority or approval record was found in the reviewed Phase 3 evidence.

**Approving this means:** Name or identify the governing authority and the roles required to approve baseline scope and adoption.

**It does NOT mean:** Assign approval to an unnamed or assumed person/team, approve the other decisions, or authorize Phase 4 by itself.

**Risk:** Baseline or production adoption could be authorized without accountable or appropriate review.

**Approval authority:** Mubarik / project owner.

**Approval status: APPROVED - recorded 2026-10-01; authority: Mubarik / project owner.**

**Recorded decision:** APPROVED - authority: Mubarik / project owner.

## D18 — Capture byte-size discrepancy

**Current evidence:**

- Current measurement: `6,446,770` bytes
- Prior measurement: `6,446,510` bytes
- SHA-256: `462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8`
- Status: **UNRESOLVED**

The matching SHA-256 indicates the content digest is consistent, but the provenance of the differing byte-size measurement is not established by the current evidence. Do not guess the cause or change historical metadata.

## Recorded Human Approval

The project owner explicitly approved D1-D13 and D15-D17. The recorded authority is **Mubarik / project owner**. D10 is specifically approved as an **HMS-owned migration ledger table**; its design must be reviewed before later implementation. D14 remains **STANDARDIZED** and needs no approval for the narrow unchanged-definition treatment.

D18 is **DEFERRED_DOCUMENTED_LIMITATION**, not resolved. The matching SHA-256 is the artifact identity; provenance of the differing byte-size measurements remains unknown.

Phase 3 human approval is **COMPLETE**. Phase 4 is **ELIGIBLE TO BEGIN ITS SAFETY GATE**, but execution is **NOT STARTED**. This approval does not authorize production writes, an unverified target, baseline creation/replay, or migration execution.

## Safety Assertions

| Counter / assertion | Value |
|---|---:|
| database_connections | 0 |
| sql_executions | 0 |
| database_writes | 0 |
| migrations_executed | 0 |
| baseline_created | false |
| baseline_replayed | false |
| source_changes | 0 |
| migration_changes | 0 |
| emergency_triage_changes | 0 |
| ui_changes | 0 |
| navigation_changes | 0 |

## Phase 3 Gate Result

- Phase 3 human approval: **COMPLETE**.
- Phase 4: **ELIGIBLE TO BEGIN ITS SAFETY GATE**.
- Phase 4 execution: **NOT STARTED**.
- D18: **DOCUMENTED LIMITATION**.
