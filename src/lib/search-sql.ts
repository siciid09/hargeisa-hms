// One patient search rule for every search box (owner feedback 2026-11-18, B8):
// - names: each word typed must appear somewhere in the full name (first, father, grandfather,
//   preferred) or clan, so "moh" finds Mohamed / Mohumed and "mohamed ahmed" finds the full name;
// - numbers: digits match anywhere in the MRN or an active phone number, ignoring spaces, "+"
//   and dashes, so "7847" finds +252 63 907 847 and "36" finds MRN-000036.
//   Only a word that is a number (or MRN-…) is read as digits: "TEST-MATV8-MXBC4WL8" must not match
//   MRN-000848 (found 2026-12-06).
//
// `param` is the SQL placeholder holding the search text. Callers that already wrap it in % for
// their other ILIKE columns can pass the same placeholder: surrounding % and spaces are trimmed.

/** SQL boolean that is true when the patient (alias `p`) matches every word of the search. */
// The MRN is compared as coalesce(mrn, ''): an unidentified patient has no MRN (NULL), and a NULL
// inside the per-word NOT (...) check would make that patient match every search.
export function patientSearchSql(p: string, param: string): string {
  const words = `regexp_split_to_table(btrim(${param}::text, '% '), '\\s+')`;
  const term = `replace(replace(replace(sw.term, '\\', '\\\\'), '%', '\\%'), '_', '\\_')`;
  const digits = `regexp_replace(sw.term, '\\D', '', 'g')`;
  // Whole-number search (backlog 2026-11-22 item 6): when the text is only digits, spaces, "+",
  // dashes, dots or brackets, read it as one number, so "063 412 3456", "0634123456", "63 412",
  // "+252 63 412 3456" and "252 63 412" all find +252 63 412 3456. Both sides drop a leading
  // 00252 / 252 and then a leading 0 before comparing; the raw digits still match MRNs.
  const all = `regexp_replace(${param}::text, '\\D', '', 'g')`;
  const local = (value: string) => `regexp_replace(regexp_replace(${value}, '^(00252|252)', ''), '^0+', '')`;
  const numberMatch = `(btrim(${param}::text, '% ') ~ '^[0-9+()./ -]+$' AND ${all} <> '' AND (
    regexp_replace(coalesce(${p}.medical_record_number, ''), '\\D', '', 'g') LIKE '%' || ${all} || '%'
    OR EXISTS (SELECT 1 FROM hms.patient_contacts npc WHERE npc.patient_id = ${p}.id AND npc.active AND npc.contact_type = 'phone'
      AND (regexp_replace(npc.contact_value, '\\D', '', 'g') LIKE '%' || ${all} || '%'
        OR (${local(all)} <> '' AND ${local(`regexp_replace(npc.contact_value, '\\D', '', 'g')`)} LIKE '%' || ${local(all)} || '%')))))`;
  return `(${numberMatch} OR NOT EXISTS (SELECT 1 FROM ${words} AS sw(term) WHERE sw.term <> '' AND NOT (
    concat_ws(' ', ${p}.first_name, ${p}.middle_name, ${p}.last_name, ${p}.preferred_name, ${p}.metadata->>'clan') ILIKE '%' || ${term} || '%'
    OR coalesce(${p}.medical_record_number, '') ILIKE '%' || ${term} || '%'
    OR (${digits} <> '' AND sw.term ~* '^(mrn-?)?[0-9+()./-]+$' AND (
      regexp_replace(coalesce(${p}.medical_record_number, ''), '\\D', '', 'g') LIKE '%' || ${digits} || '%'
      OR EXISTS (SELECT 1 FROM hms.patient_contacts spc WHERE spc.patient_id = ${p}.id AND spc.active AND spc.contact_type = 'phone'
        AND regexp_replace(spc.contact_value, '\\D', '', 'g') LIKE '%' || ${digits} || '%'))))))`;
}

/** SQL boolean: every word of the search appears somewhere in `text` (an SQL expression such as
 *  concat_ws(' ', s.first_name, s.last_name)). Used for staff and other name searches. */
export function wordsMatchSql(text: string, param: string): string {
  const term = `replace(replace(replace(sw.term, '\\', '\\\\'), '%', '\\%'), '_', '\\_')`;
  return `NOT EXISTS (SELECT 1 FROM regexp_split_to_table(btrim(${param}::text, '% '), '\\s+') AS sw(term)
    WHERE sw.term <> '' AND NOT (${text} ILIKE '%' || ${term} || '%'))`;
}
