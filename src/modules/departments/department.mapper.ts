import type {
  Department,
} from './department.types';

export interface DepartmentRow {
  id: string;
  facility_id: string;
  parent_department_id: string | null;

  code: string;
  name: string;
  department_type: string | null;
  description: string | null;

  active: boolean;

  metadata: Record<string, unknown>;

  created_at: string | Date;
  updated_at: string | Date;
}

export function mapDepartmentRowToDomain(
  row: DepartmentRow
): Department {
  return {
    id:
      row.id,

    facilityId:
      row.facility_id,

    parentDepartmentId:
      row.parent_department_id,

    code:
      row.code,

    name:
      row.name,

    departmentType:
      row.department_type,

    description:
      row.description,

    active:
      row.active,

    metadata:
      row.metadata ?? {},

    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,

    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at,
  };
}

export const mapDepartmentRowToDepartment =
  mapDepartmentRowToDomain;