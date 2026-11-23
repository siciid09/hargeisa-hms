// M9 (owner decision 2026-11-23): a lab test has no price of its own. The price shown in the lab
// catalog is the Billing price - the same one automatic charges use: service LAB-<TEST CODE> in
// the charge catalog, on the active USD price list. Read-only here; Billing → Pricing sets it.
import { query } from '@/lib/database';

/** The billing service code automatic charges use for a lab test (see billing/auto-charges.ts). */
export const labBillingCode = (testCode: string) => `LAB-${testCode || 'TEST'}`.slice(0, 40).toUpperCase();

type WithCodePrice = { code: string; price?: number | null };

/** Replaces `price` on each test with its current Billing price (null = no price set in Billing). */
export async function withBillingPrices<T extends WithCodePrice>(organizationId: string, tests: T[]): Promise<T[]> {
  if (!tests.length) return tests;
  const codes = [...new Set(tests.map((t) => labBillingCode(t.code)))];
  const result = await query<{ code: string; price: string }>(
    `SELECT DISTINCT ON (cc.code) cc.code, pli.price::text AS price
       FROM hms.charge_catalog cc
       JOIN hms.price_list_items pli ON pli.charge_id = cc.id AND pli.organization_id = cc.organization_id
       JOIN hms.price_lists pl ON pl.id = pli.price_list_id AND pl.organization_id = pli.organization_id
      WHERE cc.organization_id = $1 AND cc.code = ANY($2::text[]) AND pl.active AND pl.currency = 'USD'
        AND pl.effective_from <= CURRENT_DATE AND (pl.effective_to IS NULL OR pl.effective_to >= CURRENT_DATE)
      ORDER BY cc.code, pl.effective_from DESC`,
    [organizationId, codes],
  );
  const prices = new Map(result.rows.map((r) => [r.code, Number(r.price)]));
  return tests.map((t) => ({ ...t, price: prices.get(labBillingCode(t.code)) ?? null }));
}

export async function withBillingPrice<T extends WithCodePrice>(organizationId: string, test: T): Promise<T> {
  return (await withBillingPrices(organizationId, [test]))[0];
}
