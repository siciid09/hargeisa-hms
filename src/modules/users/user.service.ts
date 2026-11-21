/**
 * src/modules/users/user.service.ts
 *
 * Business logic for application users and Staff ↔ User linking.
 */

import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  AppUser,
  AppUserListResult,
  CreateAppUserDTO,
  OrganizationUser,
  OrganizationUserListResult,
  OrganizationUserRow,
  UpdateAppUserDTO,
  UserMutationContext,
} from './user.types';

import {
  appUserSearchSchema,
  createAppUserSchema,
  updateAppUserSchema,
} from './user.validation';

import * as repository from './user.repository';

import { mapAppUserRowToDomain } from './user.mapper';

/**
 * Safely identifies PostgreSQL constraint errors.
 */
interface PostgreSQLError {
  code?: string;
  constraint?: string;
}

function isPostgreSQLError(
  error: unknown
): error is PostgreSQLError {
  return (
    typeof error === 'object' &&
    error !== null &&
    ('code' in error || 'constraint' in error)
  );
}

/**
 * ============================================================
 * USER CRUD
 * ============================================================
 */

/**
 * Creates an application user.
 *
 * Note:
 * app_users is global in the existing schema.
 * Organization ownership is established when the account
 * is linked to a Staff record.
 */
export async function createAppUserService(
  payload: unknown,
  context: UserMutationContext
): Promise<AppUser> {
  const validationResult =
    createAppUserSchema.safeParse(payload);

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid application user data',
      validationResult.error.issues
    );
  }

  const data: CreateAppUserDTO =
    validationResult.data;

  try {
    const row =
      await repository.createAppUser(data, context);

    return mapAppUserRowToDomain(row);
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'An application user with the supplied unique value already exists.'
      );
    }

    throw error;
  }
}

/**
 * Gets an application user inside the authenticated
 * organization.
 */
export async function getAppUserService(
  organizationId: string,
  userId: string
): Promise<AppUser> {
  const row =
    await repository.findAppUserByIdForOrganization(
      organizationId,
      userId
    );

  if (!row) {
    throw new NotFoundError(
      `Application user '${userId}' was not found.`
    );
  }

  return mapAppUserRowToDomain(row);
}

/**
 * Searches application users linked to staff inside
 * the authenticated organization.
 */
export async function searchAppUsersService(
  organizationId: string,
  queryParams: unknown
): Promise<AppUserListResult> {
  const validationResult =
    appUserSearchSchema.safeParse(
      queryParams
    );

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid user search parameters',
      validationResult.error.issues
    );
  }

  const {
    q,
    status,
    page,
    limit,
  } = validationResult.data;

  const offset =
    (page - 1) * limit;

  const {
    rows,
    total,
  } = await repository.searchAppUsers(
    organizationId,
    q,
    status,
    limit,
    offset
  );

  return {
    data: rows.map(
      mapAppUserRowToDomain
    ),
    meta: {
      total,
      page,
      limit,
      totalPages:
        Math.ceil(total / limit),
    },
  };
}

/**
 * Updates a user linked to the authenticated organization.
 */
export async function updateAppUserService(
  context: UserMutationContext,
  userId: string,
  payload: unknown
): Promise<AppUser> {
  // Status and the sign-in link change only through the audited account actions
  // (suspend / reactivate in user-account-admin.ts), which also block or unblock sign-in.
  if (payload && typeof payload === 'object' && ['status', 'authUserId', 'lastLoginAt'].some((key) => key in payload)) {
    throw new ValidationError('Account status and sign-in details change through Suspend / Reactivate, not this update.');
  }

  const validationResult =
    updateAppUserSchema.safeParse(
      payload
    );

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid application user update data',
      validationResult.error.issues
    );
  }

  const data: UpdateAppUserDTO =
    validationResult.data;

  try {
    const updatedUser =
      await repository.updateAppUserForOrganization(
        context,
        userId,
        data
      );

    if (!updatedUser) {
      throw new NotFoundError(
        `Application user '${userId}' was not found.`
      );
    }

    return mapAppUserRowToDomain(
      updatedUser
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'The updated application user conflicts with an existing unique value.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * STAFF ↔ USER LINKING
 * ============================================================
 */

/**
 * Gets the application user linked to a Staff member.
 */
/**
 * Gets the application user linked to a Staff member.
 *
 * Security:
 * - Staff must first be proven to belong to the authenticated organization.
 * - If Staff exists but has no linked account, return null.
 * - If Staff belongs to another organization, return 404.
 */
export async function getUserForStaffService(
  organizationId: string,
  staffId: string
): Promise<AppUser | null> {
  /**
   * The repository does not currently expose findStaffById().
   * We therefore verify Staff ownership with the dedicated
   * organization-scoped repository function.
   */
  const staffExists =
    await repository.findStaffForOrganization(
      organizationId,
      staffId
    );

  if (!staffExists) {
    throw new NotFoundError(
      `Staff member '${staffId}' was not found.`
    );
  }

  /**
   * Staff exists in this organization.
   * Now determine whether an app user is linked.
   */
  const user =
    await repository.getUserForStaff(
      organizationId,
      staffId
    );

  return user
    ? mapAppUserRowToDomain(user)
    : null;
}

/**
 * Links an existing application user to Staff.
 */
export async function linkUserToStaffService(
  context: UserMutationContext,
  staffId: string,
  appUserId: string
): Promise<AppUser> {
  try {
    const linkedUser =
      await repository.linkUserToStaff(
        context,
        staffId,
        appUserId
      );

    if (!linkedUser) {
      throw new NotFoundError(
        'Staff member or application user was not found.'
      );
    }

    return mapAppUserRowToDomain(
      linkedUser
    );
  } catch (error: unknown) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    if (error instanceof Error) {
      /**
       * Repository uses explicit business errors
       * for existing user/staff links.
       */
      if (
        error.message.includes(
          'already linked'
        )
      ) {
        throw new ConflictError(
          error.message
        );
      }
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'This application user is already linked to another staff member.'
      );
    }

    throw error;
  }
}

/**
 * Unlinks the application user from Staff.
 *
 * The application-user record remains in app_users.
 */
export async function unlinkUserFromStaffService(
  context: UserMutationContext,
  staffId: string
): Promise<void> {
  const unlinked =
    await repository.unlinkUserFromStaff(
      context,
      staffId
    );

  if (!unlinked) {
    throw new NotFoundError(
      `Staff member '${staffId}' was not found.`
    );
  }
}

function mapOrganizationUserRow(
  row: OrganizationUserRow,
  includeRoles: boolean,
  includeEffectivePermissions = false
): OrganizationUser {
  const user: OrganizationUser = {
    id: row.id,
    displayName: row.display_name,
    username: row.username,
    email: row.email,
    phone: row.phone,
    status: row.status,
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    staff: {
      id: row.staff_id,
      employeeNumber: row.employee_number,
      employmentStatus: row.employment_status,
    },
  };
  if (includeRoles) user.roles = row.roles ?? [];
  if (includeEffectivePermissions) user.effectivePermissions = row.effective_permissions ?? [];
  return user;
}

export async function searchOrganizationUserAccessService(
  organizationId: string,
  queryParams: unknown,
  includeRoles: boolean
): Promise<OrganizationUserListResult> {
  const validationResult = appUserSearchSchema.safeParse(queryParams);
  if (!validationResult.success) {
    throw new ValidationError('Invalid user search parameters', validationResult.error.issues);
  }

  const { q, status, roleId, page, limit } = validationResult.data;
  const { rows, total, statuses } = await repository.searchOrganizationUserAccess(
    organizationId,
    q?.trim() || undefined,
    status,
    roleId,
    includeRoles,
    limit,
    (page - 1) * limit
  );
  return {
    data: rows.map((row) => mapOrganizationUserRow(row, includeRoles)),
    meta: { total, page, limit, totalPages: Math.ceil(total / limit), statuses },
  };
}

export async function getOrganizationUserAccessService(
  organizationId: string,
  userId: string,
  includeRoles: boolean,
  includeEffectivePermissions: boolean
): Promise<OrganizationUser> {
  const row = await repository.findOrganizationUserAccess(
    organizationId,
    userId,
    includeRoles,
    includeEffectivePermissions
  );
  if (!row) throw new NotFoundError('User was not found in this organization.');
  return mapOrganizationUserRow(row, includeRoles, includeEffectivePermissions);
}
