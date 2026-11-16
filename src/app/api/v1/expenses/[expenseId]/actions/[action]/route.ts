import type { NextRequest } from 'next/server';
import { handleExpenseAction } from '@/modules/expenses/expense.controller';

type RouteContext = { params: Promise<{ expenseId: string; action: string }> };
export const dynamic = 'force-dynamic';
export function POST(request: NextRequest, context: RouteContext) { return handleExpenseAction(request, context); }
