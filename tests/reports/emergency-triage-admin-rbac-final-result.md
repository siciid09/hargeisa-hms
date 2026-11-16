# Emergency & Triage Administrator RBAC Fix

**Date:** 2026-10-01  
**Result:** **PASS WITH LIMITATION**

## Summary

The Hargeisa `Administrator` role was missing all eight existing Emergency and Triage permission assignments. The canonical permission rows already existed, and the application controllers already use those permission families. An additive, idempotent RBAC migration granted the eight permissions to active roles matching the established `admin` / `Administrator` convention. The migration was applied and its postflight checks passed.

The currently signed-in browser account could not be independently mapped to the Administrator role because no safe session token or authenticated browser context was available. The exact authenticated Administrator request and authenticated Emergency workspace behavior therefore remain **NOT VERIFIED**.

## Read-only preflight

- Verified the database and Supabase URL identify the existing HMS project `urcwaqwiqsoiomqovxrf`; the project was not switched.
- Connected using the configured trusted CA with client certificate and hostname verification enabled. No credentials or connection strings were logged.
- Database identity: `postgres` database, `postgres` user, PostgreSQL 17.6.
- Enumerated all three organizations: Hargeisa Group Hospital, Test Hospital, and Test Hospital B.
- Hargeisa Administrator role: ID `0a031422-aa1e-46da-9fbd-24595c5c685e`, code `admin`, name `Administrator`, active; four active user-role assignments existed before the migration. User-role assignments were not changed.
- The eight canonical permission catalog entries existed before the migration. Hargeisa Administrator had 0/8; Test Hospital B's separate `b-admin` / `Org B Administrator` role already had 8/8. No matching Administrator role was found for Test Hospital.
- No duplicate role-permission pairs were found before the migration.
- The authenticated account in the user's browser could not be correlated to the role assignment: **NOT VERIFIED**.

## Permissions and database result

| Permission | Catalog ID | Hargeisa Administrator before | After |
|---|---|---:|---:|
| `emergency_events.read` | `8ed076b9-f5b7-4097-a46e-69a6777451ab` | Missing | Assigned |
| `emergency_events.create` | `9a56bbe8-41f2-4e57-b157-42c0060e39e9` | Missing | Assigned |
| `emergency_events.update` | `601ff4de-cdae-4b3e-801a-b13bef0e8e52` | Missing | Assigned |
| `emergency_events.delete` | `567b9895-4ab6-4544-bb1c-0a02cd14c848` | Missing | Assigned |
| `triage_assessments.read` | `f5f53254-074b-48cd-a575-0354f8f53a04` | Missing | Assigned |
| `triage_assessments.create` | `da6dbcdd-3d32-490b-9626-547da7f1eddd` | Missing | Assigned |
| `triage_assessments.update` | `682c1a44-a784-444e-9341-da6c11080838` | Missing | Assigned |
| `triage_assessments.delete` | `998c881c-bb2e-4529-a03c-7cf9d102780b` | Missing | Assigned |

**New assignments:** 8, all on the Hargeisa active Administrator role.  
**Postflight:** all eight exist, duplicate role-permission groups remain zero, and the complete role-permission delta matched only the reviewed Administrator grants. Test Hospital B's prior eight grants remained unchanged. The migration also verified that the full `user_roles` fingerprint did not change.

## Implementation

- Added and applied [`20261001_emergency_triage_admin_rbac.sql`](../../database/migrations/20261001_emergency_triage_admin_rbac.sql). It resolves roles and permissions by canonical codes/names, inserts only missing pairs, and aborts if the catalog is inconsistent, duplicates exist, unrelated grants change, or user-role assignments change.
- Added [`emergency-triage-admin-rbac-migration.test.mjs`](../../tests/emergency-triage-admin-rbac-migration.test.mjs) for canonical permission usage and migration safety checks.
- `PERMISSIONS.TRIAGE` already used `triage_assessments.*` in source, including `DELETE`; no source permission constant change was necessary.
- Emergency/Triage workflow/controller code, schema, navigation, RLS, user-role assignments, clinical data, and other organizations' role assignments were not modified.
- Physical clinical deletion remains rejected by the existing workflow; assigning the catalog's delete permissions did not add delete handlers or weaken finalized-record protections.

## Verification

| Check | Result | Evidence / limitation |
|---|---|---|
| Read-only target identity and TLS | PASS | Existing HMS project ref verified; strict CA and hostname checks enabled. |
| Administrator has all eight permissions | PASS | Database postflight returned 8/8 for Hargeisa Administrator. |
| Non-Administrator roles unchanged | PASS | Migration compared the full role-permission set; no changes outside the reviewed grants. Test Hospital B's existing 8/8 remained unchanged. |
| User-role assignments unchanged | PASS | Migration pre/post fingerprint assertion passed. |
| Duplicate role-permission pairs | PASS | Zero duplicate groups after migration. |
| Organization authorization design | PASS (structural) | Existing authenticated context and permission guard remain in place; migration is role-based and has no organization or user ID filter. Runtime cross-organization test was not completed. |
| Unauthenticated Emergency API smoke | PASS | Active local app returned HTTP 401 for `/api/v1/emergency-events` and an encounter Emergency-events endpoint without credentials. |
| Unauthenticated `/emergency` route smoke | PASS (limited) | Returned HTTP 200 with no Emergency access-denied message in the unauthenticated response; this does not verify the authenticated queue or controls. |
| Role without Emergency/Triage read | NOT VERIFIED | The authenticated local HTTP suite could not start because another Next dev server already held the dev lock. |
| Authenticated Administrator API request | NOT VERIFIED | No safe existing session/token was available to correlate and use. |
| Authenticated Emergency workspace and create/update/Triage operations | NOT VERIFIED | No authenticated browser session was available. |
| Local authenticated security suite | NOT VERIFIED | Blocked before HTTP checks by the existing Next dev server. Its clearly synthetic fixtures in `127.0.0.1:5433/hms_baseline_replay` were cleaned up; read-only postflight confirmed no `Local Verification A/B` fixture organizations remained. The suite did not connect remotely. |
| Emergency/Triage tests | PASS | `node --test tests/emergency-triage-admin-rbac-migration.test.mjs tests/emergency-triage-rules.test.mjs`: 8 passed, 0 failed. Node emitted an existing module-type warning for the workflow rules import. |
| TypeScript | PASS | `npx.cmd tsc --noEmit`, exit 0. |
| ESLint | PASS WITH WARNINGS | `npm.cmd run lint`, exit 0; 0 errors and 52 existing project warnings. |
| Production build | PASS | `npm.cmd run build`, exit 0; optimized production build and route generation completed. |

## Limitations

The role grant is complete in the verified database, but the authenticated Administrator experience has not been exercised. In particular, the current browser account's role, authenticated Emergency queue response, and authenticated create/update/Triage requests remain unverified. The unauthenticated API checks confirm only that the endpoints reject missing credentials.

The workspace snapshot does not contain a `.git` directory, so a Git working-tree diff/status could not be produced. The files created by this task are the migration, the targeted static test, and these two reports.
