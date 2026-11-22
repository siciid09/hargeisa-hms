// Daily cash-up per cashier (owner decision 7 / BILLING-PROPOSAL.md 2.7): for one hospital day,
// each cashier's payments split by method (cash / Zaad / eDahab / card / bank / other), the SLSH
// actually handed over, reversals and processed refunds — to match the cash drawer and the
// Zaad / eDahab merchant statements.
//   GET /api/v1/billing/cash-up?date=YYYY-MM-DD   billing.cashup.read
// A cashier sees only their own takings; billing officers, the finance manager and admins see all.
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';

const DAY_START = (p: string) => `((${p}::date)::timestamp AT TIME ZONE 'Africa/Mogadishu')`;

export async function cashUp(auth: AuthContext, params: URLSearchParams) {
  const date = params.get('date') ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError('Choose a valid date.');
  const me = (await query<{ user_id: string; all: boolean }>(`SELECT u.id AS user_id,
      EXISTS (SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.active AND (ur.ends_at IS NULL OR ur.ends_at > now())
        AND r.code IN ('admin', 'finance-manager', 'billing-officer')) AS all
    FROM hms.app_users u WHERE u.auth_user_id = $1`, [auth.userId])).rows[0];
  const onlyUser = me?.all ? null : me?.user_id ?? '00000000-0000-0000-0000-000000000000';
  const rows = await query<{ user_id: string; cashier: string; method: string; status: string; count: number; usd: string; slsh: string }>(`
    SELECT p.received_by_user_id AS user_id,
      coalesce(nullif(btrim(s.display_name), ''), nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), u.username, 'Unknown') AS cashier,
      p.payment_method AS method, p.status, count(*)::int AS count, coalesce(sum(p.amount), 0)::text AS usd,
      coalesce(sum((p.metadata->'tendered'->>'amount')::numeric) FILTER (WHERE p.metadata->'tendered'->>'currency' = 'SLS'), 0)::text AS slsh
    FROM hms.payments p
    LEFT JOIN hms.app_users u ON u.id = p.received_by_user_id
    LEFT JOIN hms.staff s ON s.user_id = p.received_by_user_id AND s.organization_id = p.organization_id
    WHERE p.organization_id = $1 AND p.paid_at >= ${DAY_START('$2')} AND p.paid_at < ${DAY_START('$2')} + interval '1 day'
      AND ($3::uuid IS NULL OR p.received_by_user_id = $3)
    GROUP BY 1, 2, 3, 4 ORDER BY 2, 3`, [auth.organizationId, date, onlyUser]);
  const refunds = await query<{ cashier: string; count: number; usd: string }>(`
    SELECT coalesce(nullif(btrim(s.display_name), ''), u.username, 'Unknown') AS cashier, count(*)::int AS count, coalesce(sum(r.amount), 0)::text AS usd
    FROM hms.refunds r JOIN hms.payments p ON p.id = r.payment_id
    LEFT JOIN hms.app_users u ON u.id = p.received_by_user_id LEFT JOIN hms.staff s ON s.user_id = p.received_by_user_id AND s.organization_id = r.organization_id
    WHERE r.organization_id = $1 AND r.status = 'processed' AND r.processed_at >= ${DAY_START('$2')} AND r.processed_at < ${DAY_START('$2')} + interval '1 day'
      AND ($3::uuid IS NULL OR p.received_by_user_id = $3)
    GROUP BY 1 ORDER BY 1`, [auth.organizationId, date, onlyUser]);

  type Cashier = { cashier: string; methods: Record<string, { count: number; usd: string; slsh: string }>; total: string; slsh: string; reversed: { count: number; usd: string } };
  const byCashier = new Map<string, Cashier>();
  for (const r of rows.rows) {
    const c = byCashier.get(r.user_id) ?? { cashier: r.cashier, methods: {}, total: '0.00', slsh: '0', reversed: { count: 0, usd: '0.00' } };
    if (r.status === 'completed') {
      c.methods[r.method] = { count: r.count, usd: Number(r.usd).toFixed(2), slsh: r.slsh };
      c.total = (Number(c.total) + Number(r.usd)).toFixed(2);
      c.slsh = String(Number(c.slsh) + Number(r.slsh));
    } else c.reversed = { count: c.reversed.count + r.count, usd: (Number(c.reversed.usd) + Number(r.usd)).toFixed(2) };
    byCashier.set(r.user_id, c);
  }
  const cashiers = [...byCashier.values()];
  const totals: Record<string, string> = {};
  for (const c of cashiers) for (const [m, v] of Object.entries(c.methods)) totals[m] = (Number(totals[m] ?? 0) + Number(v.usd)).toFixed(2);
  return {
    date, scope: onlyUser ? 'mine' : 'all', cashiers, totalsByMethod: totals,
    grandTotal: cashiers.reduce((s, c) => s + Number(c.total), 0).toFixed(2),
    slshTotal: String(cashiers.reduce((s, c) => s + Number(c.slsh), 0)),
    refunds: refunds.rows.map((r) => ({ cashier: r.cashier, count: r.count, usd: Number(r.usd).toFixed(2) })),
  };
}
