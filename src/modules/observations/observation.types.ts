export interface Observation {
  id: string;
  patientId: string;
  encounterId: string | null;
  requestedServiceId: string | null;
  codeSystem: string | null;
  code: string | null;
  name: string;
  category: string | null;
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
  metadata: Record<string, unknown>;
}

export interface CreateObservationDTO {
  patientId: string;
  encounterId?: string | null;
  requestedServiceId?: string | null;
  codeSystem?: string | null;
  code?: string | null;
  name: string;
  category?: string | null;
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
  metadata?: Record<string, unknown>;
}

export interface UpdateObservationDTO {
  encounterId?: string | null;
  requestedServiceId?: string | null;
  codeSystem?: string | null;
  code?: string | null;
  name?: string;
  category?: string | null;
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
  metadata?: Record<string, unknown>;
}

export interface ObservationSearchDTO {
  patientId?: string;
  encounterId?: string;
  requestedServiceId?: string;
  codeSystem?: string;
  code?: string;
  name?: string;
  category?: string;
  status?: string;
  recordedBy?: string;
  observedFrom?: string;
  observedTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface ObservationListResult {
  data: Observation[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}