/**
 * 17B — Blood Donations
 * Database table: hms.blood_donations
 */

export interface BloodDonationRow {
  id: string;
  donor_id: string;
  facility_id: string;
  donation_number: string;
  donation_type: string | null;
  collected_at: Date | string;
  collected_by_staff_id: string | null;
  volume_ml: number | string | null;
  screening_status: string | null;
  notes: string | null;
}

export interface BloodDonation {
  id: string;
  donorId: string;
  facilityId: string;
  donationNumber: string;
  donationType: string | null;
  collectedAt: string;
  collectedByStaffId: string | null;
  volumeMl: number | null;
  screeningStatus: string | null;
  notes: string | null;
}

export interface CreateBloodDonationDto {
  donorId: string;
  facilityId: string;
  donationNumber: string;
  donationType?: string | null;
  collectedAt?: string;
  collectedByStaffId?: string | null;
  volumeMl?: number | null;
  screeningStatus?: string | null;
  notes?: string | null;
}

export interface UpdateBloodDonationDto {
  donorId?: string;
  facilityId?: string;
  donationNumber?: string;
  donationType?: string | null;
  collectedAt?: string;
  collectedByStaffId?: string | null;
  volumeMl?: number | null;
  screeningStatus?: string | null;
  notes?: string | null;
}

export interface SearchBloodDonationsDto {
  donorId?: string;
  facilityId?: string;
  donationNumber?: string;
  donationType?: string;
  collectedByStaffId?: string;
  screeningStatus?: string;
  limit?: number;
  offset?: number;
}

export interface BloodDonationListResult {
  items: BloodDonation[];
  total: number;
  limit: number;
  offset: number;
}