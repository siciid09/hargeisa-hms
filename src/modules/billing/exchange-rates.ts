// Daily USD -> SLSH rate (owner decision 6). USD is the main currency; SLSH is also accepted.
//   GET  /api/v1/billing/exchange-rates/today   billing.read                    today's rate or null
//   POST /api/v1/billing/exchange-rates          billing.exchange_rates.manage   { rate } for today
// "Today" is the hospital's date (Africa/Mogadishu, the organization time zone). Setting the rate
// again the same day corrects it; every change is audited with the old and new value.
import { transaction, query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

const TODAY = `(now() AT TIME ZONE 'Africa/Mogadishu')::date`;
export type DailyRate = { rateDate: string; rate: string; setBy: string | null; updatedAt: string } | null;

export async function todayRate(organizationId: string): Promise<DailyRate> {
  const result = await query<{ rate_date: string; rate: string; set_by: string | null; updated_at: string }>(`
    SELECT er.rate_date::text, er.rate::text, coalesce(nullif(btrim(s.display_name), ''), nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '')) AS set_by, er.updated_at
    FROM hms.exchange_rates er LEFT JOIN hms.staff s ON s.id = er.set_by_staff_id
    WHERE er.organization_id = $1 AND er.base_currency = 'USD' AND er.quote_currency = 'SLS' AND er.rate_date = ${TODAY}`, [organizationId]);
  const row = result.rows[0];
  return row ? { rateDate: row.rate_date, rate: row.rate, setBy: row.set_by, updatedAt: row.updated_at } : null;
}

/** Plain-number check: 1 USD = rate SLSH (for example 8500). */
export function parseRate(value: unknown): string {
  const text = String(value ?? '').replace(/[ ,]/g, '');
  if (!/^\d{1,9}(\.\d{1,4})?$/.test(text) || !(Number(text) > 0)) throw new ValidationError('Enter the rate as a number: how many SLSH for 1 USD (for example 8500).');
  return text;
}

export async function setTodayRate(auth: AuthContext, input: Record<string, unknown>) {
  const rate = parseRate(input.rate);
  return transaction(async (client) => {
    const actor = (await client.query<{ user_id: string; staff_id: string | null }>(`SELECT u.id AS user_id, s.id AS staff_id FROM hms.app_users u LEFT JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1`, [auth.userId, auth.organizationId])).rows[0];
    if (!actor) throw new ValidationError('Your login is not linked to a staff record.');
    const before = (await client.query<{ rate: string }>(`SELECT rate::text FROM hms.exchange_rates WHERE organization_id = $1 AND rate_date = ${TODAY} AND base_currency = 'USD' AND quote_currency = 'SLS' FOR UPDATE`, [auth.organizationId])).rows[0];
    const saved = await client.query<{ id: string; rate_date: string; rate: string }>(`
      INSERT INTO hms.exchange_rates (organization_id, rate_date, rate, set_by_user_id, set_by_staff_id)
      VALUES ($1, ${TODAY}, $2, $3, $4)
      ON CONFLICT (organization_id, rate_date, base_currency, quote_currency)
      DO UPDATE SET rate = EXCLUDED.rate, set_by_user_id = EXCLUDED.set_by_user_id, set_by_staff_id = EXCLUDED.set_by_staff_id, updated_at = now()
      RETURNING id, rate_date::text, rate::text`, [auth.organizationId, rate, actor.user_id, actor.staff_id]);
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: before ? 'billing.exchange_rate.corrected' : 'billing.exchange_rate.set',
      entityType: 'exchange_rate', entityId: saved.rows[0].id, oldValues: before ? { rate: before.rate } : undefined, newValues: { rateDate: saved.rows[0].rate_date, rate: saved.rows[0].rate, pair: 'USD/SLS' } });
    return { rateDate: saved.rows[0].rate_date, rate: saved.rows[0].rate };
  });
}
