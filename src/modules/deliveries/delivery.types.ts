export interface DeliveryRow {
  id: string;

  patient_id: string;
  encounter_id: string | null;

  antenatal_id: string | null;
  labor_id: string | null;

  delivery_number: string;

  delivery_at: Date | string;

  delivery_mode: string;

  indication: string | null;

  place_of_delivery: string | null;

  delivering_staff_id: string | null;
  assistant_staff_id: string | null;

  anesthesia_type: string | null;
  analgesia_given: string | null;

  episiotomy: boolean | null;
  perineal_tear_degree: string | null;

  placenta_delivery_at: Date | string | null;
  placenta_complete: boolean | null;

  estimated_blood_loss_ml: string | number | null;

  maternal_complications: string | null;
  maternal_condition: string | null;

  postpartum_hemorrhage: boolean;

  hemorrhage_management: string | null;

  cord_clamping: string | null;
  cord_complications: string | null;

  cord_blood_collected: boolean;

  number_of_newborns: number;

  birth_summary: string | null;

  immediate_maternal_plan: string | null;
  newborn_plan: string | null;

  status: string;

  notes: string | null;

  metadata: Record<string, unknown>;

  created_at: Date | string;
  updated_at: Date | string;
}

export interface Delivery {
  id: string;

  patientId: string;
  encounterId: string | null;

  antenatalId: string | null;
  laborId: string | null;

  deliveryNumber: string;

  deliveryAt: string;

  deliveryMode: string;

  indication: string | null;

  placeOfDelivery: string | null;

  deliveringStaffId: string | null;
  assistantStaffId: string | null;

  anesthesiaType: string | null;
  analgesiaGiven: string | null;

  episiotomy: boolean | null;
  perinealTearDegree: string | null;

  placentaDeliveryAt: string | null;
  placentaComplete: boolean | null;

  estimatedBloodLossMl: number | null;

  maternalComplications: string | null;
  maternalCondition: string | null;

  postpartumHemorrhage: boolean;

  hemorrhageManagement: string | null;

  cordClamping: string | null;
  cordComplications: string | null;

  cordBloodCollected: boolean;

  numberOfNewborns: number;

  birthSummary: string | null;

  immediateMaternalPlan: string | null;
  newbornPlan: string | null;

  status: string;

  notes: string | null;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreateDeliveryDto {
  patientId: string;

  encounterId?: string | null;

  antenatalId?: string | null;

  laborId?: string | null;

  deliveryNumber: string;

  deliveryAt: string;

  deliveryMode: string;

  indication?: string | null;

  placeOfDelivery?: string | null;

  deliveringStaffId?: string | null;

  assistantStaffId?: string | null;

  anesthesiaType?: string | null;

  analgesiaGiven?: string | null;

  episiotomy?: boolean | null;

  perinealTearDegree?: string | null;

  placentaDeliveryAt?: string | null;

  placentaComplete?: boolean | null;

  estimatedBloodLossMl?: number | null;

  maternalComplications?: string | null;

  maternalCondition?: string | null;

  postpartumHemorrhage?: boolean;

  hemorrhageManagement?: string | null;

  cordClamping?: string | null;

  cordComplications?: string | null;

  cordBloodCollected?: boolean;

  numberOfNewborns?: number;

  birthSummary?: string | null;

  immediateMaternalPlan?: string | null;

  newbornPlan?: string | null;

  status?: string;

  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateDeliveryDto {
  patientId?: string;

  encounterId?: string | null;

  antenatalId?: string | null;

  laborId?: string | null;

  deliveryNumber?: string;

  deliveryAt?: string;

  deliveryMode?: string;

  indication?: string | null;

  placeOfDelivery?: string | null;

  deliveringStaffId?: string | null;

  assistantStaffId?: string | null;

  anesthesiaType?: string | null;

  analgesiaGiven?: string | null;

  episiotomy?: boolean | null;

  perinealTearDegree?: string | null;

  placentaDeliveryAt?: string | null;

  placentaComplete?: boolean | null;

  estimatedBloodLossMl?: number | null;

  maternalComplications?: string | null;

  maternalCondition?: string | null;

  postpartumHemorrhage?: boolean;

  hemorrhageManagement?: string | null;

  cordClamping?: string | null;

  cordComplications?: string | null;

  cordBloodCollected?: boolean;

  numberOfNewborns?: number;

  birthSummary?: string | null;

  immediateMaternalPlan?: string | null;

  newbornPlan?: string | null;

  status?: string;

  notes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchDeliveryDto {
  patientId?: string;

  encounterId?: string;

  antenatalId?: string;

  laborId?: string;

  deliveryNumber?: string;

  deliveryMode?: string;

  status?: string;

  deliveringStaffId?: string;

  limit?: number;

  offset?: number;
}