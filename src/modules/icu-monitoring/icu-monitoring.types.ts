/**
 * 23C — ICU Monitoring
 *
 * ICU observations are stored in hms.icu_monitoring_records and linked to
 * an ICU stay; authenticated actor fields are server-derived.
 */

export type ObservationValueType =
  | 'numeric'
  | 'text'
  | 'boolean'
  | 'datetime';

export interface IcuMonitoringMetadata {
  icu?: boolean;

  admissionId?: string | null;

  bedId?: string | null;

  monitoringType?: string | null;

  vitalSignType?: string | null;

  deviceId?: string | null;

  deviceType?: string | null;

  monitoringFrequency?: string | null;

  alertLevel?: string | null;

  source?: string | null;

  [key: string]: unknown;
}

export interface IcuMonitoringRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  requested_service_id: string | null;
  code_system: string | null;
  code: string | null;
  name: string;
  category: string | null;
  value_numeric: string | number | null;
  value_text: string | null;
  value_boolean: boolean | null;
  value_datetime: Date | string | null;
  unit: string | null;
  reference_range_low: string | number | null;
  reference_range_high: string | number | null;
  interpretation: string | null;
  status: string;
  observed_at: Date | string;
  recorded_by: string | null;
  body_site: string | null;
  method: string | null;
  note: string | null;
  metadata: IcuMonitoringMetadata;
}

export interface IcuMonitoring {
  id: string;
  patientId: string;
  encounterId: string | null;
  requestedServiceId: string | null;
  codeSystem: string | null;
  code: string | null;
  name: string;
  category: 'icu_monitoring';
  valueType: ObservationValueType;
  valueNumeric: number | null;
  valueText: string | null;
  valueBoolean: boolean | null;
  valueDatetime: string | null;
  unit: string | null;
  referenceRangeLow: number | null;
  referenceRangeHigh: number | null;
  interpretation: string | null;
  status: string;
  observedAt: string;
  recordedBy: string | null;
  bodySite: string | null;
  method: string | null;
  note: string | null;
  metadata: IcuMonitoringMetadata;
}

export interface CreateIcuMonitoringDto {
  patientId: string;

  encounterId?: string | null;

  requestedServiceId?: string | null;

  codeSystem?: string | null;

  code?: string | null;

  name: string;

  valueType:
    ObservationValueType;

  valueNumeric?: number | null;

  valueText?: string | null;

  valueBoolean?: boolean | null;

  valueDatetime?: string | null;

  unit?: string | null;

  referenceRangeLow?: number | null;

  referenceRangeHigh?: number | null;

  interpretation?: string | null;

  status?: string;

  observedAt: string;

  recordedBy?: string | null;

  bodySite?: string | null;

  method?: string | null;

  note?: string | null;

  admissionId?: string | null;

  bedId?: string | null;

  monitoringType?: string | null;

  vitalSignType?: string | null;

  deviceId?: string | null;

  deviceType?: string | null;

  monitoringFrequency?: string | null;

  alertLevel?: string | null;

  source?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateIcuMonitoringDto {
  patientId?: string;

  encounterId?: string | null;

  requestedServiceId?: string | null;

  codeSystem?: string | null;

  code?: string | null;

  name?: string;

  valueType?:
    ObservationValueType;

  valueNumeric?: number | null;

  valueText?: string | null;

  valueBoolean?: boolean | null;

  valueDatetime?: string | null;

  unit?: string | null;

  referenceRangeLow?: number | null;

  referenceRangeHigh?: number | null;

  interpretation?: string | null;

  status?: string;

  observedAt?: string;

  recordedBy?: string | null;

  bodySite?: string | null;

  method?: string | null;

  note?: string | null;

  admissionId?: string | null;

  bedId?: string | null;

  monitoringType?: string | null;

  vitalSignType?: string | null;

  deviceId?: string | null;

  deviceType?: string | null;

  monitoringFrequency?: string | null;

  alertLevel?: string | null;

  source?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchIcuMonitoringDto {
  patientId?: string;

  encounterId?: string;

  admissionId?: string;

  bedId?: string;

  monitoringType?: string;

  vitalSignType?: string;

  name?: string;

  code?: string;

  status?: string;

  alertLevel?: string;

  observedFrom?: string;

  observedTo?: string;

  recordedBy?: string;

  limit?: number;

  offset?: number;
}
