/**
 * 19A — Gas Types
 * Database table: hms.gas_types
 */

export interface GasTypeRow {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  unit: string | null;
  active: boolean;
}

export interface GasType {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  unit: string | null;
  active: boolean;
}

export interface CreateGasTypeDto {
  code: string;
  name: string;
  unit?: string | null;
  active?: boolean;
}

export interface UpdateGasTypeDto {
  code?: string;
  name?: string;
  unit?: string | null;
  active?: boolean;
}

export interface SearchGasTypesDto {
  code?: string;
  name?: string;
  unit?: string;
  active?: boolean;
  limit?: number;
  offset?: number;
}

export interface GasTypeListResult {
  items: GasType[];
  total: number;
  limit: number;
  offset: number;
}