import type {
  BloodDonation,
  BloodDonationRow,
} from './blood-donation.types';

function mapDateTime(
  value: Date | string
): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

function mapNumber(
  value: number | string | null
): number | null {
  if (value === null) {
    return null;
  }

  if (typeof value === 'number') {
    return value;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

export function mapBloodDonationRowToDomain(
  row: BloodDonationRow
): BloodDonation {
  return {
    id: row.id,
    donorId:
      row.donor_id,
    facilityId:
      row.facility_id,
    donationNumber:
      row.donation_number,
    donationType:
      row.donation_type,
    collectedAt:
      mapDateTime(row.collected_at),
    collectedByStaffId:
      row.collected_by_staff_id,
    volumeMl:
      mapNumber(row.volume_ml),
    screeningStatus:
      row.screening_status,
    notes:
      row.notes,
  };
}