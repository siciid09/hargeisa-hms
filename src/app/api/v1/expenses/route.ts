import type { NextRequest } from 'next/server';
import { handleExpenseCollection } from '@/modules/expenses/expense.controller';

export const dynamic = 'force-dynamic';
export function GET(request: NextRequest) { return handleExpenseCollection(request); }
export function POST(request: NextRequest) { return handleExpenseCollection(request); }
