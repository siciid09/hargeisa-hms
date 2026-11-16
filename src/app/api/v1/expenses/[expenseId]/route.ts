import type { NextRequest } from 'next/server';
import { handleExpenseItem } from '@/modules/expenses/expense.controller';

type RouteContext = { params: Promise<{ expenseId: string }> };
export const dynamic = 'force-dynamic';
export function GET(request: NextRequest, context: RouteContext) { return handleExpenseItem(request, context); }
export function PATCH(request: NextRequest, context: RouteContext) { return handleExpenseItem(request, context); }
