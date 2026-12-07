// Note 111 (owner 2026-12-07): reference numbers must be unique for the whole hospital, not per facility
// (two different ambulance requests were both AMB-000006, one per facility). One counter per number type for
// the organization, kept in hms.number_sequences with facility_id NULL (like MRN). The first time, it starts
// after the highest number any facility counter has already given, so no number is ever given twice.
// No schema change: an advisory lock keeps two requests from making two counters.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export async function nextOrganizationNumber(db: Db, organizationId: string, key: string, prefix: string, padding = 6): Promise<string> {
  const r = await db.query(`
    WITH lock AS (SELECT pg_advisory_xact_lock(hashtext('hms-number:' || $1::text || ':' || $2)) AS ok),
    upd AS (
      UPDATE hms.number_sequences s SET next_value = s.next_value + 1
      FROM lock
      WHERE s.organization_id = $1::uuid AND s.facility_id IS NULL AND s.sequence_key = $2
      RETURNING s.prefix, s.next_value - 1 AS value, s.padding
    ),
    ins AS (
      INSERT INTO hms.number_sequences (organization_id, facility_id, sequence_key, prefix, next_value, padding, reset_period)
      SELECT $1::uuid, NULL, $2, $3, COALESCE((SELECT max(next_value) FROM hms.number_sequences WHERE organization_id = $1::uuid AND sequence_key = $2 AND facility_id IS NOT NULL), 1) + 1, $4, 'never'
      FROM lock WHERE NOT EXISTS (SELECT 1 FROM upd)
      RETURNING prefix, next_value - 1 AS value, padding
    )
    SELECT * FROM upd UNION ALL SELECT * FROM ins LIMIT 1`, [organizationId, key, prefix, padding]);
  const row = r.rows[0] as { prefix: string | null; value: number | string; padding: number } | undefined;
  if (!row) throw new Error(`The ${key} number could not be made.`);
  return `${row.prefix ?? prefix}${String(row.value).padStart(row.padding ?? padding, '0')}`;
}
