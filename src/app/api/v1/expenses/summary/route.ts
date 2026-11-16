import type { NextRequest } from 'next/server';
import { handleExpenseSummary } from '@/modules/expenses/expense.controller';

export const dynamic = 'force-dynamic';
export function GET(request: NextRequest) { return handleExpenseSummary(request); }
