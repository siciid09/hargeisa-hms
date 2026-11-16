import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBloodDonationSchema,
  searchBloodDonationsSchema,
  updateBloodDonationSchema,
} from './blood-donation.validation';

import {
  createBloodDonation,
  deleteBloodDonation,
  donorBelongsToOrganization,
  facilityBelongsToOrganization,
  findBloodDonationByDonationNumber,
  findBloodDonationById,
  searchBloodDonations,
  staffBelongsToOrganization,
  updateBloodDonation,
} from './blood-donation.repository';

import {
  mapBloodDonationRowToDomain,
} from './blood-donation.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodDonationService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createBloodDonationSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood donation data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const donorValid =
    await donorBelongsToOrganization(
      data.donorId,
      organizationId
    );

  if (!donorValid) {
    throw new NotFoundError(
      'Blood donor was not found in this organization.'
    );
  }

  const facilityValid =
    await facilityBelongsToOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityValid) {
    throw new NotFoundError(
      'Facility was not found in this organization.'
    );
  }

  if (
    data.collectedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.collectedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Collection staff member was not found in this organization.'
      );
    }
  }

  const duplicate =
    await findBloodDonationByDonationNumber(
      organizationId,
      data.facilityId,
      data.donationNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Donation number '${data.donationNumber}' already exists for this facility.`
    );
  }

  try {
    const row =
      await createBloodDonation(
        organizationId,
        data
      );

    return mapBloodDonationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Donation number '${data.donationNumber}' already exists for this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced blood donation records does not exist.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getBloodDonationService(
  organizationId: string,
  bloodDonationId: string
) {
  const row =
    await findBloodDonationById(
      organizationId,
      bloodDonationId
    );

  if (!row) {
    throw new NotFoundError(
      `Blood donation '${bloodDonationId}' was not found.`
    );
  }

  return mapBloodDonationRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodDonationsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchBloodDonationsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood donation search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchBloodDonations(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapBloodDonationRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateBloodDonationService(
  organizationId: string,
  bloodDonationId: string,
  input: unknown
) {
  const parsed =
    updateBloodDonationSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood donation update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findBloodDonationById(
      organizationId,
      bloodDonationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Blood donation '${bloodDonationId}' was not found.`
    );
  }

  const data = parsed.data;

  const donorId =
    data.donorId ??
    existing.donor_id;

  const facilityId =
    data.facilityId ??
    existing.facility_id;

  const staffId =
    data.collectedByStaffId !==
    undefined
      ? data.collectedByStaffId
      : existing.collected_by_staff_id;

  const donorValid =
    await donorBelongsToOrganization(
      donorId,
      organizationId
    );

  if (!donorValid) {
    throw new NotFoundError(
      'Blood donor was not found in this organization.'
    );
  }

  const facilityValid =
    await facilityBelongsToOrganization(
      facilityId,
      organizationId
    );

  if (!facilityValid) {
    throw new NotFoundError(
      'Facility was not found in this organization.'
    );
  }

  if (staffId) {
    const staffValid =
      await staffBelongsToOrganization(
        staffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Collection staff member was not found in this organization.'
      );
    }
  }

  if (
    data.donationNumber !==
    undefined
  ) {
    const duplicate =
      await findBloodDonationByDonationNumber(
        organizationId,
        facilityId,
        data.donationNumber
      );

    if (
      duplicate &&
      duplicate.id !==
        bloodDonationId
    ) {
      throw new ConflictError(
        `Donation number '${data.donationNumber}' already exists for this facility.`
      );
    }
  }

  try {
    const row =
      await updateBloodDonation(
        organizationId,
        bloodDonationId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Blood donation '${bloodDonationId}' was not found.`
      );
    }

    return mapBloodDonationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'A donation with this number already exists for this facility.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * DELETE
 * ============================================================
 */

export async function deleteBloodDonationService(
  organizationId: string,
  bloodDonationId: string
) {
  const existing =
    await findBloodDonationById(
      organizationId,
      bloodDonationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Blood donation '${bloodDonationId}' was not found.`
    );
  }

  const deleted =
    await deleteBloodDonation(
      organizationId,
      bloodDonationId
    );

  if (!deleted) {
    throw new NotFoundError(
      `Blood donation '${bloodDonationId}' was not found.`
    );
  }

  return {
    deleted: true,
    id: bloodDonationId,
  };
}

function isPostgreSQLError(
  error: unknown
): error is {
  code?: string;
} {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error
  );
}