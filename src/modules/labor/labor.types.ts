export interface LaborRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  antenatal_id: string | null;
  labor_number: string;

  admitted_at: Date | string;

  onset_type: string | null;
  admission_source: string | null;

  gestational_age_weeks: string | number | null;

  cervical_dilation_cm: string | number | null;
  cervical_effacement_percent: string | number | null;

  station: string | null;

  fetal_presentation: string | null;
  fetal_position: string | null;

  membrane_status: string | null;
  rupture_of_membranes_at: Date | string | null;
  rupture_of_membranes_type: string | null;

  contractions_frequency: string | null;
  contractions_duration: string | null;
  contractions_strength: string | null;

  fetal_heart_rate: number | null;

  maternal_bp_systolic: number | null;
  maternal_bp_diastolic: number | null;

  maternal_temperature: string | number | null;
  maternal_pulse: number | null;
  maternal_respiratory_rate: number | null;

  pain_score: string | number | null;

  oxytocin_used: boolean;
  oxytocin_details: string | null;

  epidural_used: boolean;
  analgesia_given: string | null;

  fetal_monitoring: string | null;

  labor_progress_summary: string | null;
  complications: string | null;
  labor_plan: string | null;

  expected_delivery_mode: string | null;
  actual_delivery_mode: string | null;

  delivered_at: Date | string | null;

  status: string;

  attending_staff_id: string | null;

  notes: string | null;

  metadata: Record<string, unknown>;

  created_at: Date | string;
  updated_at: Date | string;
}

export interface Labor {
  id: string;
  patientId: string;
  encounterId: string | null;
  antenatalId: string | null;

  laborNumber: string;

  admittedAt: string;

  onsetType: string | null;
  admissionSource: string | null;

  gestationalAgeWeeks: number | null;

  cervicalDilationCm: number | null;
  cervicalEffacementPercent: number | null;

  station: string | null;

  fetalPresentation: string | null;
  fetalPosition: string | null;

  membraneStatus: string | null;

  ruptureOfMembranesAt: string | null;
  ruptureOfMembranesType: string | null;

  contractionsFrequency: string | null;
  contractionsDuration: string | null;
  contractionsStrength: string | null;

  fetalHeartRate: number | null;

  maternalBpSystolic: number | null;
  maternalBpDiastolic: number | null;

  maternalTemperature: number | null;
  maternalPulse: number | null;
  maternalRespiratoryRate: number | null;

  painScore: number | null;

  oxytocinUsed: boolean;
  oxytocinDetails: string | null;

  epiduralUsed: boolean;
  analgesiaGiven: string | null;

  fetalMonitoring: string | null;

  laborProgressSummary: string | null;
  complications: string | null;
  laborPlan: string | null;

  expectedDeliveryMode: string | null;
  actualDeliveryMode: string | null;

  deliveredAt: string | null;

  status: string;

  attendingStaffId: string | null;

  notes: string | null;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreateLaborDto {
  patientId: string;
  encounterId?: string | null;
  antenatalId?: string | null;

  laborNumber: string;

  admittedAt: string;

  onsetType?: string | null;
  admissionSource?: string | null;

  gestationalAgeWeeks?: number | null;

  cervicalDilationCm?: number | null;
  cervicalEffacementPercent?: number | null;

  station?: string | null;

  fetalPresentation?: string | null;
  fetalPosition?: string | null;

  membraneStatus?: string | null;

  ruptureOfMembranesAt?: string | null;
  ruptureOfMembranesType?: string | null;

  contractionsFrequency?: string | null;
  contractionsDuration?: string | null;
  contractionsStrength?: string | null;

  fetalHeartRate?: number | null;

  maternalBpSystolic?: number | null;
  maternalBpDiastolic?: number | null;

  maternalTemperature?: number | null;
  maternalPulse?: number | null;
  maternalRespiratoryRate?: number | null;

  painScore?: number | null;

  oxytocinUsed?: boolean;
  oxytocinDetails?: string | null;

  epiduralUsed?: boolean;
  analgesiaGiven?: string | null;

  fetalMonitoring?: string | null;

  laborProgressSummary?: string | null;
  complications?: string | null;
  laborPlan?: string | null;

  expectedDeliveryMode?: string | null;
  actualDeliveryMode?: string | null;

  deliveredAt?: string | null;

  status?: string;

  attendingStaffId?: string | null;

  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateLaborDto {
  patientId?: string;
  encounterId?: string | null;
  antenatalId?: string | null;

  laborNumber?: string;

  admittedAt?: string;

  onsetType?: string | null;
  admissionSource?: string | null;

  gestationalAgeWeeks?: number | null;

  cervicalDilationCm?: number | null;
  cervicalEffacementPercent?: number | null;

  station?: string | null;

  fetalPresentation?: string | null;
  fetalPosition?: string | null;

  membraneStatus?: string | null;

  ruptureOfMembranesAt?: string | null;
  ruptureOfMembranesType?: string | null;

  contractionsFrequency?: string | null;
  contractionsDuration?: string | null;
  contractionsStrength?: string | null;

  fetalHeartRate?: number | null;

  maternalBpSystolic?: number | null;
  maternalBpDiastolic?: number | null;

  maternalTemperature?: number | null;
  maternalPulse?: number | null;
  maternalRespiratoryRate?: number | null;

  painScore?: number | null;

  oxytocinUsed?: boolean;
  oxytocinDetails?: string | null;

  epiduralUsed?: boolean;
  analgesiaGiven?: string | null;

  fetalMonitoring?: string | null;

  laborProgressSummary?: string | null;
  complications?: string | null;
  laborPlan?: string | null;

  expectedDeliveryMode?: string | null;
  actualDeliveryMode?: string | null;

  deliveredAt?: string | null;

  status?: string;

  attendingStaffId?: string | null;

  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchLaborDto {
  patientId?: string;
  encounterId?: string;
  antenatalId?: string;

  laborNumber?: string;

  status?: string;

  admissionSource?: string;

  onsetType?: string;

  attendingStaffId?: string;

  limit?: number;
  offset?: number;
}