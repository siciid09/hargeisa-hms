import type {
  AuthResult,
  AppUserAccount,
  SupabaseAuthUser,
  SupabaseErrorPayload,
  SupabaseSession,
} from './auth.types';

import {
  createAppUser,
  findAppUserByAuthUserId,
  upsertAppUser,
  updateLastLogin,
} from './auth.repository';

interface SupabaseRequestOptions {
  method:
    | 'GET'
    | 'POST'
    | 'PUT'
    | 'PATCH'
    | 'DELETE';

  path: string;

  body?: unknown;

  accessToken?: string;

  serviceRole?: boolean;
}

export class AuthServiceError
  extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor({
    message,
    statusCode = 500,
    code = 'AUTH_ERROR',
  }: {
    message: string;
    statusCode?: number;
    code?: string;
  }) {
    super(message);

    this.name =
      'AuthServiceError';

    this.statusCode =
      statusCode;

    this.code = code;
  }
}

function requiredEnv(
  names: string[]
): string {
  for (const name of names) {
    const value =
      process.env[name];

    if (
      value &&
      value.trim().length > 0
    ) {
      return value.trim();
    }
  }

  throw new AuthServiceError({
    message:
      `Missing server environment variable: ${names.join(' or ')}`,
    statusCode: 500,
    code:
      'AUTH_CONFIGURATION_ERROR',
  });
}

function supabaseUrl(): string {
  return requiredEnv([
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
  ]).replace(/\/+$/, '');
}

function supabaseAnonKey(): string {
  return requiredEnv([
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  ]);
}

function supabaseServiceRoleKey(): string {
  return requiredEnv([
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SERVICE_KEY',
  ]);
}

async function readSupabaseError(
  response: Response
): Promise<
  SupabaseErrorPayload
> {
  try {
    const json =
      await response.json();

    if (
      json &&
      typeof json === 'object'
    ) {
      return json as SupabaseErrorPayload;
    }
  } catch (_) {}

  return {};
}

function mapSupabaseError(
  status: number,
  error:
    SupabaseErrorPayload
): AuthServiceError {
const rawMessage =
  error.message ??
  error.msg ??
  error.error ??
  'Authentication request failed.';

  const code =
    error.error_code ??
    error.code ??
    'AUTH_REQUEST_FAILED';

  let message =
    rawMessage;

  if (status === 400) {
    message =
      rawMessage ||
      'Invalid authentication request.';
  }

  if (status === 401) {
    message =
      rawMessage ||
      'Invalid email, phone number, or password.';
  }

  if (
    code ===
    'user_already_exists'
  ) {
    message =
      'An account with these details already exists.';
  }

  if (
    code ===
    'email_exists'
  ) {
    message =
      'An account with this email already exists.';
  }

  if (
    code ===
    'phone_exists'
  ) {
    message =
      'An account with this phone number already exists.';
  }

  return new AuthServiceError({
    message,
    statusCode:
      status >= 400
        ? status
        : 500,
    code,
  });
}

async function supabaseRequest<T>({
  method,
  path,
  body,
  accessToken,
  serviceRole = false,
}: SupabaseRequestOptions): Promise<T | null> {
  const headers: HeadersInit = {
    apikey: serviceRole
      ? supabaseServiceRoleKey()
      : supabaseAnonKey(),
    Accept:
      'application/json',
  };

  if (body !== undefined) {
    headers[
      'Content-Type'
    ] = 'application/json';
  }

  if (accessToken) {
    headers.Authorization =
      `Bearer ${accessToken}`;
  } else if (serviceRole) {
    headers.Authorization =
      `Bearer ${supabaseServiceRoleKey()}`;
  }

  // Supabase Auth is reached over the internet; a dropped connection ("fetch failed") is retried
  // twice before the user is told the sign-in service could not be reached (503, not a 500).
  let response: Response | null = null;
  for (let attempt = 0; attempt < 3 && !response; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * 700));
    try {
      response = await fetch(
        `${supabaseUrl()}${path}`,
        {
          method,
          headers,
          body:
            body === undefined
              ? undefined
              : JSON.stringify(body),
          cache: 'no-store',
        }
      );
    } catch (networkError) {
      if (attempt === 2) {
        throw new AuthServiceError({ message: 'The sign-in service could not be reached. Check the internet connection and try again.', statusCode: 503, code: 'AUTH_SERVICE_UNREACHABLE' });
      }
    }
  }
  if (!response) throw new AuthServiceError({ message: 'The sign-in service could not be reached. Check the internet connection and try again.', statusCode: 503, code: 'AUTH_SERVICE_UNREACHABLE' });

  if (!response.ok) {
    const error =
      await readSupabaseError(
        response
      );

    throw mapSupabaseError(
      response.status,
      error
    );
  }

  if (response.status === 204) {
    return null;
  }

  const text =
    await response.text();

  if (!text.trim()) {
    return null;
  }

  try {
    return JSON.parse(text) as T;
  } catch (_) {
    throw new AuthServiceError({
      message:
        'Authentication server returned an invalid response.',
      statusCode: 502,
      code:
        'AUTH_INVALID_RESPONSE',
    });
  }
}

function identifierType(
  identifier: string
): 'email' | 'phone' {
  return identifier.includes(
    '@'
  )
    ? 'email'
    : 'phone';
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

function readMetadataString(
  user: SupabaseAuthUser | null,
  account:
    | AppUserAccount
    | null,
  key: string
): string | null {
  return (
    stringValue(
      account
        ?.metadata?.[key]
    ) ??
    stringValue(
      user
        ?.user_metadata?.[key]
    )
  );
}

function buildAuthResult({
  session,
  user,
  account,
}: {
  session:
    | SupabaseSession
    | null;
  user:
    | SupabaseAuthUser
    | null;
  account:
    | AppUserAccount
    | null;
}): AuthResult {
  return {
    accessToken:
      stringValue(
        session?.access_token
      ),
    refreshToken:
      stringValue(
        session?.refresh_token
      ),
    expiresIn:
      session?.expires_in ??
      null,
    expiresAt:
      session?.expires_at ??
      null,
    tokenType:
      stringValue(
        session?.token_type
      ),

    userId:
      stringValue(
        user?.id
      ),

    patientId:
      account?.patientId ??
      readMetadataString(
        user,
        account,
        'patientId'
      ),

    organizationId:
      account?.organizationId ??
      readMetadataString(
        user,
        account,
        'organizationId'
      ),

    facilityId:
      account?.facilityId ??
      readMetadataString(
        user,
        account,
        'facilityId'
      ),

    displayName:
      account?.displayName ??
      readMetadataString(
        user,
        account,
        'full_name'
      ) ??
      readMetadataString(
        user,
        account,
        'displayName'
      ),

    patientNumber:
      account?.patientNumber ??
      readMetadataString(
        user,
        account,
        'patientNumber'
      ),

    email:
      account?.email ??
      stringValue(
        user?.email
      ),

    phone:
      account?.phone ??
      stringValue(
        user?.phone
      ),

    user,
    account,
    mustChangePassword: user?.app_metadata?.must_change_password === true,
  };
}

export async function login(
  input: {
    identifier: string;
    password: string;
  }
): Promise<AuthResult> {
  const identifier =
    input.identifier.trim();

  const type =
    identifierType(
      identifier
    );

  const session =
    await supabaseRequest<
      SupabaseSession
    >({
      method: 'POST',
      path:
        '/auth/v1/token?grant_type=password',
      body: {
        [type]: identifier,
        password:
          input.password,
      },
    });

  const user =
    session?.user ?? null;

  if (
    !session?.access_token ||
    !user?.id
  ) {
    throw new AuthServiceError({
      message:
        'Authentication succeeded without a valid session.',
      statusCode: 502,
      code:
        'AUTH_SESSION_MISSING',
    });
  }

  // Existing HMS identities may have manager, staff, or patient metadata.
  // Login must not rewrite an existing account's name to the patient fallback.
  const account =
    await findAppUserByAuthUserId(user.id) ??
    await upsertAppUser(
      user,
      {
        phone:
          user.phone ??
          null,
        email:
          user.email ??
          null,
        fullName:
          stringValue(
            user.user_metadata
              ?.full_name
          ) ??
          stringValue(
            user.user_metadata
              ?.displayName
          ) ??
          'Patient',
      }
    );

  await updateLastLogin(
    user.id
  );

  return buildAuthResult({
    session,
    user,
    account,
  });
}

export async function register(
  input: {
    fullName: string;
    phone: string;
    email?: string | null;
    password: string;
    dateOfBirth?: string | null;
    sex?: string | null;
    address?: string | null;
    emergencyContactName?: string | null;
    emergencyContactPhone?: string | null;
  }
): Promise<AuthResult> {
  const email =
    input.email?.trim() || null;

  const phone =
    input.phone.trim();

  const payload: Record<
    string,
    unknown
  > = {
    password:
      input.password,

    data: {
      full_name:
        input.fullName.trim(),
      phone,
      date_of_birth:
        input.dateOfBirth ??
        null,
      sex:
        input.sex ??
        null,
      address:
        input.address ??
        null,
      emergency_contact_name:
        input.emergencyContactName ??
        null,
      emergency_contact_phone:
        input.emergencyContactPhone ??
        null,
    },
  };

  if (email) {
    payload.email = email;
  } else {
    payload.phone = phone;
  }

  const session =
    await supabaseRequest<
      SupabaseSession
    >({
      method: 'POST',
      path:
        '/auth/v1/signup',
      body: payload,
    });

  const user =
    session?.user ?? null;

  if (!user?.id) {
    throw new AuthServiceError({
      message:
        'Account creation did not return a valid user.',
      statusCode: 502,
      code:
        'AUTH_USER_MISSING',
    });
  }

  const account =
    await upsertAppUser(
      user,
      {
        fullName:
          input.fullName,
        phone,
        email,
        metadata: {
          dateOfBirth:
            input.dateOfBirth ??
            null,
          sex:
            input.sex ??
            null,
          address:
            input.address ??
            null,
          emergencyContactName:
            input.emergencyContactName ??
            null,
          emergencyContactPhone:
            input.emergencyContactPhone ??
            null,
        },
      }
    );

  return buildAuthResult({
    session,
    user,
    account,
  });
}

export async function refresh(
  refreshToken: string
): Promise<AuthResult> {
  const session =
    await supabaseRequest<
      SupabaseSession
    >({
      method: 'POST',
      path:
        '/auth/v1/token?grant_type=refresh_token',
      body: {
        refresh_token:
          refreshToken.trim(),
      },
    });

  const user =
    session?.user ?? null;

  if (
    !session?.access_token
  ) {
    throw new AuthServiceError({
      message:
        'Session refresh did not return an access token.',
      statusCode: 502,
      code:
        'AUTH_REFRESH_MISSING',
    });
  }

  let account:
    | AppUserAccount
    | null = null;

  if (user?.id) {
    account =
      await findAppUserByAuthUserId(
        user.id
      );

    if (account) {
      await updateLastLogin(
        user.id
      );
    }
  }

  return buildAuthResult({
    session,
    user,
    account,
  });
}

export async function logout(
  accessToken: string
): Promise<void> {
  if (
    !accessToken.trim()
  ) {
    return;
  }

  await supabaseRequest({
    method: 'POST',
    path:
      '/auth/v1/logout',
    accessToken:
      accessToken.trim(),
  });
}

export async function getCurrentUser(
  accessToken: string
): Promise<AuthResult> {
  if (
    !accessToken.trim()
  ) {
    throw new AuthServiceError({
      message:
        'Authorization token is required.',
      statusCode: 401,
      code:
        'MISSING_ACCESS_TOKEN',
    });
  }

  const user =
    await supabaseRequest<
      SupabaseAuthUser
    >({
      method: 'GET',
      path:
        '/auth/v1/user',
      accessToken:
        accessToken.trim(),
    });

  if (!user?.id) {
    throw new AuthServiceError({
      message:
        'Authenticated user could not be loaded.',
      statusCode: 401,
      code:
        'AUTH_USER_NOT_FOUND',
    });
  }

  const account =
    await findAppUserByAuthUserId(
      user.id
    );

  return buildAuthResult({
    session: {
      access_token:
        accessToken,
    },
    user,
    account,
  });
}

export async function deleteAuthUser(
  authUserId: string
): Promise<void> {
  await supabaseRequest({
    method: 'DELETE',
    path:
      `/auth/v1/admin/users/${encodeURIComponent(
        authUserId
      )}`,
    serviceRole:
      true,
  });
}
