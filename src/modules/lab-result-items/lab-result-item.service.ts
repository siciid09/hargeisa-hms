import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createLabResultItemSchema,
  searchLabResultItemsSchema,
} from './lab-result-item.validation';

import {
  createLabResultItem,
  labResultBelongsToOrganization,
  searchLabResultItems,
} from './lab-result-item.repository';

import {
  mapLabResultItemRowToDomain,
} from './lab-result-item.mapper';

export async function createLabResultItemService(
  organizationId: string,
  authUserId: string,
  input: unknown
) {
  const parsed =
    createLabResultItemSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory result item data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  try {
    const row =
      await createLabResultItem(
        organizationId,
        authUserId,
        data
      );

    return mapLabResultItemRowToDomain(
      row
    );
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ConflictError) throw error;
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'The referenced laboratory result does not exist.'
      );
    }

    throw error;
  }
}

export async function searchLabResultItemsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchLabResultItemsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory result item search parameters.',
      parsed.error.flatten()
    );
  }

  if (parsed.data.labResultId) {
    const parentExists =
      await labResultBelongsToOrganization(
        parsed.data.labResultId,
        organizationId
      );

    if (!parentExists) {
      throw new NotFoundError(
        `Laboratory result '${parsed.data.labResultId}' was not found in this organization.`
      );
    }
  }

  return searchLabResultItems(
    organizationId,
    parsed.data
  );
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
