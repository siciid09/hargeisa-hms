import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createAssetSchema,
  searchAssetsSchema,
  updateAssetSchema,
} from './asset.validation';

import {
  createAsset,
  departmentBelongsToOrganization,
  facilityBelongsToOrganization,
  findAssetById,
  findAssetByNumber,
  locationBelongsToFacility,
  searchAssets,
  updateAsset,
} from './asset.repository';

import {
  mapAssetRowToDomain,
} from './asset.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAssetService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createAssetSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid asset data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  if (data.facilityId) {
    const valid =
      await facilityBelongsToOrganization(
        data.facilityId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Facility was not found in this organization.'
      );
    }
  }

  if (data.departmentId) {
    const valid =
      await departmentBelongsToOrganization(
        data.departmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Department was not found in this organization.'
      );
    }
  }

  if (data.locationId) {
    const locationValid =
      data.facilityId
        ? await locationBelongsToFacility(
            data.locationId,
            data.facilityId
          )
        : false;

    if (!locationValid) {
      throw new ValidationError(
        'A location can only be assigned when it belongs to the selected facility.'
      );
    }
  }

  const duplicate =
    await findAssetByNumber(
      organizationId,
      data.assetNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Asset number '${data.assetNumber}' already exists in this organization.`
    );
  }

  try {
    const row =
      await createAsset(
        organizationId,
        data
      );

    return mapAssetRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Asset number '${data.assetNumber}' already exists in this organization.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced asset records does not exist.'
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

export async function getAssetService(
  organizationId: string,
  assetId: string
) {
  const row =
    await findAssetById(
      organizationId,
      assetId
    );

  if (!row) {
    throw new NotFoundError(
      `Asset '${assetId}' was not found.`
    );
  }

  return mapAssetRowToDomain(
    row
  );
}

/**
 * ============================================================
 * LIST / SEARCH
 * ============================================================
 */

export async function searchAssetsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchAssetsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid asset search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchAssets(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapAssetRowToDomain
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

export async function updateAssetService(
  organizationId: string,
  assetId: string,
  input: unknown
) {
  const parsed =
    updateAssetSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid asset update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findAssetById(
      organizationId,
      assetId
    );

  if (!existing) {
    throw new NotFoundError(
      `Asset '${assetId}' was not found.`
    );
  }

  const data = parsed.data;

  const facilityId =
    data.facilityId !==
    undefined
      ? data.facilityId
      : existing.facility_id;

  const departmentId =
    data.departmentId !==
    undefined
      ? data.departmentId
      : existing.department_id;

  const locationId =
    data.locationId !==
    undefined
      ? data.locationId
      : existing.location_id;

  if (facilityId) {
    const valid =
      await facilityBelongsToOrganization(
        facilityId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Facility was not found in this organization.'
      );
    }
  }

  if (departmentId) {
    const valid =
      await departmentBelongsToOrganization(
        departmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Department was not found in this organization.'
      );
    }
  }

  if (locationId) {
    if (!facilityId) {
      throw new ValidationError(
        'A location requires an asset facility.'
      );
    }

    const valid =
      await locationBelongsToFacility(
        locationId,
        facilityId
      );

    if (!valid) {
      throw new ValidationError(
        'The selected location does not belong to the selected facility.'
      );
    }
  }

  if (data.assetNumber) {
    const duplicate =
      await findAssetByNumber(
        organizationId,
        data.assetNumber
      );

    if (
      duplicate &&
      duplicate.id !== assetId
    ) {
      throw new ConflictError(
        `Asset number '${data.assetNumber}' already exists in this organization.`
      );
    }
  }

  const purchaseDate =
    data.purchaseDate !==
    undefined
      ? data.purchaseDate
      : existing.purchase_date
        ? existing.purchase_date instanceof Date
          ? existing.purchase_date.toISOString().slice(0, 10)
          : String(existing.purchase_date)
        : null;

  const warrantyExpiryDate =
    data.warrantyExpiryDate !==
    undefined
      ? data.warrantyExpiryDate
      : existing.warranty_expiry_date
        ? existing.warranty_expiry_date instanceof Date
          ? existing.warranty_expiry_date.toISOString().slice(0, 10)
          : String(existing.warranty_expiry_date)
        : null;

  if (
    purchaseDate &&
    warrantyExpiryDate &&
    warrantyExpiryDate <
      purchaseDate
  ) {
    throw new ValidationError(
      'warrantyExpiryDate must not be earlier than purchaseDate.'
    );
  }

  try {
    const row =
      await updateAsset(
        organizationId,
        assetId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Asset '${assetId}' was not found.`
      );
    }

    return mapAssetRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'An asset with this number already exists in this organization.'
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced asset records does not exist.'
      );
    }

    throw error;
  }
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