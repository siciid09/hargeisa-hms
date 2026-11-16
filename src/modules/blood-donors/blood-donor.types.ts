/**
 * 17A — Blood Donors
 * Database table: hms.blood_donors
 */

export interface BloodDonorRow {
  id: string;
  organization_id: string;
  donor_number: string;
  full_name: string;
  sex_at_birth: string | null;
  date_of_birth: Date | string | null;
  blood_group: string | null;
  rhesus_factor: string | null;
  phone: string | null;
  address: string | null;
  eligibility_status: string | null;
  last_donation_at: Date | string | null;
  metadata: Record<string, unknown>;
}

export interface BloodDonor {
  id: string;
  organizationId: string;
  donorNumber: string;
  fullName: string;
  sexAtBirth: string | null;
  dateOfBirth: string | null;
  bloodGroup: string | null;
  rhesusFactor: string | null;
  phone: string | null;
  address: string | null;
  eligibilityStatus: string | null;
  lastDonationAt: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateBloodDonorDto {
  donorNumber: string;
  fullName: string;
  sexAtBirth?: string | null;
  dateOfBirth?: string | null;
  bloodGroup?: string | null;
  rhesusFactor?: string | null;
  phone?: string | null;
  address?: string | null;
  eligibilityStatus?: string | null;
  lastDonationAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateBloodDonorDto {
  donorNumber?: string;
  fullName?: string;
  sexAtBirth?: string | null;
  dateOfBirth?: string | null;
  bloodGroup?: string | null;
  rhesusFactor?: string | null;
  phone?: string | null;
  address?: string | null;
  eligibilityStatus?: string | null;
  lastDonationAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchBloodDonorsDto {
  donorNumber?: string;
  fullName?: string;
  bloodGroup?: string;
  rhesusFactor?: string;
  eligibilityStatus?: string;
  phone?: string;
  limit?: number;
  offset?: number;
}

export interface BloodDonorListResult {
  items: BloodDonor[];
  total: number;
  limit: number;
  offset: number;
}