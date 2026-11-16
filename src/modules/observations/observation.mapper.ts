import type {
  Observation,
} from './observation.types';

export interface ObservationRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  requested_service_id: string | null;
  code_system: string | null;
  code: string | null;
  name: string;
  category: string | null;
  value_numeric: number | string | null;
  value_text: string | null;
  value_boolean: boolean | null;
  value_datetime: string | Date | null;
  unit: string | null;
  reference_range_low:
    | number
    | string
    | null;
  reference_range_high:
    | number
    | string
    | null;
  interpretation: string | null;
  status: string;
  observed_at: string | Date;
  recorded_by: string | null;
  body_site: string | null;
  method: string | null;
  note: string | null;
  metadata:
    | Record<string, unknown>
    | null;
}

function toNullableNumber(
  value: number | string | null
): number | null {
  if (value === null) {
    return null;
  }

  return Number(value);
}

function toNullableDateTime(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

function toRequiredDateTime(
  value: string | Date
): string {
  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapObservationRowToDomain(
  row: ObservationRow
): Observation {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    requestedServiceId:
      row.requested_service_id,
    codeSystem: row.code_system,
    code: row.code,
    name: row.name,
    category: row.category,
    valueNumeric:
      toNullableNumber(
        row.value_numeric
      ),
    valueText: row.value_text,
    valueBoolean: row.value_boolean,
    valueDatetime:
      toNullableDateTime(
        row.value_datetime
      ),
    unit: row.unit,
    referenceRangeLow:
      toNullableNumber(
        row.reference_range_low
      ),
    referenceRangeHigh:
      toNullableNumber(
        row.reference_range_high
      ),
    interpretation:
      row.interpretation,
    status: row.status,
    observedAt:
      toRequiredDateTime(
        row.observed_at
      ),
    recordedBy: row.recorded_by,
    bodySite: row.body_site,
    method: row.method,
    note: row.note,
    metadata: row.metadata ?? {},
  };
}