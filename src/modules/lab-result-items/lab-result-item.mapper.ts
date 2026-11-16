import type {
  LabResultItem,
} from './lab-result-item.types';

export interface LabResultItemRow {
  id: string;
  lab_result_id: string;
  analyte_code: string | null;
  analyte_name: string;
  value_numeric:
    | string
    | number
    | null;
  value_text: string | null;
  unit: string | null;
  reference_low:
    | string
    | number
    | null;
  reference_high:
    | string
    | number
    | null;
  reference_text: string | null;
  interpretation: string | null;
  abnormal_flag: string | null;
  sort_order: number | null;
}

function toNumberOrNull(
  value:
    | string
    | number
    | null
): number | null {
  if (value === null) {
    return null;
  }

  return Number(value);
}

export function mapLabResultItemRowToDomain(
  row: LabResultItemRow
): LabResultItem {
  return {
    id: row.id,

    labResultId:
      row.lab_result_id,

    analyteCode:
      row.analyte_code,

    analyteName:
      row.analyte_name,

    valueNumeric:
      toNumberOrNull(
        row.value_numeric
      ),

    valueText:
      row.value_text,

    unit:
      row.unit,

    referenceLow:
      toNumberOrNull(
        row.reference_low
      ),

    referenceHigh:
      toNumberOrNull(
        row.reference_high
      ),

    referenceText:
      row.reference_text,

    interpretation:
      row.interpretation,

    abnormalFlag:
      row.abnormal_flag,

    sortOrder:
      row.sort_order ?? 0,
  };
}