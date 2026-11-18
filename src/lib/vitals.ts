// Standard vital signs with fixed units (B9, owner feedback 2026-11-18: vitals for outpatients too,
// with units prefilled). Codes are LOINC so vitals from Nursing, OPD and ER read the same way.

export type VitalDefinition = {
  key: string; name: string; unit: string; code: string; min: number; max: number; step: string;
};

export const VITALS: VitalDefinition[] = [
  { key: 'temperature', name: 'Temperature', unit: '°C', code: '8310-5', min: 30, max: 45, step: '0.1' },
  { key: 'pulse', name: 'Pulse rate', unit: 'beats/min', code: '8867-4', min: 20, max: 250, step: '1' },
  { key: 'systolic', name: 'Systolic blood pressure', unit: 'mmHg', code: '8480-6', min: 50, max: 260, step: '1' },
  { key: 'diastolic', name: 'Diastolic blood pressure', unit: 'mmHg', code: '8462-4', min: 20, max: 160, step: '1' },
  { key: 'respiratory', name: 'Respiratory rate', unit: 'breaths/min', code: '9279-1', min: 4, max: 80, step: '1' },
  { key: 'spo2', name: 'Oxygen saturation (SpO₂)', unit: '%', code: '59408-5', min: 50, max: 100, step: '1' },
  { key: 'weight', name: 'Body weight', unit: 'kg', code: '29463-7', min: 0.3, max: 300, step: '0.1' },
  { key: 'height', name: 'Body height', unit: 'cm', code: '8302-2', min: 20, max: 250, step: '0.1' },
  { key: 'glucose', name: 'Blood glucose', unit: 'mmol/L', code: '15074-8', min: 1, max: 40, step: '0.1' },
  { key: 'pain', name: 'Pain score', unit: '/10', code: '72514-3', min: 0, max: 10, step: '1' },
];

export const vitalFieldName = (key: string) => `vital_${key}`;
export const vitalLabel = (v: VitalDefinition) => `${v.name} (${v.unit})`;

export type VitalObservation = {
  name: string; code: string; codeSystem: 'LOINC'; category: 'vital-signs'; valueNumeric: number; unit: string; status: 'final';
};

/** Turns the filled-in fields into observations; returns an error for values outside the range. */
export function vitalsToObservations(values: Record<string, unknown>): { observations: VitalObservation[]; error?: string } {
  const observations: VitalObservation[] = [];
  for (const v of VITALS) {
    const raw = values[vitalFieldName(v.key)];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < v.min || n > v.max) return { observations: [], error: `${v.name} must be between ${v.min} and ${v.max} ${v.unit}.` };
    observations.push({ name: v.name, code: v.code, codeSystem: 'LOINC', category: 'vital-signs', valueNumeric: n, unit: v.unit, status: 'final' });
  }
  if (!observations.length) return { observations, error: 'Enter at least one vital sign.' };
  const sys = values[vitalFieldName('systolic')]; const dia = values[vitalFieldName('diastolic')];
  if (sys && dia && Number(dia) >= Number(sys)) return { observations: [], error: 'Diastolic pressure must be lower than systolic.' };
  return { observations };
}
