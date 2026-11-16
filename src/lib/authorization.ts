import { NextRequest } from 'next/server';

import { getAuthContext } from '@/lib/auth';

import { ForbiddenError } from '@/lib/errors';

import {
  checkPermissionService,
} from '@/modules/rbac/authorization.service';

import type {
  PermissionCheckInput,
  PermissionCode,
  AuthorizationResult,
  AnyPermissionRequirement,
  AllPermissionRequirement,
} from './authorization.types';

export interface AuthorizationOptions {
  facilityId?: string | null;
  departmentId?: string | null;
}

export async function getAuthorizationContext(
  req: NextRequest
) {
  return getAuthContext(req);
}

export async function checkPermission(
  req: NextRequest,
  permission: PermissionCode,
  options?: AuthorizationOptions
): Promise<AuthorizationResult> {
  const auth =
    await getAuthContext(req);

  const input: PermissionCheckInput = {
    auth,
    permission,
    facilityId:
      options?.facilityId ?? null,
    departmentId:
      options?.departmentId ?? null,
  };

  return checkPermissionService(
    input
  );
}

export async function requirePermission(
  req: NextRequest,
  permission: PermissionCode,
  options?: AuthorizationOptions
) {
  const auth =
    await getAuthContext(req);

  const result =
    await checkPermissionService({
      auth,
      permission,
      facilityId:
        options?.facilityId ?? null,
      departmentId:
        options?.departmentId ?? null,
    });

  if (!result.allowed) {
    throw new ForbiddenError(
      `You do not have permission to perform this action. Required permission: '${permission}'.`
    );
  }

  return auth;
}

export async function requireAnyPermission(
  req: NextRequest,
  permissions: PermissionCode[],
  options?: AuthorizationOptions
) {
  if (permissions.length === 0) {
    throw new Error(
      'requireAnyPermission requires at least one permission.'
    );
  }

  const auth =
    await getAuthContext(req);

  for (const permission of permissions) {
    const result =
      await checkPermissionService({
        auth,
        permission,
        facilityId:
          options?.facilityId ?? null,
        departmentId:
          options?.departmentId ?? null,
      });

    if (result.allowed) {
      return auth;
    }
  }

  throw new ForbiddenError(
    'You do not have any of the required permissions.'
  );
}

export async function checkAnyPermission(
  req: NextRequest,
  permissions: PermissionCode[],
  options?: AuthorizationOptions
): Promise<boolean> {
  if (permissions.length === 0) {
    return false;
  }

  const auth =
    await getAuthContext(req);

  for (const permission of permissions) {
    const result =
      await checkPermissionService({
        auth,
        permission,
        facilityId:
          options?.facilityId ?? null,
        departmentId:
          options?.departmentId ?? null,
      });

    if (result.allowed) {
      return true;
    }
  }

  return false;
}

export async function requireAllPermissions(
  req: NextRequest,
  permissions: PermissionCode[],
  options?: AuthorizationOptions
) {
  if (permissions.length === 0) {
    throw new Error(
      'requireAllPermissions requires at least one permission.'
    );
  }

  const auth =
    await getAuthContext(req);

  for (const permission of permissions) {
    const result =
      await checkPermissionService({
        auth,
        permission,
        facilityId:
          options?.facilityId ?? null,
        departmentId:
          options?.departmentId ?? null,
      });

    if (!result.allowed) {
      throw new ForbiddenError(
        `You do not have all required permissions. Missing permission: '${permission}'.`
      );
    }
  }

  return auth;
}

export async function checkAllPermissions(
  req: NextRequest,
  permissions: PermissionCode[],
  options?: AuthorizationOptions
): Promise<boolean> {
  if (permissions.length === 0) {
    return true;
  }

  const auth =
    await getAuthContext(req);

  for (const permission of permissions) {
    const result =
      await checkPermissionService({
        auth,
        permission,
        facilityId:
          options?.facilityId ?? null,
        departmentId:
          options?.departmentId ?? null,
      });

    if (!result.allowed) {
      return false;
    }
  }

  return true;
}

export function buildAuthorizationScope(
  options?: AuthorizationOptions
) {
  return {
    facilityId:
      options?.facilityId ?? null,
    departmentId:
      options?.departmentId ?? null,
  };
}

export function isAnyPermissionRequirement(
  value: unknown
): value is AnyPermissionRequirement {
  if (
    typeof value !== 'object' ||
    value === null
  ) {
    return false;
  }

  if (!('permissions' in value)) {
    return false;
  }

  const permissions =
    value.permissions;

  return (
    Array.isArray(permissions) &&
    permissions.every(
      (permission) =>
        typeof permission === 'string'
    )
  );
}

export function isAllPermissionRequirement(
  value: unknown
): value is AllPermissionRequirement {
  if (
    typeof value !== 'object' ||
    value === null
  ) {
    return false;
  }

  if (!('permissions' in value)) {
    return false;
  }

  const permissions =
    value.permissions;

  return (
    Array.isArray(permissions) &&
    permissions.every(
      (permission) =>
        typeof permission === 'string'
    )
  );
}