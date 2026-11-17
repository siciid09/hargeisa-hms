import type { NextRequest } from 'next/server';

import { reconciliationHandler } from '@/modules/inventory/inventory-reconciliation';

// Read-only stock reconciliation: balances vs ledger, expiry and low-stock report.
export async function GET(req: NextRequest) {
  return reconciliationHandler(req);
}
