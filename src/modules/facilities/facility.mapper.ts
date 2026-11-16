import type {
  Facility,
} from './facility.types';

export interface FacilityRow {
  id: string;
  organization_id: string;

  code: string;
  name: string;
  facility_type: string | null;

  phone: string | null;
  email: string | null;

  address_line1: string | null;
  address_line2: string | null;

  city: string | null;
  region: string | null;
  country_code: string | null;

  latitude: number | string | null;
  longitude: number | string | null;

  active: boolean;

  metadata: Record<string, unknown>;

  created_at: string | Date;
  updated_at: string | Date;
}

export function mapFacilityRowToDomain(
  row: FacilityRow
): Facility {
  return {
    id: row.id,

    organizationId:
      row.organization_id,

    code:
      row.code,

    name:
      row.name,

    facilityType:
      row.facility_type,

    phone:
      row.phone,

    email:
      row.email,

    addressLine1:
      row.address_line1,

    addressLine2:
      row.address_line2,

    city:
      row.city,

    region:
      row.region,

    countryCode:
      row.country_code,

    latitude:
      row.latitude === null
        ? null
        : Number(row.latitude),

    longitude:
      row.longitude === null
        ? null
        : Number(row.longitude),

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