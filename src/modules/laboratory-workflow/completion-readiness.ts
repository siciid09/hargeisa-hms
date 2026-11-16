type Row = Record<string, unknown>;

export type LabOrderCompletionReadiness = {
  canComplete: boolean;
  blockers: string[];
  allItemsCancelled: boolean;
};

function text(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function normalized(value: unknown): string {
  return text(value).toLowerCase();
}

function isTrue(value: unknown): boolean {
  return value === true || normalized(value) === 'true';
}

export function assessLabOrderCompletion(input: {
  order: Row;
  items: Row[];
  results: Row[];
  specimens: Row[];
  itemCancellationAudits: Row[];
}): LabOrderCompletionReadiness {
  const { order, items, results, specimens, itemCancellationAudits } = input;
  const blockers: string[] = [];
  const orderId = text(order.id);
  const patientId = text(order.patient_id ?? order.patientId);
  const specimenRequired = isTrue(order.specimen_required ?? order.specimenRequired);

  if (normalized(order.status) !== 'in_progress') {
    blockers.push('Only an in-progress laboratory order can be completed.');
  }
  if (items.length === 0) {
    blockers.push('The order has no test items and cannot be completed.');
  }

  const cancellationAuditByItem = new Map<string, Row>();
  for (const audit of itemCancellationAudits) {
    const itemId = text(audit.entity_id ?? audit.entityId);
    if (itemId && text(audit.user_id ?? audit.userId) && text(audit.reason)) {
      cancellationAuditByItem.set(itemId, audit);
    }
  }

  let nonCancelledItemCount = 0;
  for (const item of items) {
    const itemId = text(item.id);
    const itemName = text(item.test_name_snapshot ?? item.testNameSnapshot) || 'Test';
    if (normalized(item.status) === 'cancelled') {
      if (!cancellationAuditByItem.has(itemId)) {
        blockers.push(`${itemName} is cancelled without an authenticated actor and recorded reason.`);
      }
      continue;
    }

    nonCancelledItemCount += 1;
    const itemResults = results.filter((result) =>
      text(result.lab_order_item_id ?? result.labOrderItemId) === itemId
      && normalized(result.result_status ?? result.resultStatus) !== 'cancelled'
    );

    if (itemResults.length === 0) {
      blockers.push(`${itemName} needs a final, verified result.`);
      continue;
    }
    if (itemResults.length > 1) {
      blockers.push(`${itemName} has multiple active results; resolve the duplicate results before completion.`);
      continue;
    }

    const result = itemResults[0];
    const resultStatus = normalized(result.result_status ?? result.resultStatus);
    if (resultStatus !== 'final' && resultStatus !== 'corrected') {
      blockers.push(`${itemName} has a ${resultStatus || 'non-final'} result; finalize and verify it before completion.`);
      continue;
    }
    if (!text(result.verified_by_staff_id ?? result.verifiedByStaffId)
      || !(result.verified_at ?? result.verifiedAt)) {
      blockers.push(`${itemName} result is not verified by Laboratory staff.`);
      continue;
    }

    const specimenId = text(result.specimen_id ?? result.specimenId);
    if (!specimenRequired && !specimenId) continue;
    if (!specimenId) {
      blockers.push(`${itemName} requires a linked specimen in processed state.`);
      continue;
    }
    const specimen = specimens.find((candidate) => text(candidate.id) === specimenId);
    if (!specimen
      || text(specimen.lab_order_id ?? specimen.labOrderId) !== orderId
      || text(specimen.patient_id ?? specimen.patientId) !== patientId) {
      blockers.push(`${itemName} result must link to a specimen for this patient and order.`);
      continue;
    }
    const specimenStatus = normalized(specimen.status);
    if (specimenStatus !== 'processed') {
      blockers.push(`${itemName} specimen is ${specimenStatus || 'not recorded'}; a specimen in processed state is required.`);
      continue;
    }
    const orderedSpecimenType = normalized(item.specimen_type_snapshot ?? item.specimenTypeSnapshot);
    const actualSpecimenType = normalized(specimen.specimen_type ?? specimen.specimenType);
    if (!orderedSpecimenType || !actualSpecimenType || orderedSpecimenType !== actualSpecimenType) {
      blockers.push(`${itemName} specimen type does not match the ordered test specimen type.`);
    }
  }

  const allItemsCancelled = items.length > 0 && nonCancelledItemCount === 0;
  if (allItemsCancelled) {
    blockers.push('Every test item is cancelled; the laboratory order must remain cancelled.');
  }

  return { canComplete: blockers.length === 0, blockers, allItemsCancelled };
}
