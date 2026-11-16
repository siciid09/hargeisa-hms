/**
 * src/modules/staff/staff.service.ts
 *
 * Staff business logic layer.
 *
 * Phase 5A:
 * - Create staff
 * - Get staff
 * - Search staff
 * - Update staff
 *
 * Phase 5B:
 * - Add department assignment
 * - Get department assignments
 * - Update department assignment
 *
 * Database design is the source of truth.
 * No new database tables are created here.
 */

import {
  ConflictError,
  NotFoundError,
  StaffNotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  CreateStaffDTO,
  CreateStaffDepartmentAssignmentDTO,
  Staff,
  StaffDepartmentAssignment,
  StaffListResult,
  UpdateStaffDTO,
  UpdateStaffDepartmentAssignmentDTO,
} from './staff.types';

import {
  createStaffSchema,
  createStaffDepartmentAssignmentSchema,
  staffSearchSchema,
  updateStaffDepartmentAssignmentSchema,
  updateStaffSchema,
} from './staff.validation';

import * as repository from './staff.repository';

import {
  mapStaffDepartmentAssignmentRowToDomain,
  mapStaffRowToStaff,
} from './staff.mapper';

/**
 * PostgreSQL error shape used only for safely checking
 * known database constraint violations.
 */
interface PostgreSQLError {
  code?: string;
  constraint?: string;
}

/**
 * Safely checks whether an unknown error contains
 * PostgreSQL error properties.
 */
function isPostgreSQLError(
  error: unknown
): error is PostgreSQLError {
  return (
    typeof error === 'object' &&
    error !== null &&
    ('code' in error || 'constraint' in error)
  );
}

/**
 * ============================================================
 * PHASE 5A — STAFF
 * ============================================================
 */

/**
 * Creates a new Staff record inside the authenticated organization.
 *
 * organizationId must come from the verified authentication context.
 * It must never come from the request body.
 */
export async function createStaffService(
  organizationId: string,
  authUserId: string,
  payload: unknown
): Promise<Staff> {
  const validationResult = createStaffSchema.safeParse(payload);

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid staff data',
      validationResult.error.issues
    );
  }

  const data: CreateStaffDTO = validationResult.data;

  try {
    const row = await repository.createStaff(
      organizationId,
      authUserId,
      data
    );

    return mapStaffRowToStaff(row);
  } catch (error: unknown) {
    /**
     * Existing database constraint:
     * UNIQUE (organization_id, employee_number)
     */
    if (
      isPostgreSQLError(error) &&
      error.code === '23505' &&
      error.constraint ===
        'staff_organization_id_employee_number_key'
    ) {
      throw new ConflictError(
        `Employee number '${data.employeeNumber}' is already in use.`
      );
    }

    throw error;
  }
}

/**
 * Gets one Staff member belonging to the authenticated organization.
 */
export async function getStaffByIdService(
  organizationId: string,
  staffId: string
): Promise<Staff> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(staffId)) {
    throw new StaffNotFoundError('Staff record not found.');
  }

  const row = await repository.findStaffById(
    organizationId,
    staffId
  );

  if (!row) {
    throw new StaffNotFoundError(
      `Staff member with ID '${staffId}' not found.`
    );
  }

  return mapStaffRowToStaff(row);
}

/**
 * Searches Staff inside the authenticated organization.
 */
export async function searchStaffService(
  organizationId: string,
  queryParams: unknown
): Promise<StaffListResult> {
  const validationResult =
    staffSearchSchema.safeParse(queryParams);

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid search parameters',
      validationResult.error.issues
    );
  }

  const {
    q,
    employmentStatus,
    page,
    limit,
  } = validationResult.data;

  const offset = (page - 1) * limit;

  const { rows, total } =
    await repository.searchStaff(
      organizationId,
      q,
      employmentStatus,
      limit,
      offset
    );

  return {
    data: rows.map(mapStaffRowToStaff),
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
}

/**
 * Updates a Staff member belonging to the authenticated organization.
 */
export async function updateStaffService(
  organizationId: string,
  authUserId: string,
  staffId: string,
  payload: unknown
): Promise<Staff> {
  const validationResult =
    updateStaffSchema.safeParse(payload);

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid staff update data',
      validationResult.error.issues
    );
  }

  const data: UpdateStaffDTO = validationResult.data;

  /**
   * Confirm the staff member exists inside this organization.
   */
  const existingRow =
    await repository.findStaffById(
      organizationId,
      staffId
    );

  if (!existingRow) {
    throw new StaffNotFoundError(
      `Staff member with ID '${staffId}' not found.`
    );
  }

  try {
    const updatedRow =
      await repository.updateStaff(
        organizationId,
        authUserId,
        staffId,
        data
      );

    if (!updatedRow) {
      throw new StaffNotFoundError(
        `Staff member with ID '${staffId}' not found.`
      );
    }

    return mapStaffRowToStaff(updatedRow);
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505' &&
      error.constraint ===
        'staff_organization_id_employee_number_key'
    ) {
      throw new ConflictError(
        `Employee number '${data.employeeNumber}' is already in use.`
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * PHASE 5B — STAFF DEPARTMENT ASSIGNMENTS
 * ============================================================
 */

/**
 * Adds a department assignment to a Staff member.
 *
 * organizationId comes from verified authentication.
 * staffId comes from the route.
 *
 * The department itself must be validated against the
 * authenticated organization's facility/department hierarchy
 * by the repository.
 */
export async function addDepartmentAssignmentService(
  organizationId: string,
  staffId: string,
  payload: unknown
): Promise<StaffDepartmentAssignment> {
  /**
   * Confirm the staff member exists in the organization
   * before creating the assignment.
   */
  const staff = await repository.findStaffById(
    organizationId,
    staffId
  );

  if (!staff) {
    throw new StaffNotFoundError(
      `Staff member with ID '${staffId}' not found.`
    );
  }

  const validationResult =
    createStaffDepartmentAssignmentSchema.safeParse(
      payload
    );

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid department assignment data',
      validationResult.error.issues
    );
  }

  const data: CreateStaffDepartmentAssignmentDTO = {
    ...validationResult.data,
    staff_id: staffId,
  };

  try {
    const row =
      await repository.addDepartmentAssignment(
        organizationId,
        data
      );

    if (!row) {
      /**
       * Usually means the department could not be proven
       * to belong to the authenticated organization's facility.
       *
       * We deliberately do not expose whether a foreign
       * department exists.
       */
      throw new NotFoundError(
        'Staff member or department could not be found.'
      );
    }

    return mapStaffDepartmentAssignmentRowToDomain(
      row
    );
  } catch (error: unknown) {
    /**
     * Foreign key / unique constraint handling.
     */
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new NotFoundError(
        'Staff member or department could not be found.'
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'This staff department assignment already exists.'
      );
    }

    throw error;
  }
}

/**
 * Gets all department assignments for one Staff member.
 */
export async function getDepartmentAssignmentsService(
  organizationId: string,
  staffId: string
): Promise<StaffDepartmentAssignment[]> {
  /**
   * Confirm the staff member belongs to the organization.
   */
  const staff = await repository.findStaffById(
    organizationId,
    staffId
  );

  if (!staff) {
    throw new StaffNotFoundError(
      `Staff member with ID '${staffId}' not found.`
    );
  }

  const rows =
    await repository.getDepartmentAssignments(
      organizationId,
      staffId
    );

  return rows.map(
    mapStaffDepartmentAssignmentRowToDomain
  );
}

/**
 * Updates an existing Staff department assignment.
 *
 * organizationId + staffId + assignmentId are all checked
 * by the repository to prevent cross-tenant access.
 */
export async function updateDepartmentAssignmentService(
  organizationId: string,
  staffId: string,
  assignmentId: string,
  payload: unknown
): Promise<StaffDepartmentAssignment> {
  /**
   * Confirm Staff ownership first.
   */
  const staff = await repository.findStaffById(
    organizationId,
    staffId
  );

  if (!staff) {
    throw new StaffNotFoundError(
      `Staff member with ID '${staffId}' not found.`
    );
  }

  const validationResult =
    updateStaffDepartmentAssignmentSchema.safeParse(
      payload
    );

  if (!validationResult.success) {
    throw new ValidationError(
      'Invalid department assignment update data',
      validationResult.error.issues
    );
  }

  const data: UpdateStaffDepartmentAssignmentDTO =
    validationResult.data;

  try {
    const row =
      await repository.updateDepartmentAssignment(
        organizationId,
        staffId,
        assignmentId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        'Department assignment not found.'
      );
    }

    return mapStaffDepartmentAssignmentRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new NotFoundError(
        'Department assignment not found.'
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'This staff department assignment already exists.'
      );
    }

    throw error;
  }
}

export async function getStaffActivityService(organizationId: string, staffId: string) {
  return repository.getStaffActivity(organizationId, staffId);
}

export async function getStaffRolesService(organizationId: string, staffId: string) {
  return repository.getStaffRoles(organizationId, staffId);
}
