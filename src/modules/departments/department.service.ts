import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createDepartmentSchema,
  departmentSearchSchema,
  updateDepartmentSchema,
} from './department.validation';

import {
  mapDepartmentRowToDomain,
} from './department.mapper';

import * as repository from './department.repository';

import type {
  Department,
  DepartmentListResult,
  CreateDepartmentDTO,
  UpdateDepartmentDTO,
} from './department.types';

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

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createDepartmentService(
  organizationId: string,
  authUserId: string,
  payload: unknown
): Promise<Department> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  const validation =
    createDepartmentSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid department data',
      validation.error.issues
    );
  }

  const data: CreateDepartmentDTO =
    validation.data;

  /**
   * The facility must belong to the
   * authenticated organization.
   */
  const facilityExists =
    await repository.findFacilityForOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${data.facilityId}' was not found in this organization.`
    );
  }

  /**
   * Parent department, when supplied,
   * must belong to the same facility.
   */
  if (data.parentDepartmentId) {
    const parent =
      await repository.findParentDepartment(
        data.parentDepartmentId,
        data.facilityId
      );

    if (!parent) {
      throw new NotFoundError(
        `Parent department '${data.parentDepartmentId}' was not found in this facility.`
      );
    }

    if (!parent.active) {
      throw new ConflictError(
        'The parent department is inactive.'
      );
    }

    /**
     * Prevent direct self-parenting.
     */
    if (
      data.parentDepartmentId
    ) {
      /**
       * A newly-created department does not yet
       * have an ID, so there is no direct self-reference
       * possible through a generated UUID.
       */
    }
  }

  try {
    const row =
      await repository.createDepartment(
        organizationId,
        authUserId,
        data
      );

    return mapDepartmentRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Department code '${data.code}' already exists in this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'The specified facility or parent department does not exist.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * GET ONE
 * ============================================================
 */

export async function getDepartmentService(
  organizationId: string,
  departmentId: string
): Promise<Department> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  if (!departmentId) {
    throw new ValidationError(
      'Department ID is required.'
    );
  }

  const row =
    await repository.findDepartmentById(
      departmentId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Department '${departmentId}' was not found in this organization.`
    );
  }

  return mapDepartmentRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchDepartmentsService(
  organizationId: string,
  queryParams: unknown
): Promise<DepartmentListResult> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  const validation =
    departmentSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid department search parameters',
      validation.error.issues
    );
  }

  const {
    facilityId,
    parentDepartmentId,
    departmentType,
    active,
    q,
    page,
    limit,
  } = validation.data;

  /**
   * If facilityId is supplied, it must belong
   * to the authenticated organization.
   */
  if (facilityId) {
    const facilityExists =
      await repository.findFacilityForOrganization(
        facilityId,
        organizationId
      );

    if (!facilityExists) {
      throw new NotFoundError(
        `Facility '${facilityId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchDepartments(
      organizationId,
      facilityId,
      parentDepartmentId,
      departmentType,
      active,
      q,
      limit,
      offset
    );

  return {
    data: result.rows.map(
      mapDepartmentRowToDomain
    ),
    meta: {
      total: result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total / limit
            ),
    },
  };
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateDepartmentService(
  organizationId: string,
  authUserId: string,
  departmentId: string,
  payload: unknown
): Promise<Department> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  if (!departmentId) {
    throw new ValidationError(
      'Department ID is required.'
    );
  }

  const validation =
    updateDepartmentSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid department update data',
      validation.error.issues
    );
  }

  const existing =
    await repository.findDepartmentById(
      departmentId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Department '${departmentId}' was not found in this organization.`
    );
  }

  const data: UpdateDepartmentDTO =
    validation.data;

  /**
   * Parent department must remain in
   * the same facility.
   */
  if (
    data.parentDepartmentId
  ) {
    if (
      data.parentDepartmentId ===
      departmentId
    ) {
      throw new ValidationError(
        'A department cannot be its own parent.'
      );
    }

    const parent =
      await repository.findParentDepartment(
        data.parentDepartmentId,
        existing.facility_id
      );

    if (!parent) {
      throw new NotFoundError(
        `Parent department '${data.parentDepartmentId}' was not found in the same facility.`
      );
    }

    if (!parent.active) {
      throw new ConflictError(
        'The parent department is inactive.'
      );
    }
  }

  /**
   * Do not deactivate a department that
   * still has child departments.
   */
  if (
    data.active === false &&
    existing.active === true
  ) {
    const hasChildren =
      await repository.hasChildDepartments(
        departmentId
      );

    if (hasChildren) {
      throw new ConflictError(
        'This department cannot be deactivated while it has child departments.'
      );
    }
  }

  try {
    const row =
      await repository.updateDepartment(
        departmentId,
        organizationId,
        authUserId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Department '${departmentId}' was not found in this organization.`
      );
    }

    return mapDepartmentRowToDomain(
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
        `Department code '${data.code}' already exists in this facility.`
      );
    }

    throw error;
  }
}
