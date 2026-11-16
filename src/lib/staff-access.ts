/**
 * Staff employment condition shared by every query that grants HMS staff access.
 *
 * A staff member keeps access only while their employment is active and their
 * termination date (if any) is still in the future, measured on the hospital's
 * local calendar date in Hargeisa (Africa/Mogadishu, UTC+3). Access therefore
 * ends at local midnight at the start of the termination date.
 *
 * The fragment assumes the staff row is aliased `s` in the surrounding query.
 * Keep it as the single source of truth: auth context and permission checks
 * must not diverge.
 */
export const HOSPITAL_TIME_ZONE = 'Africa/Mogadishu';

export const ACTIVE_STAFF_EMPLOYMENT_SQL = `(
          lower(btrim(s.employment_status)) = 'active'
          AND (
            s.termination_date IS NULL
            OR s.termination_date > (now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date
          )
        )`;
