/**
 * src/modules/users/user.types.ts
 *
 * Types for the existing hms.app_users table.
 *
 * Phase 5C purpose:
 * - Represent application users
 * - Support Supabase Auth ↔ app_users linking
 * - Support Staff ↔ app_users linking through staff.user_id
 *
 * No organization_id is added because it does not exist
 * on hms.app_users.
 */

/**
 * Raw PostgreSQL row from hms.app_users.
 */
export interface AppUserRow {
  id: string;
  auth_user_id: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  last_login_at: Date | null;
  locale: string | null;
  metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

/** Authenticated tenant context used to attribute user-management audit events. */
export interface UserMutationContext {
  userId: string;
  organizationId: string;
}

/**
 * API/domain representation of an application user.
 */
export interface AppUser {
  id: string;
  authUserId: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  lastLoginAt: string | null;
  locale: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/**
 * DTO for creating an application user.
 *
 * id, created_at and updated_at are database generated.
 */
export interface CreateAppUserDTO {
  authUserId?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  status?: string;
  lastLoginAt?: string | null;
  locale?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * DTO for updating an application user.
 */
export type UpdateAppUserDTO = Partial<CreateAppUserDTO>;

/**
 * Search/filter parameters for application users.
 */
export interface AppUserSearchParams {
  q?: string;
  status?: string;
  page?: number;
  limit?: number;
}

/**
 * Paginated application-user result.
 */
export interface AppUserListResult {
  data: AppUser[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface OrganizationUserRow {
  id: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
  display_name: string;
  staff_id: string;
  employee_number: string | null;
  employment_status: string;
  roles: OrganizationUserRoleSummary[];
  effective_permissions?: string[];
  total_count?: string | number;
}

export interface OrganizationUserRoleSummary {
  assignmentId: string;
  roleId: string;
  code: string;
  name: string;
  description: string | null;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
}

export interface OrganizationUser {
  id: string;
  displayName: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  staff: {
    id: string;
    employeeNumber: string | null;
    employmentStatus: string;
  };
  roles?: OrganizationUserRoleSummary[];
  effectivePermissions?: string[];
}

export interface OrganizationUserListResult {
  data: OrganizationUser[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    statuses: string[];
  };
}
