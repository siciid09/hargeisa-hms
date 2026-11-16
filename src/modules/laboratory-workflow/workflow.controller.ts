import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import type { PermissionCode } from '@/lib/authorization.types';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import { cancelLabOrderItem, correctFinalResult, designateCriticalResult, getLabOrderCompletionReadiness, recordCriticalNotification, releaseResult, transitionOrder, transitionSpecimen } from './workflow.service';

type Entity = 'orders' | 'specimens' | 'results';

export async function laboratoryWorkflowHandler(req: NextRequest, entity: Entity, id: string, action: string) {
  try {
    const body = action === 'submit' || action === 'collect' || action === 'receive' || action === 'process' || action === 'verify' || action === 'preliminary'
      ? {} : await req.json().catch(() => ({}));
    const data = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    if (entity === 'orders') {
      const permissions: Record<string, PermissionCode> = { submit: PERMISSIONS.LAB_ORDERS.SUBMIT, start: PERMISSIONS.LAB_ORDERS.UPDATE, complete: PERMISSIONS.LAB_ORDERS.COMPLETE, cancel: PERMISSIONS.LAB_ORDERS.CANCEL };
      const permission = permissions[action];
      if (!permission) throw new ValidationError('Unsupported laboratory order action.');
      const auth = await requirePermission(req, permission);
      const next = ({ submit: 'submitted', start: 'in_progress', complete: 'completed', cancel: 'cancelled' } as const)[action as 'submit' | 'start' | 'complete' | 'cancel'];
      return successResponse(await transitionOrder({ organizationId: auth.organizationId, authUserId: auth.userId, id }, next, typeof data.reason === 'string' ? data.reason : undefined));
    }
    if (entity === 'specimens') {
      const permissions: Record<string, PermissionCode> = { collect: PERMISSIONS.SPECIMENS.UPDATE, receive: PERMISSIONS.SPECIMENS.UPDATE, process: PERMISSIONS.SPECIMENS.PROCESS, complete: PERMISSIONS.SPECIMENS.PROCESS, reject: PERMISSIONS.SPECIMENS.REJECT };
      const permission = permissions[action];
      if (!permission) throw new ValidationError('Unsupported specimen action.');
      const auth = await requirePermission(req, permission);
      const next = ({ collect: 'collected', receive: 'received', process: 'processing', complete: 'processed', reject: 'rejected' } as const)[action as 'collect' | 'receive' | 'process' | 'complete' | 'reject'];
      return successResponse(await transitionSpecimen({ organizationId: auth.organizationId, authUserId: auth.userId, id }, next, typeof data.reason === 'string' ? data.reason : undefined));
    }
    const permissions: Record<string, PermissionCode> = { preliminary: PERMISSIONS.LAB_RESULTS.UPDATE, verify: PERMISSIONS.LAB_RESULTS.VERIFY, cancel: PERMISSIONS.LAB_RESULTS.UPDATE, correct: PERMISSIONS.LAB_RESULTS.CORRECT, critical: PERMISSIONS.LAB_RESULTS.UPDATE, 'critical-notification': PERMISSIONS.LAB_RESULTS.CRITICAL_NOTIFY };
    const permission = permissions[action];
    if (!permission) throw new ValidationError('Unsupported laboratory result action.');
    const auth = await requirePermission(req, permission);
    const scope = { organizationId: auth.organizationId, authUserId: auth.userId, id };
    if (action === 'preliminary') return successResponse(await releaseResult(scope, 'preliminary'));
    if (action === 'verify') return successResponse(await releaseResult(scope, 'final'));
    if (action === 'cancel') return successResponse(await releaseResult(scope, 'cancelled', typeof data.reason === 'string' ? data.reason : undefined));
    if (action === 'critical') return successResponse(await designateCriticalResult(scope));
    if (action === 'correct') return successResponse(await correctFinalResult(scope, {
      reason: typeof data.reason === 'string' ? data.reason : '',
      resultText: typeof data.resultText === 'string' || data.resultText === null ? data.resultText as string | null : undefined,
      conclusion: typeof data.conclusion === 'string' || data.conclusion === null ? data.conclusion as string | null : undefined,
      items: Array.isArray(data.items) ? data.items : undefined,
    }));
    return successResponse(await recordCriticalNotification(scope, {
      recipientStaffId: typeof data.recipientStaffId === 'string' ? data.recipientStaffId : '',
      method: typeof data.method === 'string' ? data.method : '',
      notes: typeof data.notes === 'string' ? data.notes : undefined,
    }));
  } catch (error) { return errorResponse(error); }
}

export async function laboratoryOrderCompletionReadinessHandler(req: NextRequest, id: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.LAB_ORDERS.READ);
    return successResponse(await getLabOrderCompletionReadiness({ organizationId: auth.organizationId, authUserId: auth.userId, id }));
  } catch (error) { return errorResponse(error); }
}

export async function laboratoryOrderItemCancellationHandler(req: NextRequest, labOrderId: string, labOrderItemId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.LAB_ORDERS.CANCEL);
    const body = await req.json().catch(() => ({}));
    const reason = body && typeof body === 'object' && 'reason' in body && typeof body.reason === 'string'
      ? body.reason.trim() : '';
    if (!reason || reason.length > 2000) throw new ValidationError('A test cancellation reason of 1 to 2000 characters is required.');
    return successResponse(await cancelLabOrderItem({ organizationId: auth.organizationId, authUserId: auth.userId, id: labOrderId }, labOrderItemId, reason));
  } catch (error) { return errorResponse(error); }
}
