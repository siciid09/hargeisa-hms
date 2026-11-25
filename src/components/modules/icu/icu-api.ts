type ApiEnvelope<T> = {
  success?: boolean;
  data?: T;
  error?: { message?: string } | string;
};

type DatabaseRow = Record<string, unknown>;

export type IcuUnit = {
  id: string;
  facilityId: string | null;
  code: string | null;
  name: string | null;
  icuType: string | null;
  capacity: number | null;
  isActive: boolean | null;
};

export type IcuBed = {
  id: string;
  icuUnitId: string | null;
  bedId: string | null;
  bedNumber: string | null;
  bedType: string | null;
  monitoringLevel: string | null;
  status: string | null;
  isActive: boolean | null;
  operationalStatus: string | null;
  physicalActive: boolean | null;
  wardId: string | null;
  roomId: string | null;
  locationId: string | null;
  hasCardiacMonitor: boolean | null;
  hasVentilator: boolean | null;
  hasOxygen: boolean | null;
  hasSuction: boolean | null;
};

export type IcuStay = {
  id: string;
  facilityId: string | null;
  patientId: string | null;
  patientName?: string | null;
  medicalRecordNumber?: string | null;
  encounterId: string | null;
  admissionId: string | null;
  icuUnitId: string | null;
  icuBedId: string | null;
  stayNumber: string | null;
  admissionDatetime: string | null;
  status: string | null;
  acuityLevel: string | null;
  version: number | null;
  unitName: string | null;
  bedNumber: string | null;
};

export type IcuStayDetail = IcuStay & {
  admissionNumber: string | null;
  admissionSource: string | null;
  admissionReason: string | null;
  primaryDiagnosis: string | null;
  attendingStaffId: string | null;
  admittingStaffId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type IcuVentilator = {
  id: string;
  facilityId: string | null;
  assetId: string | null;
  equipmentCode: string | null;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  ventilatorType: string | null;
  status: string | null;
  currentIcuBedId: string | null;
  notes: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type IcuVentilatorAssignment = {
  id: string;
  icuStayId: string;
  patientId: string;
  ventilatorId: string;
  assignedAt: string | null;
  releasedAt: string | null;
  assignedBy: string | null;
  releasedBy: string | null;
  reason: string | null;
  notes: string | null;
  facilityId: string | null;
  assetId: string | null;
  equipmentCode: string | null;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  ventilatorType: string | null;
  ventilatorStatus: string | null;
  currentIcuBedId: string | null;
  assetNumber: string | null;
  assetName: string | null;
  assetStatus: string | null;
};

export type IcuStayAction =
  | { action: 'await-admission' }
  | { action: 'admit' }
  | { action: 'activate' }
  | { action: 'request-discharge' }
  | { action: 'resume-care' }
  | { action: 'cancel'; reason: string }
  | { action: 'assign-bed'; icuBedId: string; reason?: string }
  | { action: 'release-bed'; reason: string }
  | { action: 'assign-ventilator'; ventilatorId: string; reason: string; notes?: string }
  | { action: 'release-ventilator'; assignmentId: string; reason: string; notes?: string }
  | { action: 'transfer-out'; at: string; reason: string; destination: string; transferId: string }
  | { action: 'discharge'; at: string; reason: string; destination: string }
  | { action: 'death'; at: string; reason: string };

export type IcuStayMutationResult = {
  id: string;
  resourceType?: string;
  status?: string;
  version?: number;
};

export type IcuMonitoringRecord = {
  id: string;
  icuStayId: string;
  patientId: string;
  recordedAt: string | null;
  heartRate: number | null;
  respiratoryRate: number | null;
  systolicBp: number | null;
  diastolicBp: number | null;
  meanArterialPressure: number | null;
  oxygenSaturation: number | null;
  temperature: number | null;
  glucose: number | null;
  consciousnessLevel: string | null;
  painScore: number | null;
  oxygenSupport: string | null;
  oxygenFlow: number | null;
  oxygenUnit: string | null;
  neurologicalStatus: string | null;
  respiratoryStatus: string | null;
  cardiovascularStatus: string | null;
  otherFindings: string | null;
  source: string | null;
  supersedesId: string | null;
  correctionReason: string | null;
};

export type IcuAssessment = {
  id: string;
  icuStayId: string;
  patientId: string;
  assessmentDatetime: string | null;
  assessmentType: string | null;
  airwayStatus: string | null;
  breathingStatus: string | null;
  circulationStatus: string | null;
  neurologicalStatus: string | null;
  renalStatus: string | null;
  gastrointestinalStatus: string | null;
  infectionStatus: string | null;
  skinStatus: string | null;
  mobilityStatus: string | null;
  nutritionStatus: string | null;
  fluidStatus: string | null;
  assessmentSummary: string | null;
  clinicalPlan: string | null;
  assessmentStatus: string | null;
  finalizedAt: string | null;
  supersedesId: string | null;
  correctionReason: string | null;
};

export type IcuFluidRecord = {
  id: string;
  icuStayId: string;
  patientId: string;
  recordDatetime: string | null;
  recordType: string | null;
  category: string | null;
  amount: number | null;
  unit: string | null;
  sourceDescription: string | null;
  recordedBy: string | null;
  notes: string | null;
  createdAt: string | null;
  supersedesId: string | null;
  correctionReason: string | null;
};

export type IcuRoundRecord = {
  id: string;
  icuStayId: string;
  patientId: string;
  roundDatetime: string | null;
  roundType: string | null;
  leadStaffId: string | null;
  participants: string | null;
  clinicalSummary: string | null;
  assessment: string | null;
  plan: string | null;
  pendingActions: string | null;
  escalationRequired: boolean | null;
  escalationNotes: string | null;
  createdAt: string | null;
};

export type IcuClinicalEvent = {
  id: string;
  icuStayId: string;
  patientId: string;
  eventDatetime: string | null;
  eventType: string | null;
  severity: string | null;
  description: string | null;
  intervention: string | null;
  outcome: string | null;
  staffId: string | null;
  createdAt: string | null;
};

export type IcuHandover = {
  id: string;
  icuStayId: string;
  patientId: string;
  handoverDatetime: string | null;
  fromStaffId: string | null;
  toStaffId: string | null;
  shift: string | null;
  clinicalSummary: string | null;
  currentCondition: string | null;
  activeProblems: string | null;
  medications: string | null;
  devices: string | null;
  pendingTasks: string | null;
  risks: string | null;
  escalationPlan: string | null;
  notes: string | null;
  acknowledgedAt: string | null;
  acknowledgedByStaffId: string | null;
  createdAt: string | null;
};

export type IcuDischargeSummary = {
  id: string;
  icuStayId: string;
  patientId: string;
  summaryDatetime: string | null;
  preparedBy: string | null;
  admissionSummary: string | null;
  majorEvents: string | null;
  procedures: string | null;
  treatments: string | null;
  medications: string | null;
  clinicalCourse: string | null;
  conditionAtTransfer: string | null;
  outstandingIssues: string | null;
  followUpPlan: string | null;
  destination: string | null;
  notes: string | null;
  createdAt: string | null;
};

export type IcuVentilatorSetting = {
  id: string;
  ventilatorAssignmentId: string;
  recordedAt: string | null;
  recordedBy: string | null;
  mode: string | null;
  fio2: number | null;
  peep: number | null;
  pressureSupport: number | null;
  tidalVolume: number | null;
  respiratoryRate: number | null;
  inspiratoryPressure: number | null;
  inspiratoryTime: number | null;
  flowRate: number | null;
  targetSaturation: number | null;
  actualSaturation: number | null;
  otherSettings: Record<string, unknown> | null;
  clinicalReason: string | null;
  notes: string | null;
  createdAt: string | null;
  supersedesId: string | null;
  correctionReason: string | null;
};

export type IcuVentilatorEvent = {
  id: string;
  ventilatorAssignmentId: string;
  eventDatetime: string | null;
  eventType: string | null;
  severity: string | null;
  description: string | null;
  actionTaken: string | null;
  staffId: string | null;
  resolvedAt: string | null;
  createdAt: string | null;
  supersedesId: string | null;
  correctionReason: string | null;
};

export type IcuClinicalMutationResult = {
  id: string;
  resourceType?: string;
  patientId?: string;
  encounterId?: string;
};

export class IcuApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'IcuApiError';
  }
}

function field(row: DatabaseRow, snakeCase: string, camelCase: string): unknown {
  return row[snakeCase] ?? row[camelCase];
}

function text(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function boolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

function rows(value: unknown): DatabaseRow[] {
  return Array.isArray(value)
    ? value.filter((item): item is DatabaseRow => typeof item === 'object' && item !== null && !Array.isArray(item))
    : [];
}

export function normalizeIcuUnit(row: DatabaseRow): IcuUnit | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    facilityId: text(field(row, 'facility_id', 'facilityId')),
    code: text(field(row, 'code', 'code')),
    name: text(field(row, 'name', 'name')),
    icuType: text(field(row, 'icu_type', 'icuType')),
    capacity: number(field(row, 'capacity', 'capacity')),
    isActive: boolean(field(row, 'is_active', 'isActive')),
  };
}

export function normalizeIcuBed(row: DatabaseRow): IcuBed | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuUnitId: text(field(row, 'icu_unit_id', 'icuUnitId')),
    bedId: text(field(row, 'bed_id', 'bedId')),
    bedNumber: text(field(row, 'bed_number', 'bedNumber')),
    bedType: text(field(row, 'bed_type', 'bedType')),
    monitoringLevel: text(field(row, 'monitoring_level', 'monitoringLevel')),
    status: text(field(row, 'status', 'status')),
    isActive: boolean(field(row, 'is_active', 'isActive')),
    operationalStatus: text(field(row, 'operational_status', 'operationalStatus')),
    physicalActive: boolean(field(row, 'physical_active', 'physicalActive')),
    wardId: text(field(row, 'ward_id', 'wardId')),
    roomId: text(field(row, 'room_id', 'roomId')),
    locationId: text(field(row, 'location_id', 'locationId')),
    hasCardiacMonitor: boolean(field(row, 'has_cardiac_monitor', 'hasCardiacMonitor')),
    hasVentilator: boolean(field(row, 'has_ventilator', 'hasVentilator')),
    hasOxygen: boolean(field(row, 'has_oxygen', 'hasOxygen')),
    hasSuction: boolean(field(row, 'has_suction', 'hasSuction')),
  };
}

export function normalizeIcuStay(row: DatabaseRow): IcuStay | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    facilityId: text(field(row, 'facility_id', 'facilityId')),
    patientId: text(field(row, 'patient_id', 'patientId')),
    patientName: text(field(row, 'patient_name', 'patientName')),
    medicalRecordNumber: text(field(row, 'medical_record_number', 'medicalRecordNumber')),
    encounterId: text(field(row, 'encounter_id', 'encounterId')),
    admissionId: text(field(row, 'admission_id', 'admissionId')),
    icuUnitId: text(field(row, 'icu_unit_id', 'icuUnitId')),
    icuBedId: text(field(row, 'icu_bed_id', 'icuBedId')),
    stayNumber: text(field(row, 'stay_number', 'stayNumber')),
    admissionDatetime: text(field(row, 'admission_datetime', 'admissionDatetime')),
    status: text(field(row, 'status', 'status')),
    acuityLevel: text(field(row, 'acuity_level', 'acuityLevel')),
    version: number(field(row, 'version', 'version')),
    unitName: text(field(row, 'unit_name', 'unitName')),
    bedNumber: text(field(row, 'bed_number', 'bedNumber')),
  };
}

export function normalizeIcuStayDetail(row: DatabaseRow): IcuStayDetail | null {
  const stay = normalizeIcuStay(row);
  if (!stay) return null;
  return {
    ...stay,
    admissionNumber: text(field(row, 'admission_number', 'admissionNumber')),
    admissionSource: text(field(row, 'admission_source', 'admissionSource')),
    admissionReason: text(field(row, 'admission_reason', 'admissionReason')),
    primaryDiagnosis: text(field(row, 'primary_diagnosis', 'primaryDiagnosis')),
    attendingStaffId: text(field(row, 'attending_staff_id', 'attendingStaffId')),
    admittingStaffId: text(field(row, 'admitting_staff_id', 'admittingStaffId')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
    updatedAt: text(field(row, 'updated_at', 'updatedAt')),
  };
}

export function normalizeIcuVentilator(row: DatabaseRow): IcuVentilator | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    facilityId: text(field(row, 'facility_id', 'facilityId')),
    assetId: text(field(row, 'asset_id', 'assetId')),
    equipmentCode: text(field(row, 'equipment_code', 'equipmentCode')),
    manufacturer: text(field(row, 'manufacturer', 'manufacturer')),
    model: text(field(row, 'model', 'model')),
    serialNumber: text(field(row, 'serial_number', 'serialNumber')),
    ventilatorType: text(field(row, 'ventilator_type', 'ventilatorType')),
    status: text(field(row, 'status', 'status')),
    currentIcuBedId: text(field(row, 'current_icu_bed_id', 'currentIcuBedId')),
    notes: text(field(row, 'notes', 'notes')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
    updatedAt: text(field(row, 'updated_at', 'updatedAt')),
  };
}

export function normalizeIcuVentilatorAssignment(row: DatabaseRow): IcuVentilatorAssignment | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    ventilatorId: text(field(row, 'ventilator_id', 'ventilatorId')) ?? '',
    assignedAt: text(field(row, 'assigned_at', 'assignedAt')),
    releasedAt: text(field(row, 'released_at', 'releasedAt')),
    assignedBy: text(field(row, 'assigned_by', 'assignedBy')),
    releasedBy: text(field(row, 'released_by', 'releasedBy')),
    reason: text(field(row, 'reason', 'reason')),
    notes: text(field(row, 'notes', 'notes')),
    facilityId: text(field(row, 'facility_id', 'facilityId')),
    assetId: text(field(row, 'asset_id', 'assetId')),
    equipmentCode: text(field(row, 'equipment_code', 'equipmentCode')),
    manufacturer: text(field(row, 'manufacturer', 'manufacturer')),
    model: text(field(row, 'model', 'model')),
    serialNumber: text(field(row, 'serial_number', 'serialNumber')),
    ventilatorType: text(field(row, 'ventilator_type', 'ventilatorType')),
    ventilatorStatus: text(field(row, 'ventilator_status', 'ventilatorStatus')),
    currentIcuBedId: text(field(row, 'current_icu_bed_id', 'currentIcuBedId')),
    assetNumber: text(field(row, 'asset_number', 'assetNumber')),
    assetName: text(field(row, 'asset_name', 'assetName')),
    assetStatus: text(field(row, 'asset_status', 'assetStatus')),
  };
}

export function normalizeIcuMonitoringRecord(row: DatabaseRow): IcuMonitoringRecord | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    recordedAt: text(field(row, 'recorded_at', 'recordedAt')),
    heartRate: number(field(row, 'heart_rate', 'heartRate')),
    respiratoryRate: number(field(row, 'respiratory_rate', 'respiratoryRate')),
    systolicBp: number(field(row, 'systolic_bp', 'systolicBp')),
    diastolicBp: number(field(row, 'diastolic_bp', 'diastolicBp')),
    meanArterialPressure: number(field(row, 'mean_arterial_pressure', 'meanArterialPressure')),
    oxygenSaturation: number(field(row, 'oxygen_saturation', 'oxygenSaturation')),
    temperature: number(field(row, 'temperature', 'temperature')),
    glucose: number(field(row, 'glucose', 'glucose')),
    consciousnessLevel: text(field(row, 'consciousness_level', 'consciousnessLevel')),
    painScore: number(field(row, 'pain_score', 'painScore')),
    oxygenSupport: text(field(row, 'oxygen_support', 'oxygenSupport')),
    oxygenFlow: number(field(row, 'oxygen_flow', 'oxygenFlow')),
    oxygenUnit: text(field(row, 'oxygen_unit', 'oxygenUnit')),
    neurologicalStatus: text(field(row, 'neurological_status', 'neurologicalStatus')),
    respiratoryStatus: text(field(row, 'respiratory_status', 'respiratoryStatus')),
    cardiovascularStatus: text(field(row, 'cardiovascular_status', 'cardiovascularStatus')),
    otherFindings: text(field(row, 'other_findings', 'otherFindings')),
    source: text(field(row, 'source', 'source')),
    supersedesId: text(field(row, 'supersedes_id', 'supersedesId')),
    correctionReason: text(field(row, 'correction_reason', 'correctionReason')),
  };
}

export function normalizeIcuAssessment(row: DatabaseRow): IcuAssessment | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    assessmentDatetime: text(field(row, 'assessment_datetime', 'assessmentDatetime')),
    assessmentType: text(field(row, 'assessment_type', 'assessmentType')),
    airwayStatus: text(field(row, 'airway_status', 'airwayStatus')),
    breathingStatus: text(field(row, 'breathing_status', 'breathingStatus')),
    circulationStatus: text(field(row, 'circulation_status', 'circulationStatus')),
    neurologicalStatus: text(field(row, 'neurological_status', 'neurologicalStatus')),
    renalStatus: text(field(row, 'renal_status', 'renalStatus')),
    gastrointestinalStatus: text(field(row, 'gastrointestinal_status', 'gastrointestinalStatus')),
    infectionStatus: text(field(row, 'infection_status', 'infectionStatus')),
    skinStatus: text(field(row, 'skin_status', 'skinStatus')),
    mobilityStatus: text(field(row, 'mobility_status', 'mobilityStatus')),
    nutritionStatus: text(field(row, 'nutrition_status', 'nutritionStatus')),
    fluidStatus: text(field(row, 'fluid_status', 'fluidStatus')),
    assessmentSummary: text(field(row, 'assessment_summary', 'assessmentSummary')),
    clinicalPlan: text(field(row, 'clinical_plan', 'clinicalPlan')),
    assessmentStatus: text(field(row, 'assessment_status', 'assessmentStatus')),
    finalizedAt: text(field(row, 'finalized_at', 'finalizedAt')),
    supersedesId: text(field(row, 'supersedes_id', 'supersedesId')),
    correctionReason: text(field(row, 'correction_reason', 'correctionReason')),
  };
}

export function normalizeIcuFluidRecord(row: DatabaseRow): IcuFluidRecord | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    recordDatetime: text(field(row, 'record_datetime', 'recordDatetime')),
    recordType: text(field(row, 'record_type', 'recordType')),
    category: text(field(row, 'category', 'category')),
    amount: number(field(row, 'amount', 'amount')),
    unit: text(field(row, 'unit', 'unit')),
    sourceDescription: text(field(row, 'source_description', 'sourceDescription')),
    recordedBy: text(field(row, 'recorded_by', 'recordedBy')),
    notes: text(field(row, 'notes', 'notes')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
    supersedesId: text(field(row, 'supersedes_id', 'supersedesId')),
    correctionReason: text(field(row, 'correction_reason', 'correctionReason')),
  };
}

export function normalizeIcuRoundRecord(row: DatabaseRow): IcuRoundRecord | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    roundDatetime: text(field(row, 'round_datetime', 'roundDatetime')),
    roundType: text(field(row, 'round_type', 'roundType')),
    leadStaffId: text(field(row, 'lead_staff_id', 'leadStaffId')),
    participants: text(field(row, 'participants', 'participants')),
    clinicalSummary: text(field(row, 'clinical_summary', 'clinicalSummary')),
    assessment: text(field(row, 'assessment', 'assessment')),
    plan: text(field(row, 'plan', 'plan')),
    pendingActions: text(field(row, 'pending_actions', 'pendingActions')),
    escalationRequired: boolean(field(row, 'escalation_required', 'escalationRequired')),
    escalationNotes: text(field(row, 'escalation_notes', 'escalationNotes')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
  };
}

export function normalizeIcuClinicalEvent(row: DatabaseRow): IcuClinicalEvent | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    eventDatetime: text(field(row, 'event_datetime', 'eventDatetime')),
    eventType: text(field(row, 'event_type', 'eventType')),
    severity: text(field(row, 'severity', 'severity')),
    description: text(field(row, 'description', 'description')),
    intervention: text(field(row, 'intervention', 'intervention')),
    outcome: text(field(row, 'outcome', 'outcome')),
    staffId: text(field(row, 'staff_id', 'staffId')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
  };
}

export function normalizeIcuHandover(row: DatabaseRow): IcuHandover | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    handoverDatetime: text(field(row, 'handover_datetime', 'handoverDatetime')),
    fromStaffId: text(field(row, 'from_staff_id', 'fromStaffId')),
    toStaffId: text(field(row, 'to_staff_id', 'toStaffId')),
    shift: text(field(row, 'shift', 'shift')),
    clinicalSummary: text(field(row, 'clinical_summary', 'clinicalSummary')),
    currentCondition: text(field(row, 'current_condition', 'currentCondition')),
    activeProblems: text(field(row, 'active_problems', 'activeProblems')),
    medications: text(field(row, 'medications', 'medications')),
    devices: text(field(row, 'devices', 'devices')),
    pendingTasks: text(field(row, 'pending_tasks', 'pendingTasks')),
    risks: text(field(row, 'risks', 'risks')),
    escalationPlan: text(field(row, 'escalation_plan', 'escalationPlan')),
    notes: text(field(row, 'notes', 'notes')),
    acknowledgedAt: text(field(row, 'acknowledged_at', 'acknowledgedAt')),
    acknowledgedByStaffId: text(field(row, 'acknowledged_by_staff_id', 'acknowledgedByStaffId')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
  };
}

export function normalizeIcuDischargeSummary(row: DatabaseRow): IcuDischargeSummary | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    icuStayId: text(field(row, 'icu_stay_id', 'icuStayId')) ?? '',
    patientId: text(field(row, 'patient_id', 'patientId')) ?? '',
    summaryDatetime: text(field(row, 'summary_datetime', 'summaryDatetime')),
    preparedBy: text(field(row, 'prepared_by', 'preparedBy')),
    admissionSummary: text(field(row, 'admission_summary', 'admissionSummary')),
    majorEvents: text(field(row, 'major_events', 'majorEvents')),
    procedures: text(field(row, 'procedures', 'procedures')),
    treatments: text(field(row, 'treatments', 'treatments')),
    medications: text(field(row, 'medications', 'medications')),
    clinicalCourse: text(field(row, 'clinical_course', 'clinicalCourse')),
    conditionAtTransfer: text(field(row, 'condition_at_transfer', 'conditionAtTransfer')),
    outstandingIssues: text(field(row, 'outstanding_issues', 'outstandingIssues')),
    followUpPlan: text(field(row, 'follow_up_plan', 'followUpPlan')),
    destination: text(field(row, 'destination', 'destination')),
    notes: text(field(row, 'notes', 'notes')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
  };
}

export function normalizeIcuVentilatorSetting(row: DatabaseRow): IcuVentilatorSetting | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  const otherSettings = field(row, 'other_settings', 'otherSettings');
  return {
    id,
    ventilatorAssignmentId: text(field(row, 'ventilator_assignment_id', 'ventilatorAssignmentId')) ?? '',
    recordedAt: text(field(row, 'recorded_at', 'recordedAt')),
    recordedBy: text(field(row, 'recorded_by', 'recordedBy')),
    mode: text(field(row, 'mode', 'mode')),
    fio2: number(field(row, 'fio2', 'fio2')),
    peep: number(field(row, 'peep', 'peep')),
    pressureSupport: number(field(row, 'pressure_support', 'pressureSupport')),
    tidalVolume: number(field(row, 'tidal_volume', 'tidalVolume')),
    respiratoryRate: number(field(row, 'respiratory_rate', 'respiratoryRate')),
    inspiratoryPressure: number(field(row, 'inspiratory_pressure', 'inspiratoryPressure')),
    inspiratoryTime: number(field(row, 'inspiratory_time', 'inspiratoryTime')),
    flowRate: number(field(row, 'flow_rate', 'flowRate')),
    targetSaturation: number(field(row, 'target_saturation', 'targetSaturation')),
    actualSaturation: number(field(row, 'actual_saturation', 'actualSaturation')),
    otherSettings: typeof otherSettings === 'object' && otherSettings !== null && !Array.isArray(otherSettings) ? otherSettings as Record<string, unknown> : null,
    clinicalReason: text(field(row, 'clinical_reason', 'clinicalReason')),
    notes: text(field(row, 'notes', 'notes')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
    supersedesId: text(field(row, 'supersedes_id', 'supersedesId')),
    correctionReason: text(field(row, 'correction_reason', 'correctionReason')),
  };
}

export function normalizeIcuVentilatorEvent(row: DatabaseRow): IcuVentilatorEvent | null {
  const id = text(field(row, 'id', 'id'));
  if (!id) return null;
  return {
    id,
    ventilatorAssignmentId: text(field(row, 'ventilator_assignment_id', 'ventilatorAssignmentId')) ?? '',
    eventDatetime: text(field(row, 'event_datetime', 'eventDatetime')),
    eventType: text(field(row, 'event_type', 'eventType')),
    severity: text(field(row, 'severity', 'severity')),
    description: text(field(row, 'description', 'description')),
    actionTaken: text(field(row, 'action_taken', 'actionTaken')),
    staffId: text(field(row, 'staff_id', 'staffId')),
    resolvedAt: text(field(row, 'resolved_at', 'resolvedAt')),
    createdAt: text(field(row, 'created_at', 'createdAt')),
    supersedesId: text(field(row, 'supersedes_id', 'supersedesId')),
    correctionReason: text(field(row, 'correction_reason', 'correctionReason')),
  };
}

async function requestData<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });

  let envelope: ApiEnvelope<T>;
  try {
    envelope = await response.json() as ApiEnvelope<T>;
  } catch {
    throw new IcuApiError('The ICU service returned an unreadable response.', response.status);
  }

  if (!response.ok || !envelope.success || envelope.data === undefined) {
    const message = typeof envelope.error === 'string' ? envelope.error : envelope.error?.message;
    if (response.status === 401) throw new IcuApiError('Your session has expired. Sign in again to continue.', response.status);
    if (response.status === 403) throw new IcuApiError('Your account does not have permission to access this ICU information or perform this action.', response.status);
    throw new IcuApiError(message || 'The ICU request could not be completed.', response.status);
  }
  return envelope.data;
}

async function getRows(token: string, path: string, signal?: AbortSignal): Promise<DatabaseRow[]> {
  const data = await requestData<unknown>(token, path, { method: 'GET', signal });
  if (!Array.isArray(data)) throw new IcuApiError('The ICU service returned an unexpected list response.', 200);
  return rows(data);
}

export async function getIcuUnits(token: string, signal?: AbortSignal): Promise<IcuUnit[]> {
  return (await getRows(token, '/api/v1/icu-units', signal)).map(normalizeIcuUnit).filter((item): item is IcuUnit => item !== null);
}

export async function getIcuBeds(token: string, signal?: AbortSignal): Promise<IcuBed[]> {
  const pageSize = 100;
  const allBeds: IcuBed[] = [];
  let offset = 0;

  while (true) {
    const page = await getRows(token, `/api/v1/icu-beds?limit=${pageSize}&offset=${offset}`, signal);
    allBeds.push(...page.map(normalizeIcuBed).filter((item): item is IcuBed => item !== null));
    if (page.length < pageSize) return allBeds;
    offset += page.length;
  }
}

export async function getIcuVentilators(token: string, facilityId: string, signal?: AbortSignal): Promise<IcuVentilator[]> {
  const path = `/api/v1/ventilators?facilityId=${encodeURIComponent(facilityId)}`;
  return (await getRows(token, path, signal)).map(normalizeIcuVentilator).filter((item): item is IcuVentilator => item !== null);
}

export async function getIcuStays(token: string, signal?: AbortSignal): Promise<IcuStay[]> {
  return (await getRows(token, '/api/v1/icu-stays', signal)).map(normalizeIcuStay).filter((item): item is IcuStay => item !== null);
}

export async function getIcuStay(token: string, stayId: string, signal?: AbortSignal): Promise<IcuStayDetail> {
  const row = await requestData<unknown>(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}`, { method: 'GET', signal });
  if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new IcuApiError('The ICU service returned an unexpected stay response.', 200);
  const detail = normalizeIcuStayDetail(row as DatabaseRow);
  if (!detail) throw new IcuApiError('The ICU service returned an invalid stay response.', 200);
  return detail;
}

export async function getIcuStayMonitoringRecords(token: string, stayId: string, signal?: AbortSignal): Promise<IcuMonitoringRecord[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/monitoring`;
  return (await getRows(token, path, signal)).map(normalizeIcuMonitoringRecord).filter((item): item is IcuMonitoringRecord => item !== null);
}

export async function getIcuStayAssessments(token: string, stayId: string, signal?: AbortSignal): Promise<IcuAssessment[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/assessments`;
  return (await getRows(token, path, signal)).map(normalizeIcuAssessment).filter((item): item is IcuAssessment => item !== null);
}

export async function getIcuStayFluidRecords(token: string, stayId: string, signal?: AbortSignal): Promise<IcuFluidRecord[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/fluids`;
  return (await getRows(token, path, signal)).map(normalizeIcuFluidRecord).filter((item): item is IcuFluidRecord => item !== null);
}

export async function getIcuStayRounds(token: string, stayId: string, signal?: AbortSignal): Promise<IcuRoundRecord[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/rounds`;
  return (await getRows(token, path, signal)).map(normalizeIcuRoundRecord).filter((item): item is IcuRoundRecord => item !== null);
}

export async function getIcuStayClinicalEvents(token: string, stayId: string, signal?: AbortSignal): Promise<IcuClinicalEvent[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/clinical-events`;
  return (await getRows(token, path, signal)).map(normalizeIcuClinicalEvent).filter((item): item is IcuClinicalEvent => item !== null);
}

export async function getIcuStayHandovers(token: string, stayId: string, signal?: AbortSignal): Promise<IcuHandover[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/handovers`;
  return (await getRows(token, path, signal)).map(normalizeIcuHandover).filter((item): item is IcuHandover => item !== null);
}

export async function getIcuStayDischargeSummaries(token: string, stayId: string, signal?: AbortSignal): Promise<IcuDischargeSummary[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/discharge-summaries`;
  return (await getRows(token, path, signal)).map(normalizeIcuDischargeSummary).filter((item): item is IcuDischargeSummary => item !== null);
}

export async function getIcuStayVentilatorAssignments(token: string, stayId: string, signal?: AbortSignal): Promise<IcuVentilatorAssignment[]> {
  const path = `/api/v1/icu-stays/${encodeURIComponent(stayId)}/ventilator-assignments`;
  return (await getRows(token, path, signal)).map(normalizeIcuVentilatorAssignment).filter((item): item is IcuVentilatorAssignment => item !== null);
}

async function clinicalMutation(token: string, path: string, method: 'POST' | 'PATCH', body: Record<string, unknown>, idempotencyKey = globalThis.crypto.randomUUID()): Promise<IcuClinicalMutationResult> {
  const data = await requestData<unknown>(token, path, {
    method,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(body),
  });
  if (typeof data !== 'object' || data === null || Array.isArray(data) || typeof (data as DatabaseRow).id !== 'string') {
    throw new IcuApiError('The ICU clinical record response could not be verified.', 200);
  }
  return data as IcuClinicalMutationResult;
}

export async function getIcuVentilatorSettings(token: string, assignmentId: string, signal?: AbortSignal): Promise<IcuVentilatorSetting[]> {
  const path = `/api/v1/ventilator-assignments/${encodeURIComponent(assignmentId)}/records/settings`;
  return (await getRows(token, path, signal)).map(normalizeIcuVentilatorSetting).filter((item): item is IcuVentilatorSetting => item !== null);
}

export async function createIcuVentilatorSetting(token: string, assignmentId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/ventilator-assignments/${encodeURIComponent(assignmentId)}/records/settings`, 'POST', body);
}

export async function getIcuVentilatorEvents(token: string, assignmentId: string, signal?: AbortSignal): Promise<IcuVentilatorEvent[]> {
  const path = `/api/v1/ventilator-assignments/${encodeURIComponent(assignmentId)}/records/events`;
  return (await getRows(token, path, signal)).map(normalizeIcuVentilatorEvent).filter((item): item is IcuVentilatorEvent => item !== null);
}

export async function createIcuVentilatorEvent(token: string, assignmentId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/ventilator-assignments/${encodeURIComponent(assignmentId)}/records/events`, 'POST', body);
}

export async function createIcuMonitoringRecord(token: string, stayId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/monitoring`, 'POST', body);
}

export async function createIcuAssessment(token: string, stayId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/assessments`, 'POST', body);
}

export async function createIcuFluidRecord(token: string, stayId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/fluids`, 'POST', body);
}

export async function createIcuRound(token: string, stayId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/rounds`, 'POST', body);
}

export async function createIcuClinicalEvent(token: string, stayId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/clinical-events`, 'POST', body);
}

export async function createIcuHandover(token: string, stayId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/handovers`, 'POST', body);
}

export async function createIcuDischargeSummary(token: string, stayId: string, body: Record<string, unknown>, idempotencyKey?: string): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/discharge-summaries`, 'POST', body, idempotencyKey);
}

export async function acknowledgeIcuHandover(token: string, stayId: string, handoverId: string): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/handovers/${encodeURIComponent(handoverId)}/acknowledge`, 'POST', {});
}

export async function updateIcuAssessmentDraft(token: string, stayId: string, assessmentId: string, body: Record<string, unknown>): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/records/assessments/${encodeURIComponent(assessmentId)}`, 'PATCH', body);
}

export async function finalizeIcuAssessment(token: string, stayId: string, assessmentId: string): Promise<IcuClinicalMutationResult> {
  return clinicalMutation(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}/assessments/${encodeURIComponent(assessmentId)}/finalize`, 'POST', {});
}

export async function updateIcuStay(
  token: string,
  stayId: string,
  expectedVersion: number,
  action: IcuStayAction,
): Promise<IcuStayMutationResult> {
  const data = await requestData<unknown>(token, `/api/v1/icu-stays/${encodeURIComponent(stayId)}`, {
    method: 'PATCH',
    headers: { 'Idempotency-Key': globalThis.crypto.randomUUID() },
    body: JSON.stringify({ ...action, expectedVersion }),
  });
  if (typeof data !== 'object' || data === null || Array.isArray(data) || typeof (data as DatabaseRow).id !== 'string') {
    throw new IcuApiError('The ICU action response could not be verified.', 200);
  }
  return data as IcuStayMutationResult;
}
