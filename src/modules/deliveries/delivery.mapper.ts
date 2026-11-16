import type {
  Delivery,
  DeliveryRow,
} from './delivery.types';

function dateToString(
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

function numberValue(
  value:
    | string
    | number
    | null
): number | null {
  if (value === null) {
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

export function mapDeliveryRowToDomain(
  row: DeliveryRow
): Delivery {
  const deliveryAt =
    dateToString(
      row.delivery_at
    );

  const createdAt =
    dateToString(
      row.created_at
    );

  const updatedAt =
    dateToString(
      row.updated_at
    );

  if (!deliveryAt) {
    throw new Error(
      'Delivery record is missing delivery_at.'
    );
  }

  if (!createdAt) {
    throw new Error(
      'Delivery record is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Delivery record is missing updated_at.'
    );
  }

  return {
    id: row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    antenatalId:
      row.antenatal_id,

    laborId:
      row.labor_id,

    deliveryNumber:
      row.delivery_number,

    deliveryAt,

    deliveryMode:
      row.delivery_mode,

    indication:
      row.indication,

    placeOfDelivery:
      row.place_of_delivery,

    deliveringStaffId:
      row.delivering_staff_id,

    assistantStaffId:
      row.assistant_staff_id,

    anesthesiaType:
      row.anesthesia_type,

    analgesiaGiven:
      row.analgesia_given,

    episiotomy:
      row.episiotomy,

    perinealTearDegree:
      row.perineal_tear_degree,

    placentaDeliveryAt:
      dateToString(
        row.placenta_delivery_at
      ),

    placentaComplete:
      row.placenta_complete,

    estimatedBloodLossMl:
      numberValue(
        row.estimated_blood_loss_ml
      ),

    maternalComplications:
      row.maternal_complications,

    maternalCondition:
      row.maternal_condition,

    postpartumHemorrhage:
      row.postpartum_hemorrhage,

    hemorrhageManagement:
      row.hemorrhage_management,

    cordClamping:
      row.cord_clamping,

    cordComplications:
      row.cord_complications,

    cordBloodCollected:
      row.cord_blood_collected,

    numberOfNewborns:
      row.number_of_newborns,

    birthSummary:
      row.birth_summary,

    immediateMaternalPlan:
      row.immediate_maternal_plan,

    newbornPlan:
      row.newborn_plan,

    status:
      row.status,

    notes:
      row.notes,

    metadata:
      row.metadata ?? {},

    createdAt,
    updatedAt,
  };
}