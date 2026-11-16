import type {
  IcuMonitoring,
  IcuMonitoringRow,
  ObservationValueType,
} from './icu-monitoring.types';

function toNumber(
  value:
    | string
    | number
    | null
): number | null {
  if (
    value === null ||
    value === undefined
  ) {
    return null;
  }

  const parsed =
    typeof value === 'number'
      ? value
      : Number(value);

  return Number.isFinite(
    parsed
  )
    ? parsed
    : null;
}

function toDateString(
  value:
    | Date
    | string
    | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

function determineValueType(
  row: IcuMonitoringRow
): ObservationValueType {
  if (
    row.value_numeric !==
    null
  ) {
    return 'numeric';
  }

  if (
    row.value_boolean !==
    null
  ) {
    return 'boolean';
  }

  if (
    row.value_datetime !==
    null
  ) {
    return 'datetime';
  }

  return 'text';
}

export function mapIcuMonitoringRowToDomain(
  row: IcuMonitoringRow
): IcuMonitoring {
  const observedAt =
    toDateString(
      row.observed_at
    );

  if (!observedAt) {
    throw new Error(
      'ICU monitoring record is missing observed_at.'
    );
  }

  return {
    id:
      row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    requestedServiceId:
      row.requested_service_id,

    codeSystem:
      row.code_system,

    code:
      row.code,

    name:
      row.name,

    category:
      'icu_monitoring',

    valueType:
      determineValueType(
        row
      ),

    valueNumeric:
      toNumber(
        row.value_numeric
      ),

    valueText:
      row.value_text,

    valueBoolean:
      row.value_boolean,

    valueDatetime:
      toDateString(
        row.value_datetime
      ),

    unit:
      row.unit,

    referenceRangeLow:
      toNumber(
        row.reference_range_low
      ),

    referenceRangeHigh:
      toNumber(
        row.reference_range_high
      ),

    interpretation:
      row.interpretation,

    status:
      row.status,

    observedAt,

    recordedBy:
      row.recorded_by,

    bodySite:
      row.body_site,

    method:
      row.method,

    note:
      row.note,

    metadata:
      row.metadata ?? {},
  };
}