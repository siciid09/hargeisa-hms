/**
 * src/modules/organizations/organization.mapper.ts
 */

import type {
  Organization,
} from './organization.types';

/**
 * Raw PostgreSQL row.
 */
export interface OrganizationRow {
  id: string;
  parent_organization_id: string | null;

  name: string;
  legal_name: string | null;
  organization_type: string;

  registration_number: string | null;
  tax_number: string | null;

  phone: string | null;
  email: string | null;
  website: string | null;

  timezone: string;
  default_currency: string;

  active: boolean;

  metadata: Record<string, unknown>;

  created_at: string | Date;
  updated_at: string | Date;
}

/**
 * Converts database row to application/domain object.
 */
export function mapOrganizationRowToDomain(
  row: OrganizationRow
): Organization {
  return {
    id: row.id,

    parentOrganizationId:
      row.parent_organization_id,

    name:
      row.name,

    legalName:
      row.legal_name,

    organizationType:
      row.organization_type,

    registrationNumber:
      row.registration_number,

    taxNumber:
      row.tax_number,

    phone:
      row.phone,

    email:
      row.email,

    website:
      row.website,

    timezone:
      row.timezone,

    defaultCurrency:
      row.default_currency,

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

/**
 * Alias kept explicit for callers that prefer a shorter
 * mapper name.
 */
export const mapOrganizationRowToOrganization =
  mapOrganizationRowToDomain;