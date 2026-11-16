export type EncounterCreateFormValues = Record<string, string | boolean | number>;

/** Planned encounters cannot carry lifecycle timestamps. */
export function normalizeEncounterCreatePayload(
  values: EncounterCreateFormValues
): EncounterCreateFormValues {
  if (values.status !== 'planned') return values;

  const plannedValues = { ...values };
  delete plannedValues.startedAt;
  delete plannedValues.endedAt;
  return plannedValues;
}
