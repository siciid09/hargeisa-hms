const TENANT_FORBIDDEN_PERMISSION_CODES = new Set([
  'permissions.create',
  'permissions.update',
  'permissions.delete',
]);

/** Tenant roles may receive approved permissions, but never catalog write access. */
export function isPermissionAssignableToOrganizationRole(
  permissionCode: string
): boolean {
  return !TENANT_FORBIDDEN_PERMISSION_CODES.has(permissionCode);
}

export function arePermissionsAssignableToOrganizationRole(
  permissionCodes: readonly string[]
): boolean {
  return permissionCodes.every(isPermissionAssignableToOrganizationRole);
}
