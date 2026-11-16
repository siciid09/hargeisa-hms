import type { NextRequest } from 'next/server';
import { checkPermission, getAuthorizationContext, requirePermission } from '@/lib/authorization';
import { errorResponse, successResponse } from '@/lib/response';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import type { PermissionCode } from '@/lib/authorization.types';
import * as expense from './expense.service';

type ExpenseContext = { params: Promise<{ expenseId: string; action?: string }> };

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await req.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new ValidationError('Request body must be a JSON object.');
    }
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Request body must contain valid JSON.');
  }
}

function assertEmpty(input: Record<string, unknown>) {
  if (Object.keys(input).length) throw new ValidationError('This action does not accept request fields.');
}

async function scopedPermission(req: NextRequest, permission: PermissionCode, expenseId: string) {
  const auth = await getAuthorizationContext(req);
  let scope: { facilityId: string | null; departmentId: string | null };
  try {
    scope = await expense.getExpenseAuthorizationScope(auth, expenseId);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    // A missing/cross-organization row has no scope to authorize. An
    // organization-wide reader receives the normal scoped 404 from the service;
    // everyone else gets 403, avoiding a resource-existence probe.
    await requirePermission(req, permission);
    return auth;
  }
  await requirePermission(req, permission, scope);
  return auth;
}

export async function handleExpenseCollection(req: NextRequest) {
  try {
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.EXPENSES.READ);
      return successResponse(await expense.listExpenses(auth, req.nextUrl.searchParams));
    }
    if (req.method === 'POST') {
      const input = await readBody(req);
      const hasScope = typeof input.facilityId === 'string' || typeof input.departmentId === 'string';
      const auth = hasScope
        ? await requirePermission(req, PERMISSIONS.EXPENSES.CREATE, {
          facilityId: typeof input.facilityId === 'string' ? input.facilityId : null,
          departmentId: typeof input.departmentId === 'string' ? input.departmentId : null,
        })
        : await requirePermission(req, PERMISSIONS.EXPENSES.CREATE);
      return successResponse(await expense.createExpense(auth, input), 201);
    }
    throw new ValidationError('Unsupported Expenses method.');
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleExpenseSummary(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EXPENSES.REPORTS_READ);
    return successResponse(await expense.getExpenseSummary(auth));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleExpenseLookups(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.EXPENSES.READ);
    return successResponse(await expense.getExpenseLookups(auth));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleExpenseItem(req: NextRequest, context: ExpenseContext) {
  try {
    const { expenseId } = await context.params;
    if (req.method === 'GET') {
      const auth = await scopedPermission(req, PERMISSIONS.EXPENSES.READ, expenseId);
      return successResponse(await expense.getExpense(auth, expenseId));
    }
    if (req.method === 'PATCH') {
      const auth = await scopedPermission(req, PERMISSIONS.EXPENSES.UPDATE, expenseId);
      return successResponse(await expense.updateExpenseDraft(auth, expenseId, await readBody(req)));
    }
    throw new ValidationError('Unsupported Expenses method.');
  } catch (error) {
    return errorResponse(error);
  }
}

const actionPermissions: Record<string, PermissionCode> = {
  submit: PERMISSIONS.EXPENSES.SUBMIT,
  approve: PERMISSIONS.EXPENSES.APPROVE,
  reject: PERMISSIONS.EXPENSES.REJECT,
  cancel: PERMISSIONS.EXPENSES.CANCEL,
  pay: PERMISSIONS.EXPENSES.PAY,
  correct: PERMISSIONS.EXPENSES.CORRECT,
  void: PERMISSIONS.EXPENSES.VOID,
};

export async function handleExpenseAction(req: NextRequest, context: ExpenseContext) {
  try {
    if (req.method !== 'POST') throw new ValidationError('Expense actions require POST.');
    const { expenseId, action } = await context.params;
    const permission = action ? actionPermissions[action] : undefined;
    if (!permission) throw new ValidationError('Unsupported Expense action.');
    const auth = await scopedPermission(req, permission, expenseId);
    const input = await readBody(req);
    let result: unknown;
    if (action === 'submit' || action === 'approve') assertEmpty(input);
    switch (action) {
      case 'submit': result = await expense.submitExpense(auth, expenseId); break;
      case 'approve': {
        const selfApproval = await checkPermission(req, PERMISSIONS.EXPENSES.APPROVE_SELF);
        result = await expense.approveExpense(auth, expenseId, selfApproval.allowed);
        break;
      }
      case 'reject': result = await expense.rejectExpense(auth, expenseId, input); break;
      case 'cancel': result = await expense.cancelExpense(auth, expenseId, input); break;
      case 'pay': result = await expense.payExpense(auth, expenseId, input); break;
      case 'correct': result = await expense.correctExpense(auth, expenseId, input); break;
      case 'void': result = await expense.voidExpense(auth, expenseId, input); break;
      default: throw new ValidationError('Unsupported Expense action.');
    }
    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}
