import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createLabTestCatalogSchema,
  searchLabTestCatalogSchema,
  updateLabTestCatalogSchema,
} from './lab-test-catalog.validation';

import {
  createLabTestCatalog,
  deleteLabTestCatalog,
  findLabTestCatalogByCode,
  findLabTestCatalogById,
  searchLabTestCatalog,
  updateLabTestCatalog,
} from './lab-test-catalog.repository';

import {
  mapLabTestCatalogRowToDomain,
} from './lab-test-catalog.mapper';

export async function createLabTestCatalogService(
  organizationId: string,
  authUserId: string,
  input: unknown
) {
  const parsed =
    createLabTestCatalogSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory test catalog data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findLabTestCatalogByCode(
      organizationId,
      parsed.data.code
    );

  if (existing) {
    throw new ConflictError(
      `Laboratory test code '${parsed.data.code}' already exists in this organization.`
    );
  }

  try {
    const row =
      await createLabTestCatalog(
        organizationId,
        authUserId,
        parsed.data
      );

    return mapLabTestCatalogRowToDomain(
      row
    );
  } catch (error) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Laboratory test code '${parsed.data.code}' already exists in this organization.`
      );
    }

    throw error;
  }
}

export async function getLabTestCatalogService(
  organizationId: string,
  labTestId: string
) {
  const row =
    await findLabTestCatalogById(
      organizationId,
      labTestId
    );

  if (!row) {
    throw new NotFoundError(
      `Laboratory test '${labTestId}' was not found.`
    );
  }

  return mapLabTestCatalogRowToDomain(
    row
  );
}

export async function searchLabTestCatalogService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchLabTestCatalogSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory test catalog search parameters.',
      parsed.error.flatten()
    );
  }

  return searchLabTestCatalog(
    organizationId,
    parsed.data
  );
}

export async function updateLabTestCatalogService(
  organizationId: string,
  authUserId: string,
  labTestId: string,
  input: unknown
) {
  const parsed =
    updateLabTestCatalogSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory test catalog update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findLabTestCatalogById(
      organizationId,
      labTestId
    );

  if (!existing) {
    throw new NotFoundError(
      `Laboratory test '${labTestId}' was not found.`
    );
  }

  if (
    parsed.data.code &&
    parsed.data.code !== existing.code
  ) {
    const duplicate =
      await findLabTestCatalogByCode(
        organizationId,
        parsed.data.code
      );

    if (
      duplicate &&
      duplicate.id !== labTestId
    ) {
      throw new ConflictError(
        `Laboratory test code '${parsed.data.code}' already exists in this organization.`
      );
    }
  }

  try {
    const row =
      await updateLabTestCatalog(
        organizationId,
        authUserId,
        labTestId,
        parsed.data
      );

    if (!row) {
      throw new NotFoundError(
        `Laboratory test '${labTestId}' was not found.`
      );
    }

    return mapLabTestCatalogRowToDomain(
      row
    );
  } catch (error) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'Another laboratory test already uses the selected code.'
      );
    }

    throw error;
  }
}

export async function deleteLabTestCatalogService(
  organizationId: string,
  authUserId: string,
  labTestId: string
) {
  const deleted =
    await deleteLabTestCatalog(
      organizationId,
      authUserId,
      labTestId
    );

  if (!deleted) {
    throw new NotFoundError(
      `Laboratory test '${labTestId}' was not found.`
    );
  }

  return {
    deleted: true,
    id: labTestId,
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
