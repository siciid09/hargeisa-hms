import type {
  BloodDonor,
  BloodDonorRow,
} from './blood-donor.types';

function mapDate(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  return value;
}

function mapDateTime(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapBloodDonorRowToDomain(
  row: BloodDonorRow
): BloodDonor {
  return {
    id: row.id,
    organizationId:
      row.organization_id,
    donorNumber:
      row.donor_number,
    fullName:
      row.full_name,
    sexAtBirth:
      row.sex_at_birth,
    dateOfBirth:
      mapDate(row.date_of_birth),
    bloodGroup:
      row.blood_group,
    rhesusFactor:
      row.rhesus_factor,
    phone:
      row.phone,
    address:
      row.address,
    eligibilityStatus:
      row.eligibility_status,
    lastDonationAt:
      mapDateTime(
        row.last_donation_at
      ),
    metadata:
      row.metadata ?? {},
  };
}