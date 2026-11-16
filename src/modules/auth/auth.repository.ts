import { query } from '@/lib/database';

import type {
  AppUserAccount,
  SupabaseAuthUser,
} from './auth.types';

interface AppUserRow {
  id: string;
  auth_user_id: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  last_login_at: Date | string | null;
  locale: string | null;
  metadata: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(
  value: Date | string
): string {
  return value instanceof Date
    ? value.toISOString()
    : String(value);
}

function parseMetadata(
  value: unknown
): Record<string, unknown> {
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    return value as Record<string, unknown>;
  }

  return {};
}

function stringValue(
  value: unknown
): string | null {
  if (
    value === null ||
    value === undefined
  ) {
    return null;
  }

  const result =
    String(value).trim();

  return result.length > 0
    ? result
    : null;
}

function mapRow(
  row: AppUserRow
): AppUserAccount {
  const metadata =
    parseMetadata(row.metadata);

  return {
    id: row.id,
    authUserId:
      row.auth_user_id ?? '',
    username: row.username,
    email: row.email,
    phone: row.phone,
    status: row.status,
    organizationId:
      stringValue(
        metadata.organizationId
      ),
    facilityId:
      stringValue(
        metadata.facilityId
      ),
    patientId:
      stringValue(
        metadata.patientId
      ),
    patientNumber:
      stringValue(
        metadata.patientNumber
      ),
    displayName:
      stringValue(
        metadata.displayName
      ),
    locale: row.locale,
    metadata,
    createdAt:
      toIso(row.created_at),
    updatedAt:
      toIso(row.updated_at),
  };
}

export async function findAppUserByAuthUserId(
  authUserId: string
): Promise<AppUserAccount | null> {
  const result =
    await query<AppUserRow>(
      `
        SELECT
          id,
          auth_user_id,
          username,
          email,
          phone,
          status,
          last_login_at,
          locale,
          metadata,
          created_at,
          updated_at
        FROM hms.app_users
        WHERE auth_user_id = $1
        LIMIT 1;
      `,
      [authUserId]
    );

  const row =
    result.rows[0];

  return row
    ? mapRow(row)
    : null;
}

export async function findAppUserByIdentifier(
  identifier: string
): Promise<AppUserAccount | null> {
  const result =
    await query<AppUserRow>(
      `
        SELECT
          id,
          auth_user_id,
          username,
          email,
          phone,
          status,
          last_login_at,
          locale,
          metadata,
          created_at,
          updated_at
        FROM hms.app_users
        WHERE
          LOWER(email) = LOWER($1)
          OR phone = $1
          OR username = $1
        ORDER BY created_at ASC
        LIMIT 1;
      `,
      [identifier.trim()]
    );

  const row =
    result.rows[0];

  return row
    ? mapRow(row)
    : null;
}

export async function createAppUser(
  user: SupabaseAuthUser,
  input: {
    fullName: string;
    phone: string;
    email?: string | null;
    locale?: string | null;
    metadata?: Record<string, unknown>;
  }
): Promise<AppUserAccount> {
  const metadata = {
    ...(input.metadata ?? {}),
    displayName:
      input.fullName.trim(),
  };

  const username =
    `patient_${user.id
      .replaceAll('-', '')
      .slice(0, 16)}`;

  const result =
    await query<AppUserRow>(
      `
        INSERT INTO hms.app_users (
          auth_user_id,
          username,
          email,
          phone,
          status,
          last_login_at,
          locale,
          metadata
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          'active',
          NULL,
          COALESCE($5, 'en'),
          $6
        )
        RETURNING
          id,
          auth_user_id,
          username,
          email,
          phone,
          status,
          last_login_at,
          locale,
          metadata,
          created_at,
          updated_at;
      `,
      [
        user.id,
        username,
        input.email ??
          user.email ??
          null,
        input.phone ||
          user.phone ||
          null,
        input.locale ??
          'en',
        metadata,
      ]
    );

  const row =
    result.rows[0];

  if (!row) {
    throw new Error(
      'Application user could not be created.'
    );
  }

  return mapRow(row);
}

export async function upsertAppUser(
  user: SupabaseAuthUser,
  input: {
    fullName?: string | null;
    phone?: string | null;
    email?: string | null;
    locale?: string | null;
    metadata?: Record<string, unknown>;
  }
): Promise<AppUserAccount> {
  const existing =
    await findAppUserByAuthUserId(
      user.id
    );

  if (!existing) {
    return createAppUser(
      user,
      {
        fullName:
          input.fullName ??
          stringValue(
            user.user_metadata
              ?.full_name
          ) ??
          'Patient',
        phone:
          input.phone ??
          user.phone ??
          '',
        email:
          input.email ??
          user.email ??
          null,
        locale:
          input.locale ??
          'en',
        metadata:
          input.metadata,
      }
    );
  }

  const existingMetadata =
    existing.metadata ?? {};

  const nextMetadata = {
    ...existingMetadata,
    ...(input.metadata ?? {}),
    ...(input.fullName
      ? {
          displayName:
            input.fullName,
        }
      : {}),
  };

  const result =
    await query<AppUserRow>(
      `
        UPDATE hms.app_users
        SET
          email = COALESCE(
            $2,
            email
          ),
          phone = COALESCE(
            $3,
            phone
          ),
          locale = COALESCE(
            $4,
            locale
          ),
          metadata = $5,
          last_login_at = NOW(),
          updated_at = NOW()
        WHERE auth_user_id = $1
        RETURNING
          id,
          auth_user_id,
          username,
          email,
          phone,
          status,
          last_login_at,
          locale,
          metadata,
          created_at,
          updated_at;
      `,
      [
        user.id,
        input.email ??
          user.email ??
          null,
        input.phone ??
          user.phone ??
          null,
        input.locale ??
          null,
        nextMetadata,
      ]
    );

  const row =
    result.rows[0];

  if (!row) {
    throw new Error(
      'Application user could not be updated.'
    );
  }

  return mapRow(row);
}

export async function updateAppUserMetadata(
  authUserId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  await query(
    `
      UPDATE hms.app_users
      SET
        metadata =
          COALESCE(metadata, '{}'::jsonb)
          || $2::jsonb,
        updated_at = NOW()
      WHERE auth_user_id = $1;
    `,
    [
      authUserId,
      JSON.stringify(metadata),
    ]
  );
}

export async function updateLastLogin(
  authUserId: string
): Promise<void> {
  await query(
    `
      UPDATE hms.app_users
      SET
        last_login_at = NOW(),
        updated_at = NOW()
      WHERE auth_user_id = $1;
    `,
    [authUserId]
  );
}

export async function deactivateAppUser(
  authUserId: string
): Promise<void> {
  await query(
    `
      UPDATE hms.app_users
      SET
        status = 'inactive',
        updated_at = NOW()
      WHERE auth_user_id = $1;
    `,
    [authUserId]
  );
}