export interface LabTestCatalog {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  category: string | null;
  specimenType: string | null;
  unit: string | null;
  referenceRangeText: string | null;
  turnaroundMinutes: number | null;
  price: number | null;
  active: boolean;
  metadata: Record<string, unknown>;
}

export interface CreateLabTestCatalogDto {
  code: string;
  name: string;
  category?: string | null;
  specimenType?: string | null;
  unit?: string | null;
  referenceRangeText?: string | null;
  turnaroundMinutes?: number | null;
  price?: number | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateLabTestCatalogDto {
  code?: string;
  name?: string;
  category?: string | null;
  specimenType?: string | null;
  unit?: string | null;
  referenceRangeText?: string | null;
  turnaroundMinutes?: number | null;
  price?: number | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface SearchLabTestCatalogDto {
  code?: string;
  name?: string;
  category?: string;
  specimenType?: string;
  active?: boolean;
  limit?: number;
  offset?: number;
}

export interface LabTestCatalogListResult {
  items: LabTestCatalog[];
  total: number;
  limit: number;
  offset: number;
}