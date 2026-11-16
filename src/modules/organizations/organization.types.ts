/**
 * src/modules/organizations/organization.types.ts
 */

export interface Organization {
  id: string;
  parentOrganizationId: string | null;

  name: string;
  legalName: string | null;
  organizationType: string;

  registrationNumber: string | null;
  taxNumber: string | null;

  phone: string | null;
  email: string | null;
  website: string | null;

  timezone: string;
  defaultCurrency: string;

  active: boolean;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export interface CreateOrganizationDTO {
  parentOrganizationId?: string | null;

  name: string;
  legalName?: string | null;
  organizationType?: string;

  registrationNumber?: string | null;
  taxNumber?: string | null;

  phone?: string | null;
  email?: string | null;
  website?: string | null;

  timezone?: string;
  defaultCurrency?: string;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export interface UpdateOrganizationDTO {
  parentOrganizationId?: string | null;

  name?: string;
  legalName?: string | null;
  organizationType?: string;

  registrationNumber?: string | null;
  taxNumber?: string | null;

  phone?: string | null;
  email?: string | null;
  website?: string | null;

  timezone?: string;
  defaultCurrency?: string;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export interface OrganizationSearchDTO {
  q?: string;
  organizationType?: string;
  active?: boolean;
  page: number;
  limit: number;
}

/**
 * ============================================================
 * LIST RESULT
 * ============================================================
 */

export interface OrganizationListResult {
  data: Organization[];

  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}