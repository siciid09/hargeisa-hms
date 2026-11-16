/**
 * src/modules/users/user.mapper.ts
 *
 * Converts PostgreSQL app_users rows into API/domain objects.
 *
 * No SQL.
 * No business logic.
 */

import {
  AppUser,
  AppUserRow,
} from './user.types';

/**
 * Maps a nullable PostgreSQL timestamp to an ISO string.
 */
function mapDateTime(
  value: Date | null
): string | null {
  return value
    ? value.toISOString()
    : null;
}

/**
 * Maps hms.app_users → AppUser.
 */
export function mapAppUserRowToDomain(
  row: AppUserRow
): AppUser {
  return {
    id: row.id,

    authUserId:
      row.auth_user_id,

    username:
      row.username,

    email:
      row.email,

    phone:
      row.phone,

    status:
      row.status,

    lastLoginAt:
      mapDateTime(row.last_login_at),

    locale:
      row.locale,

    metadata:
      row.metadata ?? {},

    createdAt:
      row.created_at.toISOString(),

    updatedAt:
      row.updated_at.toISOString(),
  };
}