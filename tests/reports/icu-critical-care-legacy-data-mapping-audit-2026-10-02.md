# ICU / Critical Care Legacy Data Mapping Audit

**Final status: READY_FOR_ICU_IMPLEMENTATION — legacy-data mapping gate only.** No legacy ICU-tagged records were found in the four audited generic tables, and no generic bed was linked to the dedicated ICU bed model at the audit time. This result does not waive the project-owner or clinical approvals identified in the ICU persistence specification and does not authorize implementation in this task.

## 1. Executive summary

The configured HMS project was verified as `urcwaqwiqsoiomqovxrf`, database `postgres`, PostgreSQL 17.6. Three organizations were present: Hargeisa Group Hospital (2 facilities), Test Hospital (1), and Test Hospital B (1).

The audit found zero matches for the current ICU wrapper identification rules and zero supplemental ICU-specific markers in each of `hms.admissions`, `hms.beds`, `hms.observations`, and `hms.care_plans`. Checks included the code's explicit flags/category/ward classification, ICU-specific JSON metadata keys written by the wrappers, relevant type/name classification fields, and aggregate-only text searches for `ICU` in the limited admission/care-plan/observation label fields. No text values, patient identifiers, record identifiers, or clinical measurements were selected or reported.

The directly related dedicated tables also had zero rows for ICU units, ICU beds, ICU stays, and ICU bed assignments; zero generic `hms.beds` rows linked to `hms.icu_beds` were found. Therefore, no existing generic ICU record requires preservation mapping before a cutover based on this snapshot. Ordinary non-ICU admissions, beds, observations, and care plans remain outside this result and must not be reclassified or changed.

| Generic table | Strict/current API marker count | Broader ICU signal count | Status |
|---|---:|---:|---|
| `hms.admissions` | 0 | 0 | **NO_LEGACY_ICU_DATA** |
| `hms.beds` | 0 | 0 | **NO_LEGACY_ICU_DATA** |
| `hms.observations` | 0 | 0 | **NO_LEGACY_ICU_DATA** |
| `hms.care_plans` | 0 | 0 | **NO_LEGACY_ICU_DATA** |

## 2. Read-only safety verification

- Project identity guard: PASS — configured Supabase URL and pooler username resolved to project `urcwaqwiqsoiomqovxrf`.
- PostgreSQL identity: database `postgres`, user `postgres`, server port `5432`, PostgreSQL 17.6.
- TLS: PASS — Node TLS socket was encrypted and certificate-authorized; `rejectUnauthorized: true`; configured trusted CA and hostname verification were used.
- `BEGIN TRANSACTION READ ONLY`: PASS. `current_setting('transaction_read_only')` returned `on` before queries and again before rollback.
- Successful audit sessions ended with `ROLLBACK`. Queries were limited to catalog metadata and aggregate counts/boolean mapping checks. No raw row or clinical values were returned.
- No INSERT, UPDATE, DELETE, TRUNCATE, DDL, GRANT, REVOKE, migration, or persistent temporary object was executed. Writes: **0**; migrations: **0**; source changes: **0**.
- During query construction, aborted read-only attempts were rolled back; the final reported counts are from completed, identity-checked read-only sessions. No data was changed.

## 3. Tables and schema inspected

The four target tables were inspected alongside their direct organization, facility, patient, encounter, department, ward, room, location, ICU unit/bed/stay, and bed-assignment relationships. Relevant column metadata, foreign keys, unique constraints, and indexes were read from PostgreSQL catalogs.

| Table | ICU-identification and relationship fields | Relevant constraints/indexes |
|---|---|---|
| `hms.admissions` | `patient_id`, `encounter_id`, `admitted_by_staff_id`, `admission_type`, `admission_source`, `admission_reason`, `metadata`. No direct facility, department, ICU unit, ICU bed, or ICU stay column; facility/department can be derived through encounter. | PK `id`; FKs to patient, encounter, admitted staff; unique `encounter_id` (one admission per encounter in this schema); unique and PK indexes. |
| `hms.beds` | Physical bed identity via `ward_id`, `room_id`, `location_id`, `bed_number`, `bed_type`, `operational_status`, `active`, `metadata`. ICU pathway identifies beds by related `wards.ward_type='icu'`; facility/department derive through ward. ICU overlay is `icu_beds.bed_id`; occupancy is represented by assignment tables. | PK `id`; FKs to ward, room, location; unique `(ward_id, bed_number)`; PK and unique indexes. |
| `hms.observations` | `patient_id`, nullable `encounter_id`, `requested_service_id`, `category`, `name`, `recorded_by`, `metadata`. Current ICU monitoring requires `category='icu_monitoring'` and `metadata.icu=true`; metadata may reference an admission or bed, but there is no typed direct ICU-stay FK. | PK `id`; FKs to patient, encounter, requested service, recorded staff; index `(patient_id, observed_at DESC)` plus PK. |
| `hms.care_plans` | `patient_id`, nullable `encounter_id`, `author_staff_id`, `owner_staff_id`, `title`, `description`, `status`, `intent`, `metadata`. Current ICU care uses metadata markers and metadata references; no typed ICU-stay FK. | PK `id`; FKs to patient, encounter, author staff, owner staff; PK index. |

The four tables' foreign keys validate existence of the referenced individual IDs; they do not by themselves bind every pair to the same organization or verify patient/encounter equality. That is a schema-level mapping/security limitation, not an observed legacy-row anomaly in this audit.

## 4. ICU identification rules discovered

The current wrapper source was inspected read-only:

- **Admissions API → `hms.admissions`:** writes `metadata.icu=true` and `metadata.unitType='ICU'`. Other ICU-specific metadata fields include ICU reason/type, acuity, referral/source detail, referring department, admitting/attending ICU staff IDs, isolation, ventilatory/hemodynamic support, monitoring level, code status, diagnosis summaries, care intensity, bed-assignment/location references, transfer locations, expected ICU duration, and special requirements. The repository's read filter requires `metadata.icu=true`.
- **Beds API → `hms.beds`:** creates a physical bed under a ward whose `ward_type` is `icu` (case-insensitive). It does not force an ICU JSON flag; supplied metadata is generic. The relation to an ICU unit, when present, is through `hms.icu_beds.bed_id` and `icu_unit_id`.
- **Monitoring API → `hms.observations`:** writes `category='icu_monitoring'` and `metadata.icu=true`. Metadata can include admission/bed IDs, monitoring/vital type, device ID/type, monitoring frequency, alert level, and source. The repository's read filter requires both the category and the flag.
- **Care API → `hms.care_plans`:** writes `metadata.icu=true`, `metadata.unitType='ICU'`, and may write ICU admission/bed/bed-assignment IDs, care type/level, acuity, diagnosis summaries, monitoring/respiratory/hemodynamic/nutrition/mobility/infection/skin/medication/family/escalation plans, discharge/transfer criteria, code status, isolation, attending staff, and nursing lead.

Broader aggregate-only candidate checks also looked for the relevant metadata-key sets, `ICU` in admission type/source/reason, bed type and ward names/types, observation category/name, and care-plan title/description. The text-field checks returned counts only; no source text was selected.

## 5. Counts and organization coverage

Strict marker count and broader signal count were both **0** for all four target tables. A separate scan for the exact ICU metadata keys written by the admission and care-plan wrappers also returned **0**. The metadata-key inventory found no keys matching ICU, monitoring, ventilator, or acuity patterns in any of the four tables.

| Organization | Facility count | ICU-tagged/candidate rows in each audited table |
|---|---:|---:|
| Hargeisa Group Hospital | 2 | 0 |
| Test Hospital | 1 | 0 |
| Test Hospital B | 1 | 0 |

Because the project-wide candidate count is zero for every audited table, there are zero candidates in each organization/facility group. No patient-level identifiers, clinical values, or raw record IDs were included.

## 6. Mapping relationships and unmapped/ambiguous records

There are no matching generic ICU records to map, so record-level patient/encounter/facility/department/unit/bed/stay completeness is **not applicable** for the current dataset. No record was classified as requires mapping or ambiguous.

The inspected schema shows how a future tagged record could map, but several links are indirect or metadata-only:

- Admission patient and encounter are required FK-backed columns. Facility and department are derivable through the encounter. ICU location, bed-assignment, support, and other ICU details are JSON metadata, not typed FK relationships. ICU unit/stay are not direct admission columns.
- A generic bed is the physical bed. Ward supplies facility/department and ICU ward classification; room/location are optional. No patient/encounter/admission/stay is stored directly on the bed. A dedicated ICU bed relation and assignment chain would be needed to connect it to an ICU stay.
- An observation has a required patient FK and optional encounter FK. ICU category/monitoring fields and optional admission/bed references are metadata; there is no direct ICU-stay FK in this table.
- A care plan has a required patient FK and optional encounter FK. ICU admission/bed/plan references are metadata rather than typed ICU-stay FKs.
- The remote dedicated counts at audit time were: ICU units **0**, ICU beds **0**, ICU stays **0**, ICU bed assignments **0**. Generic beds linked to `icu_beds`: **0**. Active ICU assignment links to generic beds/stays: **0**.

These relationship observations describe future mapping risk and do not imply that an untagged generic record is an ICU record. No clinical text or patient data was reviewed to make semantic assumptions.

## 7. Per-table result and cutover implications

### `hms.admissions` — NO_LEGACY_ICU_DATA

No row had the strict `metadata.icu=true` marker, `unitType='ICU'`, wrapper-specific ICU metadata keys, or an ICU label in admission type/source/reason. There is no historical ICU admission record requiring mapping in this snapshot. A future ICU admissions wrapper write would currently create a generic admission and must be redirected only in a separately approved cutover; the existing shared admissions API and non-ICU rows remain intact.

### `hms.beds` — NO_LEGACY_ICU_DATA

No row was classified by an ICU ward type, ICU bed type/name, or ICU metadata marker. No dedicated `icu_beds` row or ICU bed assignment linked to a generic bed. No generic ICU bed is currently identified for conversion. Future ICU bed setup must use the existing physical bed plus dedicated ICU overlay model rather than creating a competing ICU physical-bed record.

### `hms.observations` — NO_LEGACY_ICU_DATA

No row matched the strict `category='icu_monitoring'` plus `metadata.icu=true` marker or the broader monitoring metadata/category/name signal checks. There is no historical generic ICU monitoring row identified for migration. Existing general observations remain unchanged. Future ICU monitoring writes through the current wrapper would continue to land in this generic table until a separately approved route/service cutover.

### `hms.care_plans` — NO_LEGACY_ICU_DATA

No row matched `metadata.icu=true`, `unitType='ICU'`, wrapper-specific ICU care-plan metadata keys, or an ICU label in plan title/description. There is no historical ICU care-plan record identified for mapping. Existing generic care plans remain unchanged. Future ICU-specific plans should use dedicated ICU assessment/round/event/handover records according to their meaning; ordinary longitudinal care plans remain in `care_plans`.

## 8. Historical preservation requirements

- No legacy ICU-tagged generic records were identified; no backfill or record-level mapping is required from these four tables at this audit time.
- Do not delete, rewrite, or reclassify generic records. This audit made no such changes.
- Preserve all non-ICU admissions, physical beds, observations, and care plans under their existing shared-domain ownership.
- Rerun the same read-only aggregate audit immediately before cutover. This snapshot cannot rule out records created after the capture or ICU intent recorded only in free text that does not use the searched marker.
- If later data contains a heuristic-only candidate, keep it out of automatic mapping until patient/encounter/admission/bed/unit/stay links and historical meaning are individually reviewed under a privacy-approved process.

## 9. Recommended next step

The legacy generic-data mapping gate is clear for the current snapshot. Continue only with the previously specified project-owner/security and clinical approvals, then perform a fresh read-only pre-cutover inventory. The future implementation may redirect newly created ICU records to the dedicated ICU tables without a legacy backfill **if** the pre-cutover inventory still confirms zero candidates. No API or workflow was changed here.

## 10. Final safety statement

No database writes, DDL, migrations, permission changes, RLS changes, source changes, navigation changes, Emergency/Triage changes, baseline/fingerprint changes, record reclassification, or deletion were performed. Remote writes: **0**. Migrations: **0**. Patient-level identifiers and clinical record values disclosed: **0**.

**READY_FOR_ICU_IMPLEMENTATION** — for the legacy-data mapping gate only; broader ICU project/clinical approvals remain governed by `icu-critical-care-persistence-specification-2026-10-02.md`.
