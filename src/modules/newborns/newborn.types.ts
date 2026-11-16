export interface NewbornRow {
  id: string;

  mother_patient_id: string;
  newborn_patient_id: string | null;

  encounter_id: string | null;

  delivery_id: string | null;
  labor_id: string | null;

  newborn_number: string;

  birth_order: number | null;

  sex_at_birth: string | null;

  birth_at: Date | string;

  gestational_age_weeks: string | number | null;
  gestational_age_days: number | null;

  birth_weight_g: string | number | null;
  birth_length_cm: string | number | null;
  head_circumference_cm: string | number | null;

  apgar_1_minute: number | null;
  apgar_5_minute: number | null;
  apgar_10_minute: number | null;

  presentation: string | null;
  delivery_mode: string | null;

  resuscitation_required: boolean;

  resuscitation_summary: string | null;

  respiratory_status: string | null;
  cardiovascular_status: string | null;
  neurological_status: string | null;

  temperature: string | number | null;
  heart_rate: number | null;
  respiratory_rate: number | null;
  oxygen_saturation: string | number | null;

  feeding_method: string | null;
  feeding_status: string | null;

  glucose_mmol_l: string | number | null;

  vitamin_k_given: boolean | null;
  eye_prophylaxis_given: boolean | null;

  immunizations_given: string | null;

  congenital_anomalies: string | null;
  birth_injuries: string | null;

  infection_risk: string | null;

  maternal_complications: string | null;

  newborn_condition: string | null;

  nicu_required: boolean;

  nicu_reason: string | null;

  newborn_location_id: string | null;

  attending_staff_id: string | null;
  pediatric_staff_id: string | null;

  discharge_at: Date | string | null;

  discharge_destination: string | null;
  discharge_instructions: string | null;

  status: string;

  notes: string | null;

  metadata: Record<string, unknown>;

  created_at: Date | string;
  updated_at: Date | string;
}

export interface Newborn {
  id: string;

  motherPatientId: string;
  newbornPatientId: string | null;

  encounterId: string | null;

  deliveryId: string | null;
  laborId: string | null;

  newbornNumber: string;

  birthOrder: number | null;

  sexAtBirth: string | null;

  birthAt: string;

  gestationalAgeWeeks: number | null;
  gestationalAgeDays: number | null;

  birthWeightG: number | null;
  birthLengthCm: number | null;
  headCircumferenceCm: number | null;

  apgar1Minute: number | null;
  apgar5Minute: number | null;
  apgar10Minute: number | null;

  presentation: string | null;
  deliveryMode: string | null;

  resuscitationRequired: boolean;

  resuscitationSummary: string | null;

  respiratoryStatus: string | null;
  cardiovascularStatus: string | null;
  neurologicalStatus: string | null;

  temperature: number | null;
  heartRate: number | null;
  respiratoryRate: number | null;
  oxygenSaturation: number | null;

  feedingMethod: string | null;
  feedingStatus: string | null;

  glucoseMmolL: number | null;

  vitaminKGiven: boolean | null;
  eyeProphylaxisGiven: boolean | null;

  immunizationsGiven: string | null;

  congenitalAnomalies: string | null;
  birthInjuries: string | null;

  infectionRisk: string | null;

  maternalComplications: string | null;

  newbornCondition: string | null;

  nicuRequired: boolean;

  nicuReason: string | null;

  newbornLocationId: string | null;

  attendingStaffId: string | null;
  pediatricStaffId: string | null;

  dischargeAt: string | null;

  dischargeDestination: string | null;
  dischargeInstructions: string | null;

  status: string;

  notes: string | null;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreateNewbornDto {
  motherPatientId: string;

  newbornPatientId?: string | null;

  encounterId?: string | null;

  deliveryId?: string | null;
  laborId?: string | null;

  newbornNumber: string;

  birthOrder?: number | null;

  sexAtBirth?: string | null;

  birthAt: string;

  gestationalAgeWeeks?: number | null;
  gestationalAgeDays?: number | null;

  birthWeightG?: number | null;
  birthLengthCm?: number | null;
  headCircumferenceCm?: number | null;

  apgar1Minute?: number | null;
  apgar5Minute?: number | null;
  apgar10Minute?: number | null;

  presentation?: string | null;
  deliveryMode?: string | null;

  resuscitationRequired?: boolean;

  resuscitationSummary?: string | null;

  respiratoryStatus?: string | null;
  cardiovascularStatus?: string | null;
  neurologicalStatus?: string | null;

  temperature?: number | null;
  heartRate?: number | null;
  respiratoryRate?: number | null;
  oxygenSaturation?: number | null;

  feedingMethod?: string | null;
  feedingStatus?: string | null;

  glucoseMmolL?: number | null;

  vitaminKGiven?: boolean | null;
  eyeProphylaxisGiven?: boolean | null;

  immunizationsGiven?: string | null;

  congenitalAnomalies?: string | null;
  birthInjuries?: string | null;

  infectionRisk?: string | null;

  maternalComplications?: string | null;

  newbornCondition?: string | null;

  nicuRequired?: boolean;

  nicuReason?: string | null;

  newbornLocationId?: string | null;

  attendingStaffId?: string | null;
  pediatricStaffId?: string | null;

  dischargeAt?: string | null;

  dischargeDestination?: string | null;
  dischargeInstructions?: string | null;

  status?: string;

  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateNewbornDto {
  motherPatientId?: string;

  newbornPatientId?: string | null;

  encounterId?: string | null;

  deliveryId?: string | null;
  laborId?: string | null;

  newbornNumber?: string;

  birthOrder?: number | null;

  sexAtBirth?: string | null;

  birthAt?: string;

  gestationalAgeWeeks?: number | null;
  gestationalAgeDays?: number | null;

  birthWeightG?: number | null;
  birthLengthCm?: number | null;
  headCircumferenceCm?: number | null;

  apgar1Minute?: number | null;
  apgar5Minute?: number | null;
  apgar10Minute?: number | null;

  presentation?: string | null;
  deliveryMode?: string | null;

  resuscitationRequired?: boolean;

  resuscitationSummary?: string | null;

  respiratoryStatus?: string | null;
  cardiovascularStatus?: string | null;
  neurologicalStatus?: string | null;

  temperature?: number | null;
  heartRate?: number | null;
  respiratoryRate?: number | null;
  oxygenSaturation?: number | null;

  feedingMethod?: string | null;
  feedingStatus?: string | null;

  glucoseMmolL?: number | null;

  vitaminKGiven?: boolean | null;
  eyeProphylaxisGiven?: boolean | null;

  immunizationsGiven?: string | null;

  congenitalAnomalies?: string | null;
  birthInjuries?: string | null;

  infectionRisk?: string | null;

  maternalComplications?: string | null;

  newbornCondition?: string | null;

  nicuRequired?: boolean;

  nicuReason?: string | null;

  newbornLocationId?: string | null;

  attendingStaffId?: string | null;
  pediatricStaffId?: string | null;

  dischargeAt?: string | null;

  dischargeDestination?: string | null;
  dischargeInstructions?: string | null;

  status?: string;

  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchNewbornDto {
  motherPatientId?: string;
  newbornPatientId?: string;

  encounterId?: string;

  deliveryId?: string;
  laborId?: string;

  newbornNumber?: string;

  status?: string;

  sexAtBirth?: string;

  nicuRequired?: boolean;

  attendingStaffId?: string;
  pediatricStaffId?: string;

  limit?: number;
  offset?: number;
}