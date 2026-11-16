import type { NextRequest } from 'next/server';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { getAuthorizationContext } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { checkPermissionService, requirePermissionService } from '@/modules/rbac/authorization.service';
import {
  createNotification,
  getNotification,
  getNotificationScope,
  listNotificationScopeCandidates,
  listNotifications,
  markNotificationRead,
  unreadNotificationCount,
  type NotificationScope,
} from './notifications.service';
import {
  NotificationInputError,
  parseCreateNotificationInput,
  parseNotificationId,
  parseNotificationListInput,
  type CreateNotificationInput,
} from './notifications.validation';

function rethrowValidation(error: unknown): never {
  if (error instanceof NotificationInputError) throw new ValidationError(error.message);
  throw error;
}

async function readBody(req: NextRequest) {
  try {
    return await req.json() as unknown;
  } catch {
    throw new ValidationError('Request body must contain valid JSON.');
  }
}

async function accessibleNotificationScopes(auth: Awaited<ReturnType<typeof getAuthorizationContext>>) {
  const candidates = await listNotificationScopeCandidates(auth);
  const scopes: NotificationScope[] = [];
  for (const scope of candidates) {
    const result = await checkPermissionService({
      auth,
      permission: PERMISSIONS.NOTIFICATIONS.READ,
      facilityId: scope.facilityId,
      departmentId: scope.departmentId,
    });
    if (result.allowed) scopes.push(scope);
  }

  if (candidates.length === 0) {
    const unscoped = await checkPermissionService({ auth, permission: PERMISSIONS.NOTIFICATIONS.READ });
    if (!unscoped.allowed) throw new ForbiddenError('You do not have permission to read notifications.');
    return [{ facilityId: null, departmentId: null }];
  }
  if (scopes.length === 0) throw new ForbiddenError('You do not have permission to read notifications in any notification scope.');
  return scopes;
}

async function requireScopedPermission(
  auth: Awaited<ReturnType<typeof getAuthorizationContext>>,
  permission: typeof PERMISSIONS.NOTIFICATIONS.READ | typeof PERMISSIONS.NOTIFICATIONS.UPDATE | typeof PERMISSIONS.NOTIFICATIONS.CREATE,
  scope: NotificationScope,
) {
  await requirePermissionService({
    auth,
    permission,
    facilityId: scope.facilityId,
    departmentId: scope.departmentId,
  });
}

export async function listNotificationsHandler(req: NextRequest) {
  try {
    const auth = await getAuthorizationContext(req);
    let input: ReturnType<typeof parseNotificationListInput>;
    try { input = parseNotificationListInput(req.nextUrl.searchParams); }
    catch (error) { rethrowValidation(error); }
    const scopes = await accessibleNotificationScopes(auth);
    const result = await listNotifications(auth, scopes, input);
    const page = Math.floor(input.offset / input.limit) + 1;
    return successResponse(result, 200, {
      total: result.total,
      page,
      limit: input.limit,
      totalPages: Math.ceil(result.total / input.limit),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function unreadNotificationCountHandler(req: NextRequest) {
  try {
    const auth = await getAuthorizationContext(req);
    const scopes = await accessibleNotificationScopes(auth);
    return successResponse({ count: await unreadNotificationCount(auth, scopes) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function createNotificationHandler(req: NextRequest) {
  try {
    const auth = await getAuthorizationContext(req);
    let input: CreateNotificationInput;
    try { input = parseCreateNotificationInput(await readBody(req)); }
    catch (error) { rethrowValidation(error); }
    await requireScopedPermission(auth, PERMISSIONS.NOTIFICATIONS.CREATE, {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
    });
    const result = await createNotification(auth, input, req.headers.get('Idempotency-Key'));
    return successResponse(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

async function authorizedNotificationScope(req: NextRequest, idValue: string, permission: typeof PERMISSIONS.NOTIFICATIONS.READ | typeof PERMISSIONS.NOTIFICATIONS.UPDATE) {
  let id: string;
  try { id = parseNotificationId(idValue); }
  catch (error) { rethrowValidation(error); }
  const auth = await getAuthorizationContext(req);
  const scope = await getNotificationScope(auth, id);
  if (!scope) throw new NotFoundError('Notification was not found.');
  await requireScopedPermission(auth, permission, scope);
  return { auth, id };
}

export async function getNotificationHandler(req: NextRequest, idValue: string) {
  try {
    const { auth, id } = await authorizedNotificationScope(req, idValue, PERMISSIONS.NOTIFICATIONS.READ);
    return successResponse(await getNotification(auth, id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function markNotificationReadHandler(req: NextRequest, idValue: string) {
  try {
    const { auth, id } = await authorizedNotificationScope(req, idValue, PERMISSIONS.NOTIFICATIONS.UPDATE);
    return successResponse(await markNotificationRead(auth, id));
  } catch (error) {
    return errorResponse(error);
  }
}
