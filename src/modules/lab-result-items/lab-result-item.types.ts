export interface LabResultItem {
  id: string;
  labResultId: string;
  analyteCode: string | null;
  analyteName: string;
  valueNumeric: number | null;
  valueText: string | null;
  unit: string | null;
  referenceLow: number | null;
  referenceHigh: number | null;
  referenceText: string | null;
  interpretation: string | null;
  abnormalFlag: string | null;
  sortOrder: number;
}

export interface CreateLabResultItemDto {
  labResultId: string;
  analyteCode?: string | null;
  analyteName: string;
  valueNumeric?: number | null;
  valueText?: string | null;
  unit?: string | null;
  referenceLow?: number | null;
  referenceHigh?: number | null;
  referenceText?: string | null;
  interpretation?: string | null;
  abnormalFlag?: string | null;
  sortOrder?: number;
}

export interface SearchLabResultItemsDto {
  labResultId?: string;
  analyteCode?: string;
  analyteName?: string;
  abnormalFlag?: string;
  limit?: number;
  offset?: number;
}

export interface LabResultItemListResult {
  items: LabResultItem[];
  total: number;
  limit: number;
  offset: number;
}