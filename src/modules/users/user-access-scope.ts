export type UserRoleAssignmentScope = {
  roleOrganizationId: string | null | undefined;
  activeOrganizationId: string;
  activeOrganizationName: string;
  facilityId: string | null;
  departmentId: string | null;
};

export function describeUserRoleAssignmentScope(scope: UserRoleAssignmentScope) {
  const organization = scope.roleOrganizationId === undefined
    ? 'Role organization: unavailable'
    : scope.roleOrganizationId === null
      ? `Role organization: global role (used in ${scope.activeOrganizationName})`
      : scope.roleOrganizationId === scope.activeOrganizationId
        ? `Role organization: ${scope.activeOrganizationName} (${scope.roleOrganizationId})`
        : `Role organization ID: ${scope.roleOrganizationId}`;

  return {
    organization,
    facility: scope.facilityId ? `ID ${scope.facilityId}` : 'All facilities',
    department: scope.departmentId
      ? `ID ${scope.departmentId}`
      : scope.facilityId
        ? 'All departments in assigned facility'
        : 'All departments',
  };
}
