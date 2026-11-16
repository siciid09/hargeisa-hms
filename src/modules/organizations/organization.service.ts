import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createOrganizationSchema,
  organizationSearchSchema,
  updateOrganizationSchema,
} from './organization.validation';

import {
  mapOrganizationRowToDomain,
} from './organization.mapper';

import * as repository from './organization.repository';

import type {
  Organization,
  OrganizationListResult,
  CreateOrganizationDTO,
  UpdateOrganizationDTO,
} from './organization.types';

interface PostgreSQLError {
  code?: string;
  constraint?: string;
}

function isPostgreSQLError(
  error: unknown
): error is PostgreSQLError {
  return (
    typeof error === 'object' &&
    error !== null &&
    (
      'code' in error ||
      'constraint' in error
    )
  );
}

export async function createOrganizationService(
  payload: unknown
): Promise<Organization> {
  const validation =
    createOrganizationSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid organization data',
      validation.error.issues
    );
  }

  const data: CreateOrganizationDTO =
    validation.data;

  /**
   * Prevent direct self-parenting.
   * A newly created organization cannot reference itself,
   * but this check protects the business rule if the payload
   * contains an ID generated externally.
   */
  if (
    data.parentOrganizationId &&
    data.parentOrganizationId ===
      data.metadata?.organizationId
  ) {
    throw new ValidationError(
      'An organization cannot be its own parent.'
    );
  }

  /**
   * If a parent organization is supplied,
   * verify that it actually exists.
   */
  if (data.parentOrganizationId) {
    const parent =
      await repository.findOrganizationById(
        data.parentOrganizationId
      );

    if (!parent) {
      throw new NotFoundError(
        `Parent organization '${data.parentOrganizationId}' was not found.`
      );
    }

    if (!parent.active) {
      throw new ConflictError(
        'The parent organization is inactive.'
      );
    }
  }

  try {
    const row =
      await repository.createOrganization(
        data
      );

    return mapOrganizationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'An organization with the supplied unique value already exists.'
      );
    }

    throw error;
  }
}

export async function getOrganizationService(
  organizationId: string
): Promise<Organization> {
  const row =
    await repository.findOrganizationById(
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Organization '${organizationId}' was not found.`
    );
  }

  return mapOrganizationRowToDomain(
    row
  );
}

export async function searchOrganizationsService(
  organizationId: string,
  queryParams: unknown
): Promise<OrganizationListResult> {
  const validation =
    organizationSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid organization search parameters',
      validation.error.issues
    );
  }

  const {
    q,
    organizationType,
    active,
    page,
    limit,
  } = validation.data;

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchOrganizations(
      organizationId,
      q,
      organizationType,
      active,
      limit,
      offset
    );

  return {
    data: result.rows.map(
      mapOrganizationRowToDomain
    ),
    meta: {
      total: result.total,
      page,
      limit,
      totalPages:
        Math.ceil(
          result.total / limit
        ),
    },
  };
}

export async function updateOrganizationService(
  organizationId: string,
  authenticatedUserId: string,
  payload: unknown
): Promise<Organization> {
  const validation =
    updateOrganizationSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid organization update data',
      validation.error.issues
    );
  }

  const data: UpdateOrganizationDTO =
    validation.data;

  try {
    const row =
      await repository.updateOrganization(
        organizationId,
        authenticatedUserId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Organization '${organizationId}' was not found.`
      );
    }

    return mapOrganizationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      error instanceof NotFoundError ||
      error instanceof ConflictError ||
      error instanceof ValidationError
    ) {
      throw error;
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'The updated organization conflicts with an existing unique value.'
      );
    }

    throw error;
  }
}
