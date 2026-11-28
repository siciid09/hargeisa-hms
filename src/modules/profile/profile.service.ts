import { profileUpdateSchema, changePasswordSchema } from './profile.validation';
import {
  findAppUserByAuthUserId,
  findPatientById,
  getPatientStats,
  mapAppUser,
  mapPatient,
  updateAppUserProfile,
  updatePatientProfile,
  writeAuditLog,
} from './profile.repository';
import type {
  ChangePasswordDTO,
  ProfileData,
  ProfileUpdateDTO,
  ProfileUpdateResult,
} from './profile.types';

interface SupabaseAuthUser {
  id: string;
  email?: string | null;
  phone?: string | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: { must_change_password?: unknown } & Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string;
}

interface SupabaseError {
  error?: string;
  error_code?: string;
  msg?: string;
  message?: string;
}

export class ProfileServiceError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'ProfileServiceError';
  }
}

function getSupabaseConfig() {
  const supabaseUrl =
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey =
    process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !anonKey) {
    throw new ProfileServiceError(
      'SUPABASE_CONFIGURATION_ERROR',
      500,
      'Supabase authentication configuration is missing.',
    );
  }

  return {
    supabaseUrl: supabaseUrl.replace(/\/$/, ''),
    anonKey,
  };
}

async function supabaseJson<T>(options: {
  path: string;
  method: 'GET' | 'POST' | 'PUT';
  accessToken?: string;
  body?: Record<string, unknown>;
}): Promise<T> {
  const { supabaseUrl, anonKey } = getSupabaseConfig();

  const headers: Record<string, string> = {
    apikey: anonKey,
    Accept: 'application/json',
  };

  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }

  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  const response = await fetch(
    `${supabaseUrl}${options.path}`,
    {
      method: options.method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    },
  );

  const text = (await response.text()).trim();
  let payload: unknown = null;

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text };
    }
  }

  if (!response.ok) {
    const error = (payload ?? {}) as SupabaseError;
    const message =
      error.message ?? error.msg ?? error.error ?? 'Supabase request failed.';

    throw new ProfileServiceError(
      error.error_code ?? 'SUPABASE_REQUEST_FAILED',
      response.status,
      message,
    );
  }

  return payload as T;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function pickString(
  source: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string | null {
  if (!source) return null;

  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }

  return null;
}

function buildFullName(data: ProfileUpdateDTO, patient: ReturnType<typeof mapPatient> | null) {
  const firstName = data.firstName ?? patient?.firstName ?? '';
  const middleName = data.middleName !== undefined ? data.middleName : patient?.middleName;
  const lastName = data.lastName !== undefined ? data.lastName : patient?.lastName;

  return [firstName, middleName, lastName]
    .filter((value) => typeof value === 'string' && value.trim())
    .join(' ')
    .trim();
}

async function getAuthenticatedUser(accessToken: string): Promise<SupabaseAuthUser> {
  if (!accessToken.trim()) {
    throw new ProfileServiceError(
      'MISSING_ACCESS_TOKEN',
      401,
      'Authorization token is required.',
    );
  }

  return supabaseJson<SupabaseAuthUser>({
    path: '/auth/v1/user',
    method: 'GET',
    accessToken,
  });
}

function buildAccountMetadata(
  existing: Record<string, unknown>,
  data: ProfileUpdateDTO,
  fullName: string,
): Record<string, unknown> {
  const metadata = { ...existing };

  if (fullName) metadata.fullName = fullName;
  if (data.firstName !== undefined) metadata.firstName = data.firstName;
  if (data.middleName !== undefined) metadata.middleName = data.middleName;
  if (data.lastName !== undefined) metadata.lastName = data.lastName;
  if (data.preferredName !== undefined) metadata.preferredName = data.preferredName;
  if (data.sexAtBirth !== undefined) metadata.sexAtBirth = data.sexAtBirth;
  if (data.genderIdentity !== undefined) metadata.genderIdentity = data.genderIdentity;
  if (data.dateOfBirth !== undefined) metadata.dateOfBirth = data.dateOfBirth;
  if (data.maritalStatus !== undefined) metadata.maritalStatus = data.maritalStatus;
  if (data.nationality !== undefined) metadata.nationality = data.nationality;
  if (data.occupation !== undefined) metadata.occupation = data.occupation;
  if (data.preferredLanguage !== undefined) metadata.preferredLanguage = data.preferredLanguage;
  if (data.address !== undefined) metadata.address = data.address;
  if (data.emergencyContactName !== undefined) {
    metadata.emergencyContactName = data.emergencyContactName;
  }
  if (data.emergencyContactPhone !== undefined) {
    metadata.emergencyContactPhone = data.emergencyContactPhone;
  }

  return metadata;
}

function buildPatientMetadata(
  existing: Record<string, unknown>,
  data: ProfileUpdateDTO,
): Record<string, unknown> {
  const metadata = { ...existing };

  if (data.address !== undefined) metadata.address = data.address;
  if (data.emergencyContactName !== undefined) {
    metadata.emergencyContactName = data.emergencyContactName;
  }
  if (data.emergencyContactPhone !== undefined) {
    metadata.emergencyContactPhone = data.emergencyContactPhone;
  }

  return metadata;
}

async function loadProfile(accessToken: string): Promise<ProfileData> {
  const authUser = await getAuthenticatedUser(accessToken);
  const appUser = await findAppUserByAuthUserId(authUser.id);

  if (!appUser) {
    throw new ProfileServiceError(
      'APPLICATION_ACCOUNT_NOT_FOUND',
      404,
      'Application account is not linked to this authentication account.',
    );
  }

  const accountMetadata = appUser.metadata ?? {};
  const authMetadata = authUser.user_metadata ?? {};
  const patientId = pickString(accountMetadata, 'patientId', 'patient_id');

  let patient = null;
  let stats = { appointmentsCount: 0, visitsCount: 0 };

  if (patientId) {
    const row = await findPatientById(patientId);
    if (row) {
      patient = mapPatient(row);
      stats = await getPatientStats(patientId);
    }
  }

  const displayName =
    pickString(accountMetadata, 'fullName', 'full_name') ??
    pickString(authMetadata, 'full_name', 'fullName') ??
    null;

  const account = mapAppUser(appUser);

  return {
    account: {
      ...account,
      email: authUser.email ?? account.email,
      phone: authUser.phone ?? account.phone,
      displayName,
      address:
        pickString(accountMetadata, 'address') ?? null,
      emergencyContactName:
        pickString(accountMetadata, 'emergencyContactName', 'emergency_contact_name'),
      emergencyContactPhone:
        pickString(accountMetadata, 'emergencyContactPhone', 'emergency_contact_phone'),
    },
    patient,
    stats,
  };
}

export async function getProfileService(
  accessToken: string,
): Promise<ProfileData> {
  return loadProfile(accessToken);
}

export async function updateProfileService(
  accessToken: string,
  payload: unknown,
): Promise<ProfileUpdateResult> {
  const validation = profileUpdateSchema.safeParse(payload);

  if (!validation.success) {
    throw new ProfileServiceError(
      'VALIDATION_ERROR',
      422,
      validation.error.issues[0]?.message ?? 'Invalid profile update data.',
    );
  }

  const data = validation.data;
  const authUser = await getAuthenticatedUser(accessToken);
  const appUser = await findAppUserByAuthUserId(authUser.id);

  if (!appUser) {
    throw new ProfileServiceError(
      'APPLICATION_ACCOUNT_NOT_FOUND',
      404,
      'Application account is not linked to this authentication account.',
    );
  }

  const accountMetadata = appUser.metadata ?? {};
  const patientId = pickString(accountMetadata, 'patientId', 'patient_id');
  const patientRow = patientId ? await findPatientById(patientId) : null;
  const oldProfile = await loadProfile(accessToken);
  const patient = patientRow ? mapPatient(patientRow) : null;
  const fullName = buildFullName(data, patient);

  const authUserMetadata = asObject(authUser.user_metadata);
  const nextAuthMetadata = {
    ...authUserMetadata,
    ...buildAccountMetadata({}, data, fullName),
  };

  const requestedEmail = data.email !== undefined ? data.email : null;
  const requestedPhone = data.phone !== undefined ? data.phone : null;
  const emailChanged = requestedEmail !== null && requestedEmail !== (authUser.email ?? '');
  const phoneChanged = requestedPhone !== null && requestedPhone !== (authUser.phone ?? '');

  let updatedAuthUser = authUser;
  let emailPending: string | null = null;
  let phonePending: string | null = null;

  if (emailChanged || phoneChanged || Object.keys(nextAuthMetadata).length > 0) {
    const authPayload: Record<string, unknown> = {
      data: nextAuthMetadata,
    };

    if (emailChanged) authPayload.email = requestedEmail;
    if (phoneChanged) authPayload.phone = requestedPhone;

    updatedAuthUser = await supabaseJson<SupabaseAuthUser & {
      new_email?: string | null;
      new_phone?: string | null;
    }>({
      path: '/auth/v1/user',
      method: 'PUT',
      accessToken,
      body: authPayload,
    });

    emailPending =
      typeof (updatedAuthUser as unknown as { new_email?: unknown }).new_email === 'string'
        ? (updatedAuthUser as unknown as { new_email: string }).new_email
        : null;
    phonePending =
      typeof (updatedAuthUser as unknown as { new_phone?: unknown }).new_phone === 'string'
        ? (updatedAuthUser as unknown as { new_phone: string }).new_phone
        : null;
  }

  const nextAccountMetadata = buildAccountMetadata(accountMetadata, data, fullName);
  const updatedAccount = await updateAppUserProfile(appUser.id, {
    email: updatedAuthUser.email ?? appUser.email,
    phone: updatedAuthUser.phone ?? appUser.phone,
    locale: appUser.locale,
    metadata: nextAccountMetadata,
  });

  if (patientRow && patientId) {
    await updatePatientProfile(patientId, {
      firstName: data.firstName,
      middleName: data.middleName,
      lastName: data.lastName,
      preferredName: data.preferredName,
      sexAtBirth: data.sexAtBirth,
      genderIdentity: data.genderIdentity,
      dateOfBirth: data.dateOfBirth,
      maritalStatus: data.maritalStatus,
      nationality: data.nationality,
      occupation: data.occupation,
      preferredLanguage: data.preferredLanguage,
      metadata: buildPatientMetadata(patientRow.metadata ?? {}, data),
    });
  }

  const newProfile = await loadProfile(accessToken);

  try {
    await writeAuditLog({
      organizationId: newProfile.patient?.organizationId ?? null,
      appUserId: updatedAccount.id,
      patientId: newProfile.patient?.id ?? null,
      action: 'PROFILE_UPDATED',
      entityType: 'app_users',
      entityId: updatedAccount.id,
      oldValues: oldProfile,
      newValues: newProfile,
      reason: 'Patient portal profile update',
    });
  } catch (error) {
    console.error('[PROFILE AUDIT ERROR]', error);
  }

  return {
    profile: newProfile,
    verification: {
      emailPending,
      phonePending,
    },
  };
}

export async function changePasswordService(
  accessToken: string,
  payload: ChangePasswordDTO,
): Promise<{ changed: true; session?: { accessToken: string; refreshToken: string } }> {
  const validation = changePasswordSchema.safeParse(payload);

  if (!validation.success) {
    throw new ProfileServiceError(
      'VALIDATION_ERROR',
      422,
      validation.error.issues[0]?.message ?? 'Invalid password data.',
    );
  }

  const authUser = await getAuthenticatedUser(accessToken);
  const identifier = authUser.email ?? authUser.phone;

  if (!identifier) {
    throw new ProfileServiceError(
      'NO_LOGIN_IDENTIFIER',
      400,
      'Your account does not have an email or phone number available for password verification.',
    );
  }

  const { supabaseUrl, anonKey } = getSupabaseConfig();
  const loginBody = authUser.email
    ? { email: identifier, password: validation.data.currentPassword }
    : { phone: identifier, password: validation.data.currentPassword };

  const verifyResponse = await fetch(
    `${supabaseUrl}/auth/v1/token?grant_type=password`,
    {
      method: 'POST',
      headers: {
        apikey: anonKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(loginBody),
      cache: 'no-store',
    },
  );

  if (!verifyResponse.ok) {
    throw new ProfileServiceError(
      'CURRENT_PASSWORD_INVALID',
      400,
      'Current password is incorrect.',
    );
  }

  // Supabase Auth (2026-11-28 settings): 'require current password' needs current_password.
  // The change is made with the user's own session, which stays valid (Supabase signs out the
  // user's other sessions, including the check above). 'Secure password change' refuses a session
  // older than 24 hours; then the fresh session from the check makes the change and is handed back
  // so the screen can switch to it (the old one is signed out by the change).
  const verified = (await verifyResponse.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string };
  const update = (token: string) => supabaseJson({
    path: '/auth/v1/user',
    method: 'PUT',
    accessToken: token,
    body: {
      password: validation.data.newPassword,
      current_password: validation.data.currentPassword,
    },
  });
  let session: { accessToken: string; refreshToken: string } | undefined;
  try {
    await update(accessToken);
  } catch (error) {
    if (!(error instanceof ProfileServiceError) || error.code !== 'reauthentication_needed' || !verified.access_token || !verified.refresh_token) throw error;
    await update(verified.access_token);
    session = { accessToken: verified.access_token, refreshToken: verified.refresh_token };
  }

  // First login with a temporary password: the password is now the user's own, so lift the
  // server-side lock. The client then refreshes its session to get a token without the flag.
  if (authUser.app_metadata?.must_change_password === true) {
    await clearMustChangePassword(authUser.id);
  }

  return session ? { changed: true, session } : { changed: true };
}

async function clearMustChangePassword(authUserId: string) {
  const { supabaseUrl } = getSupabaseConfig();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceKey) {
    throw new ProfileServiceError('SUPABASE_CONFIGURATION_ERROR', 500, 'Account administration is not configured.');
  }
  const response = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, {
    method: 'PUT',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_metadata: { must_change_password: false } }),
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new ProfileServiceError('PASSWORD_FLAG_UPDATE_FAILED', 502, 'Your password was changed, but the account could not be unlocked. Please contact an administrator.');
  }
}
