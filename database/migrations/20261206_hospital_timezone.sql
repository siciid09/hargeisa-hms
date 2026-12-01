-- Hospital time (owner decision 2026-11-30). The database worked out "today" in UTC, so between 00:00
-- and 03:00 in Hargeisa prices, payments "today", insurance dates, staff end dates and the pricing
-- history rules still used yesterday. The app's role now works in Africa/Mogadishu (UTC+3, no
-- daylight saving). No table, row or stored time changes: every stored time is a timestamptz.
-- Undo: ALTER ROLE hms_app RESET timezone;
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER ROLE hms_app SET timezone = 'Africa/Mogadishu';

COMMIT;
