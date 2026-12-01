// Fixed choices for form fields that used to be free text (owner feedback 2026-11-18: "no free
// typing where a choice exists"). Values are the lower-case codes already used by good data
// (e.g. encounter_type 'outpatient', route 'oral', dose unit 'tablet'); labels are what staff read.
// The API still accepts any text, so older records keep their value: `choices()` adds the
// current value to the list when it is not one of the presets, so editing never blanks it.

export type Choice = { value: string; label: string };

const list = (pairs: Array<string | [string, string]>): Choice[] =>
  pairs.map((p) => (Array.isArray(p) ? { value: p[0], label: p[1] } : { value: p, label: p.charAt(0).toUpperCase() + p.slice(1).replaceAll('_', ' ') }));

export const ENCOUNTER_TYPES = list(['outpatient', 'inpatient', 'emergency', ['day_case', 'Day case'], 'follow_up', 'antenatal', 'postnatal', 'immunization', 'teleconsultation']);
export const SERVICE_TYPES = list(['general_medicine', 'paediatrics', ['obstetrics_gynaecology', 'Obstetrics & gynaecology'], 'surgery', 'orthopaedics', 'ophthalmology', ['ent', 'ENT'], 'dental', 'dermatology', 'cardiology', 'psychiatry', 'physiotherapy', 'nutrition', 'other']);
export const ENCOUNTER_PRIORITIES = list(['routine', 'normal', 'urgent', 'emergency']);
export const ORDER_PRIORITIES = list(['routine', 'urgent', ['stat', 'STAT (immediately)']]);
export const DISCHARGE_DISPOSITIONS_SHORT = list([['home', 'Home'], 'referred', 'transferred', 'admitted', ['against_medical_advice', 'Left against medical advice'], 'absconded', 'died']);
export const NOTE_TYPES = list(['progress', 'history_and_physical', 'consultation', 'procedure', 'discharge_summary', 'nursing', 'other']);
export const ALLERGY_TYPES = list(['medication', 'food', 'environmental', 'latex', 'other']);
export const ALLERGY_CLINICAL_STATUSES = list(['active', 'inactive', 'resolved']);
export const VERIFICATION_STATUSES = list(['unconfirmed', 'provisional', 'confirmed', 'refuted', ['entered_in_error', 'Entered in error']]);
export const CONDITION_CATEGORIES = list([['problem_list_item', 'Problem list'], ['encounter_diagnosis', 'Diagnosis for this visit'], 'chronic', 'other']);
export const CONDITION_CLINICAL_STATUSES = list(['active', 'recurrence', 'relapse', 'inactive', 'remission', 'resolved']);
export const SEVERITIES = list(['mild', 'moderate', 'severe']);
export const DOSE_UNITS = list(['tablet', 'capsule', ['mg', 'mg'], ['g', 'g'], ['mcg', 'mcg'], ['ml', 'mL'], ['l', 'L'], ['iu', 'IU (units)'], 'drop', 'puff', 'sachet', 'suppository', 'patch', 'vial', 'ampoule', 'application']);
export const ROUTES = list(['oral', ['iv', 'IV (intravenous)'], ['im', 'IM (intramuscular)'], ['sc', 'SC (subcutaneous)'], 'sublingual', 'topical', 'inhalation', 'nasal', 'rectal', 'vaginal', 'ophthalmic', 'otic', ['ng_tube', 'NG tube']]);
export const FREQUENCIES = list([['once_daily', 'Once daily'], ['twice_daily', 'Twice daily (BD)'], ['three_times_daily', 'Three times daily (TDS)'], ['four_times_daily', 'Four times daily (QDS)'], ['every_4_hours', 'Every 4 hours'], ['every_6_hours', 'Every 6 hours'], ['every_8_hours', 'Every 8 hours'], ['every_12_hours', 'Every 12 hours'], ['at_night', 'At night'], ['once', 'Once only'], ['as_needed', 'As needed (PRN)'], 'weekly']);
/** Doses per day implied by a frequency (used to prefill "Doses per day"). */
export const FREQUENCY_PER_DAY: Record<string, number> = { once_daily: 1, twice_daily: 2, three_times_daily: 3, four_times_daily: 4, every_4_hours: 6, every_6_hours: 4, every_8_hours: 3, every_12_hours: 2, at_night: 1, once: 1 };
export const ADMISSION_TYPES = list(['emergency', 'elective', ['maternity', 'Maternity / labour'], ['transfer_in', 'Transfer from another hospital'], 'day_case', 'observation']);
export const ADMISSION_SOURCES = list([['outpatient', 'Outpatient clinic'], ['emergency', 'Emergency department'], ['home', 'Came from home'], ['referral', 'Referred by another clinic'], ['transfer_in', 'Transfer from another hospital'], ['delivery', 'Born here / delivery']]);
export const TRANSFER_TYPES = list([['internal', 'Within this hospital'], ['external', 'To another hospital'], ['ward_to_icu', 'Ward to ICU'], ['icu_to_ward', 'ICU to ward']]);
export const REFERRAL_TYPES = list([['internal', 'Internal (another department)'], ['external', 'External (another hospital)'], 'specialist', 'diagnostic', 'emergency']);
export const HANDOVER_TYPES = list(['shift', 'transfer', 'escalation', 'discharge', 'procedure']);
export const PARTICIPANT_ROLES = list(['attending', 'consultant', 'resident', 'nurse', 'midwife', 'anaesthetist', 'other']);
export const LAB_UNITS = list([['g/dL', 'g/dL'], ['mg/dL', 'mg/dL'], ['mmol/L', 'mmol/L'], ['µmol/L', 'µmol/L'], ['U/L', 'U/L'], ['IU/L', 'IU/L'], ['×10^9/L', '×10⁹/L'], ['×10^12/L', '×10¹²/L'], ['%', '%'], ['fL', 'fL'], ['pg', 'pg'], ['mEq/L', 'mEq/L'], ['ng/mL', 'ng/mL'], ['mIU/L', 'mIU/L'], ['sec', 'seconds'], ['ratio', 'ratio'], ['mm/hr', 'mm/hr'], ['cells/µL', 'cells/µL']]);
export const UNITS_OF_MEASURE = list(['tablet', 'capsule', 'bottle', 'vial', 'ampoule', 'sachet', 'tube', 'box', 'pack', 'piece', 'pair', 'roll', ['ml', 'mL'], ['l', 'L'], ['g', 'g'], ['kg', 'kg']]);
export const CURRENCIES = list([['SLS', 'SLS – Somaliland shilling'], ['USD', 'USD – US dollar'], ['ETB', 'ETB – Ethiopian birr'], ['KES', 'KES – Kenyan shilling'], ['EUR', 'EUR – Euro']]);
export const SEX_AT_BIRTH = list(['male', 'female']);
export const SEX_AT_BIRTH_EMERGENCY = list(['male', 'female', ['unknown', 'Unknown (unidentified patient)']]);
export const MARITAL_STATUSES = list(['single', 'married', 'divorced', 'widowed']);
export const BLOOD_GROUPS = list([['A+', 'A+'], ['A-', 'A−'], ['B+', 'B+'], ['B-', 'B−'], ['AB+', 'AB+'], ['AB-', 'AB−'], ['O+', 'O+'], ['O-', 'O−']]);
export const LANGUAGES = list([['so', 'Somali'], ['en', 'English'], ['ar', 'Arabic'], ['am', 'Amharic'], ['other', 'Other']]);
export const NATIONALITIES = list([['Somaliland', 'Somaliland'], ['Somalia', 'Somalia'], ['Ethiopia', 'Ethiopia'], ['Djibouti', 'Djibouti'], ['Kenya', 'Kenya'], ['Yemen', 'Yemen'], ['Other', 'Other']]);
export const DONOR_TYPES = list(['voluntary', 'family_replacement', 'autologous', 'directed']);
export const DONATION_TYPES = list([['whole_blood', 'Whole blood'], 'platelets', 'plasma', 'apheresis']);
export const UNIT_CONDITIONS = list(['intact', 'damaged', 'leaking', 'haemolysed', 'clotted', 'expired']);
export const OXYGEN_UNITS = list([['L/min', 'L/min'], ['%', '% FiO₂']]);

/** Options for a select: the presets, plus the record's current value if it is not one of them. */
export function choices(options: Choice[], current?: unknown): Choice[] {
  const value = typeof current === 'string' ? current.trim() : '';
  if (!value || options.some((o) => o.value === value)) return options;
  return [...options, { value, label: `${value} (old value)` }];
}

/** ClinicalField-style option function: presets plus the field's current value. */
export const optionsFor = (options: Choice[], field: string) => (values: Record<string, unknown>) => choices(options, values[field]);
export const DISPENSE_STATUSES = list(['completed', 'in_progress', 'on_hold', 'cancelled']);
export const LOCATION_STATUSES = list(['planned', 'active', 'completed']);
export const INVENTORY_CATEGORIES = list(['analgesics', 'antibiotics', 'antimalarials', 'cardiovascular', 'diabetes', 'iv_fluids', 'vaccines', 'dressings', 'syringes_and_needles', 'gloves_and_ppe', 'laboratory_reagents', 'surgical_supplies', 'cleaning', 'other']);
/** Dispensing units must match the inventory item's unit, so offer both lists. */
export const DISPENSE_UNITS: Choice[] = [...DOSE_UNITS, ...UNITS_OF_MEASURE.filter((u) => !DOSE_UNITS.some((d) => d.value === u.value))];
