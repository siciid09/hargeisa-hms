// Radiology picklists (fix notes 2026-11-24 C7): staff pick the study, modality and body site from
// lists instead of typing them, so orders read "X-ray · Chest", never "m,k" or "g · head".
export const IMAGING_MODALITIES = [
  { code: 'XR', label: 'X-ray' },
  { code: 'CT', label: 'CT scan' },
  { code: 'US', label: 'Ultrasound' },
  { code: 'MRI', label: 'MRI' },
  { code: 'MG', label: 'Mammogram' },
  { code: 'FL', label: 'Fluoroscopy' },
] as const;
export type ImagingModality = (typeof IMAGING_MODALITIES)[number]['code'];

export const IMAGING_BODY_SITES = [
  'Head', 'Face / sinuses', 'Neck', 'Chest', 'Abdomen', 'Pelvis', 'Abdomen and pelvis',
  'Cervical spine', 'Thoracic spine', 'Lumbar spine', 'Shoulder', 'Upper arm', 'Elbow', 'Forearm', 'Wrist', 'Hand',
  'Hip', 'Thigh', 'Knee', 'Lower leg', 'Ankle', 'Foot', 'Breast', 'Pregnancy (obstetric)', 'Thyroid', 'Whole body',
] as const;

/** Common studies: picking one fills in the modality and body site. */
export const COMMON_IMAGING_STUDIES: ReadonlyArray<{ name: string; modality: ImagingModality; bodySite: (typeof IMAGING_BODY_SITES)[number] }> = [
  { name: 'Chest X-ray', modality: 'XR', bodySite: 'Chest' },
  { name: 'Abdominal X-ray', modality: 'XR', bodySite: 'Abdomen' },
  { name: 'Pelvis X-ray', modality: 'XR', bodySite: 'Pelvis' },
  { name: 'Skull X-ray', modality: 'XR', bodySite: 'Head' },
  { name: 'Cervical spine X-ray', modality: 'XR', bodySite: 'Cervical spine' },
  { name: 'Lumbar spine X-ray', modality: 'XR', bodySite: 'Lumbar spine' },
  { name: 'Shoulder X-ray', modality: 'XR', bodySite: 'Shoulder' },
  { name: 'Wrist X-ray', modality: 'XR', bodySite: 'Wrist' },
  { name: 'Hand X-ray', modality: 'XR', bodySite: 'Hand' },
  { name: 'Hip X-ray', modality: 'XR', bodySite: 'Hip' },
  { name: 'Knee X-ray', modality: 'XR', bodySite: 'Knee' },
  { name: 'Ankle X-ray', modality: 'XR', bodySite: 'Ankle' },
  { name: 'Foot X-ray', modality: 'XR', bodySite: 'Foot' },
  { name: 'CT head', modality: 'CT', bodySite: 'Head' },
  { name: 'CT chest', modality: 'CT', bodySite: 'Chest' },
  { name: 'CT abdomen and pelvis', modality: 'CT', bodySite: 'Abdomen and pelvis' },
  { name: 'Abdominal ultrasound', modality: 'US', bodySite: 'Abdomen' },
  { name: 'Pelvic ultrasound', modality: 'US', bodySite: 'Pelvis' },
  { name: 'Obstetric ultrasound', modality: 'US', bodySite: 'Pregnancy (obstetric)' },
  { name: 'Breast ultrasound', modality: 'US', bodySite: 'Breast' },
  { name: 'Thyroid ultrasound', modality: 'US', bodySite: 'Thyroid' },
  { name: 'MRI brain', modality: 'MRI', bodySite: 'Head' },
  { name: 'MRI lumbar spine', modality: 'MRI', bodySite: 'Lumbar spine' },
  { name: 'MRI knee', modality: 'MRI', bodySite: 'Knee' },
  { name: 'Mammogram', modality: 'MG', bodySite: 'Breast' },
];

export const modalityLabel = (code: string | null | undefined) =>
  IMAGING_MODALITIES.find((m) => m.code === (code ?? '').toUpperCase())?.label ?? (code || '');
