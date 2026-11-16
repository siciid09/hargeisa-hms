export interface PostpartumRow {
  id: string;

  patient_id: string;
  encounter_id: string | null;

  antenatal_id: string | null;
  labor_id: string | null;
  delivery_id: string | null;

  postpartum_number: string;

  assessed_at: Date | string;

  postpartum_day: number | null;

  assessed_by_staff_id: string | null;

  maternal_condition: string | null;

  blood_pressure_systolic: number | null;
  blood_pressure_diastolic: number | null;

  pulse: number | null;
  temperature: string | number | null;
  respiratory_rate: number | null;

  pain_score: string | number | null;

  bleeding_status: string | null;
  lochia_status: string | null;

  uterine_involution: string | null;

  perineal_status: string | null;
  cesarean_wound_status: string | null;

  breast_status: string | null;
  breastfeeding_status: string | null;

  bladder_status: string | null;
  bowel_status: string | null;

  mobility_status: string | null;

  emotional_status: string | null;
  depression_screening: string | null;

  contraception_counseling: string | null;

  discharge_medications: string | null;
  discharge_instructions: string | null;

  danger_signs_education: string | null;
  newborn_care_education: string | null;

  follow_up_plan: string | null;
  discharge_criteria: string | null;

  discharge_at: Date | string | null;

  status: string;

  complications: string | null;
  notes: string | null;

  metadata: Record<string, unknown>;

  created_at: Date | string;
  updated_at: Date | string;
}

export interface Postpartum {
  id: string;

  patientId: string;
  encounterId: string | null;

  antenatalId: string | null;
  laborId: string | null;
  deliveryId: string | null;

  postpartumNumber: string;

  assessedAt: string;

  postpartumDay: number | null;

  assessedByStaffId: string | null;

  maternalCondition: string | null;

  bloodPressureSystolic: number | null;
  bloodPressureDiastolic: number | null;

  pulse: number | null;
  temperature: number | null;
  respiratoryRate: number | null;

  painScore: number | null;

  bleedingStatus: string | null;
  lochiaStatus: string | null;

  uterineInvolution: string | null;

  perinealStatus: string | null;
  cesareanWoundStatus: string | null;

  breastStatus: string | null;
  breastfeedingStatus: string | null;

  bladderStatus: string | null;
  bowelStatus: string | null;

  mobilityStatus: string | null;

  emotionalStatus: string | null;
  depressionScreening: string | null;

  contraceptionCounseling: string | null;

  dischargeMedications: string | null;
  dischargeInstructions: string | null;

  dangerSignsEducation: string | null;
  newbornCareEducation: string | null;

  followUpPlan: string | null;
  dischargeCriteria: string | null;

  dischargeAt: string | null;

  status: string;

  complications: string | null;
  notes: string | null;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreatePostpartumDto {
  patientId: string;
  encounterId?: string | null;

  antenatalId?: string | null;
  laborId?: string | null;
  deliveryId?: string | null;

  postpartumNumber: string;

  assessedAt: string;

  postpartumDay?: number | null;

  assessedByStaffId?: string | null;

  maternalCondition?: string | null;

  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;

  pulse?: number | null;
  temperature?: number | null;
  respiratoryRate?: number | null;

  painScore?: number | null;

  bleedingStatus?: string | null;
  lochiaStatus?: string | null;

  uterineInvolution?: string | null;

  perinealStatus?: string | null;
  cesareanWoundStatus?: string | null;

  breastStatus?: string | null;
  breastfeedingStatus?: string | null;

  bladderStatus?: string | null;
  bowelStatus?: string | null;

  mobilityStatus?: string | null;

  emotionalStatus?: string | null;
  depressionScreening?: string | null;

  contraceptionCounseling?: string | null;

  dischargeMedications?: string | null;
  dischargeInstructions?: string | null;

  dangerSignsEducation?: string | null;
  newbornCareEducation?: string | null;

  followUpPlan?: string | null;
  dischargeCriteria?: string | null;

  dischargeAt?: string | null;

  status?: string;

  complications?: string | null;
  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdatePostpartumDto {
  patientId?: string;
  encounterId?: string | null;

  antenatalId?: string | null;
  laborId?: string | null;
  deliveryId?: string | null;

  postpartumNumber?: string;

  assessedAt?: string;

  postpartumDay?: number | null;

  assessedByStaffId?: string | null;

  maternalCondition?: string | null;

  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;

  pulse?: number | null;
  temperature?: number | null;
  respiratoryRate?: number | null;

  painScore?: number | null;

  bleedingStatus?: string | null;
  lochiaStatus?: string | null;

  uterineInvolution?: string | null;

  perinealStatus?: string | null;
  cesareanWoundStatus?: string | null;

  breastStatus?: string | null;
  breastfeedingStatus?: string | null;

  bladderStatus?: string | null;
  bowelStatus?: string | null;

  mobilityStatus?: string | null;

  emotionalStatus?: string | null;
  depressionScreening?: string | null;

  contraceptionCounseling?: string | null;

  dischargeMedications?: string | null;
  dischargeInstructions?: string | null;

  dangerSignsEducation?: string | null;
  newbornCareEducation?: string | null;

  followUpPlan?: string | null;
  dischargeCriteria?: string | null;

  dischargeAt?: string | null;

  status?: string;

  complications?: string | null;
  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchPostpartumDto {
  patientId?: string;
  encounterId?: string;

  antenatalId?: string;
  laborId?: string;
  deliveryId?: string;

  postpartumNumber?: string;

  status?: string;

  postpartumDay?: number;

  assessedByStaffId?: string;

  limit?: number;
  offset?: number;
}