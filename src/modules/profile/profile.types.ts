export interface ProfileAccount {
  id: string;
  authUserId: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  locale: string | null;
  displayName: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProfilePatient {
  id: string;
  organizationId: string;
  medicalRecordNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string | null;
  preferredName: string | null;
  sexAtBirth: string | null;
  genderIdentity: string | null;
  dateOfBirth: string | null;
  dateOfBirthEstimated: boolean;
  maritalStatus: string | null;
  nationality: string | null;
  occupation: string | null;
  preferredLanguage: string | null;
  bloodGroup: string | null;
  rhesusFactor: string | null;
  photoStoragePath: string | null;
  status: string;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileStats {
  appointmentsCount: number;
  visitsCount: number;
}

export interface ProfileData {
  account: ProfileAccount;
  patient: ProfilePatient | null;
  stats: ProfileStats;
}

export interface ProfileUpdateDTO {
  firstName?: string;
  middleName?: string | null;
  lastName?: string | null;
  preferredName?: string | null;
  sexAtBirth?: string | null;
  genderIdentity?: string | null;
  dateOfBirth?: string | null;
  maritalStatus?: string | null;
  nationality?: string | null;
  occupation?: string | null;
  preferredLanguage?: string | null;
  email?: string;
  phone?: string;
  address?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
}

export interface ChangePasswordDTO {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export interface ProfileUpdateResult {
  profile: ProfileData;
  verification: {
    emailPending: string | null;
    phonePending: string | null;
  };
}
