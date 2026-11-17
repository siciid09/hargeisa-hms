export interface LoginDTO {
  identifier: string;
  password: string;
}

export interface RegisterDTO {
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

export interface RefreshDTO {
  refreshToken: string;
}

export interface SupabaseAuthUser {
  id: string;
  email?: string | null;
  phone?: string | null;
  created_at?: string;
  updated_at?: string;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
}

export interface SupabaseSession {
  access_token?: string | null;
  refresh_token?: string | null;
  expires_in?: number | null;
  expires_at?: number | null;
  token_type?: string | null;
  user?: SupabaseAuthUser | null;
}

export interface AppUserAccount {
  id: string;
  authUserId: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  organizationId: string | null;
  facilityId: string | null;
  patientId: string | null;
  patientNumber: string | null;
  displayName: string | null;
  locale: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResult {
  accessToken: string | null;
  refreshToken: string | null;
  expiresIn: number | null;
  expiresAt: number | null;
  tokenType: string | null;
  userId: string | null;
  patientId: string | null;
  organizationId: string | null;
  facilityId: string | null;
  displayName: string | null;
  patientNumber: string | null;
  email: string | null;
  phone: string | null;
  user: SupabaseAuthUser | null;
  account: AppUserAccount | null;
  /** Set for staff logins created with a temporary password until it is changed. */
  mustChangePassword: boolean;
}

export interface AuthUserRecord {
  user: SupabaseAuthUser;
  account: AppUserAccount | null;
}

export interface SupabaseErrorPayload {
  code?: string;
  error?: string;
  error_code?: string;
  msg?: string;
  message?: string;
  hint?: string;
  details?: unknown;
}