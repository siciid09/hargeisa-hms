'use client';
import { hospitalToday } from '@/lib/dates';
import { DateField } from '@/components/ui/date-field';

// Patient registration / edit form (B7, owner decisions 2026-11-18):
// - names: First / Father / Grandfather (stored in first/middle/last name) + optional clan;
// - sex: Male / Female (Unknown is only for unidentified emergency patients, registered in ER);
// - gender identity is no longer asked (existing data is kept);
// - Somaliland region -> district, +252 phone, dropdowns instead of free typing.
// Backlog 2026-11-21 item 6: regions/districts come from the admin-editable list (falls back to
// the built-in list), descriptive dropdowns have "Other…", and a second emergency contact.
import { useState } from 'react';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { LANGUAGES, MARITAL_STATUSES, NATIONALITIES, SEX_AT_BIRTH, SEX_AT_BIRTH_EMERGENCY, type Choice } from '@/lib/form-options';
import { PHONE_PREFIX, RELATIONSHIPS, SOMALILAND_REGIONS, dateOfBirthFromAge, localPhoneDigits } from '@/lib/somaliland';

export type AddressRegion = { name: string; districts: { name: string }[] };
const BUILT_IN_REGIONS: AddressRegion[] = Object.entries(SOMALILAND_REGIONS).map(([name, districts]) => ({ name, districts: districts.map((d) => ({ name: d })) }));

export type PatientFormValues = {
  first_name: string; middle_name: string; last_name: string; preferred_name: string; clan: string;
  sex_at_birth: string; date_of_birth: string; date_of_birth_estimated: boolean;
  marital_status: string; nationality: string; occupation: string; preferred_language: string; blood_group: string; rhesus_factor: string;
};
export type RegistrationExtrasValues = {
  phone: string; noPhone: boolean; noPhoneReason: string; email: string; region: string; district: string; city: string; addressLine1: string;
  emergencyName: string; emergencyRelationship: string; emergencyPhone: string;
  emergency2Name: string; emergency2Relationship: string; emergency2Phone: string;
};

const asChoices = (values: string[]): Choice[] => values.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ') }));
const ABO: Choice[] = ['A', 'B', 'AB', 'O'].map((value) => ({ value, label: value }));
const RHESUS: Choice[] = [{ value: 'positive', label: 'Positive (+)' }, { value: 'negative', label: 'Negative (−)' }];

function Field({ label, required, error, hint, children, wide }: { label: string; required?: boolean; error?: string; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`patient-form-field${wide ? ' patient-form-wide' : ''}`}>
    <span>{label}{required && <i>Required</i>}</span>
    {children}
    {hint && !error && <small className="patient-field-hint">{hint}</small>}
    {error && <small className="patient-field-error" role="alert">{error}</small>}
  </label>;
}

export function PhoneInput({ value, onChange, id, invalid }: { value: string; onChange: (digits: string) => void; id?: string; invalid?: boolean }) {
  return <span className="patient-phone">
    <span aria-hidden="true">{PHONE_PREFIX}</span>
    <input id={id} type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="63 412 3456" aria-label={`Phone number after ${PHONE_PREFIX}`} aria-invalid={invalid}
      value={value} onChange={(event) => onChange(localPhoneDigits(event.target.value))} />
  </span>;
}

export function PatientRegistrationFields({ mode, form, setField, extras, setExtras, errors, regions }: {
  mode: 'create' | 'edit'; regions?: AddressRegion[] | null;
  form: PatientFormValues; setField: <K extends keyof PatientFormValues>(key: K, value: PatientFormValues[K]) => void;
  extras: RegistrationExtrasValues; setExtras: (update: (current: RegistrationExtrasValues) => RegistrationExtrasValues) => void;
  errors: Record<string, string>;
}) {
  const [age, setAge] = useState('');
  const setExtra = <K extends keyof RegistrationExtrasValues>(key: K, value: string) => setExtras((current) => ({ ...current, [key]: value }));
  const text = (key: keyof PatientFormValues, max = 160) => ({ value: String(form[key] ?? ''), maxLength: max, 'aria-invalid': Boolean(errors[key]), onChange: (event: React.ChangeEvent<HTMLInputElement>) => setField(key, event.target.value as never) });
  const regionList = regions?.length ? regions : BUILT_IN_REGIONS;
  const districts = regionList.find((region) => region.name === extras.region)?.districts.map((d) => d.name) ?? [];

  return <>
    <div className="patient-form-section-title">1 · Name</div>
    <div className="patient-form-grid">
      <Field label="First name" required error={errors.first_name}><input required autoComplete="off" {...text('first_name')} /></Field>
      <Field label="Father's name" error={errors.middle_name}><input autoComplete="off" {...text('middle_name')} /></Field>
      <Field label="Grandfather's name" error={errors.last_name}><input autoComplete="off" {...text('last_name')} /></Field>
      <Field label="Clan" hint="Optional" error={errors.clan}><input autoComplete="off" {...text('clan', 120)} /></Field>
      <Field label="Preferred name" hint="Optional: the name the patient is called by" error={errors.preferred_name}><input autoComplete="off" {...text('preferred_name')} /></Field>
    </div>

    <div className="patient-form-section-title">2 · Personal details</div>
    <div className="patient-form-grid">
      <Field label="Sex" required error={errors.sex_at_birth}>
        <ChoiceSelect required options={form.sex_at_birth === 'unknown' ? SEX_AT_BIRTH_EMERGENCY : SEX_AT_BIRTH} value={form.sex_at_birth} onChange={(value) => setField('sex_at_birth', value)} aria-label="Sex" />
      </Field>
      <Field label="Date of birth" error={errors.date_of_birth} hint={form.date_of_birth_estimated ? 'Estimated' : undefined}>
        <DateField max={hospitalToday()} value={form.date_of_birth} onChange={(nextDate) => { setField('date_of_birth', nextDate); setField('date_of_birth_estimated', false); setAge(''); }} />
      </Field>
      <Field label="…or age in years" hint="If the date is not known">
        <input type="number" inputMode="numeric" min={0} max={120} value={age} onChange={(event) => {
          setAge(event.target.value);
          const years = Number(event.target.value);
          if (event.target.value !== '' && Number.isFinite(years) && years >= 0 && years <= 120) { setField('date_of_birth', dateOfBirthFromAge(years)); setField('date_of_birth_estimated', true); }
        }} />
      </Field>
      <Field label="Marital status"><ChoiceSelect allowOther aria-label="Marital status" options={MARITAL_STATUSES} value={form.marital_status} onChange={(value) => setField('marital_status', value)} /></Field>
      <Field label="Nationality"><ChoiceSelect allowOther aria-label="Nationality" options={NATIONALITIES} value={form.nationality} onChange={(value) => setField('nationality', value)} /></Field>
      <Field label="Preferred language"><ChoiceSelect allowOther aria-label="Preferred language" options={LANGUAGES} value={form.preferred_language} onChange={(value) => setField('preferred_language', value)} /></Field>
      <Field label="Occupation" hint="Optional"><input placeholder="e.g. Teacher" {...text('occupation')} /></Field>
      <Field label="Blood group"><ChoiceSelect options={ABO} value={form.blood_group} onChange={(value) => setField('blood_group', value)} emptyLabel="Not known" /></Field>
      <Field label="Rhesus"><ChoiceSelect options={RHESUS} value={form.rhesus_factor} onChange={(value) => setField('rhesus_factor', value)} emptyLabel="Not known" /></Field>
    </div>

    {(mode === 'create' || mode === 'edit') && <>
      <div className="patient-form-section-title">3 · Contact and address <span>Phone required, address optional</span></div>
      <div className="patient-form-grid">
        {extras.noPhone
          ? <Field label="Why is there no phone?" required error={errors.phone} ><input maxLength={120} placeholder="e.g. elderly, child, no phone" aria-invalid={Boolean(errors.phone)} value={extras.noPhoneReason} onChange={(event) => setExtra('noPhoneReason', event.target.value)} /></Field>
          : <Field label="Phone" required={mode === 'create'} error={errors.phone} hint="Somaliland number, e.g. 63 412 3456"><PhoneInput value={extras.phone} invalid={Boolean(errors.phone)} onChange={(digits) => setExtra('phone', digits)} /></Field>}
        <label className="patient-no-phone"><input type="checkbox" checked={extras.noPhone} onChange={(event) => setExtras((current) => ({ ...current, noPhone: event.target.checked, ...(event.target.checked ? { phone: '' } : { noPhoneReason: '' }) }))} /> Patient has no phone</label>
        {extras.noPhone && <p className="patient-form-wide patient-field-hint" role="note">If possible, add a relative&apos;s phone below as an emergency contact.</p>}
        <Field label="Email" error={errors.email}><input type="email" maxLength={254} value={extras.email} onChange={(event) => setExtra('email', event.target.value)} /></Field>
        <Field label="Region"><ChoiceSelect allowOther aria-label="Region" otherPlaceholder="Region or country" options={regionList.map((region) => ({ value: region.name, label: region.name }))} value={extras.region} onChange={(value) => setExtras((current) => ({ ...current, region: value, district: '' }))} /></Field>
        <Field label="District">{districts.length
          ? <ChoiceSelect allowOther aria-label="District" otherPlaceholder="District or town" options={districts.map((value) => ({ value, label: value }))} value={extras.district} onChange={(value) => setExtra('district', value)} />
          : <input maxLength={120} disabled={!extras.region} placeholder={extras.region ? 'District or town' : 'Choose a region first'} value={extras.district} onChange={(event) => setExtra('district', event.target.value)} />}</Field>
        <Field label="Village / neighbourhood" hint="Optional"><input maxLength={160} placeholder="e.g. Jigjiga Yar" value={extras.city} onChange={(event) => setExtra('city', event.target.value)} /></Field>
        <Field label="Street / landmark" hint="Optional"><input maxLength={254} placeholder="e.g. near the main mosque" value={extras.addressLine1} onChange={(event) => setExtra('addressLine1', event.target.value)} /></Field>
      </div>

      <div className="patient-form-section-title">4 · Emergency contacts <span>Optional, up to two</span></div>
      <div className="patient-form-grid">
        <Field label="Contact 1 — full name" error={errors.emergencyName}><input maxLength={160} placeholder="e.g. Hodan Ali" value={extras.emergencyName} onChange={(event) => setExtra('emergencyName', event.target.value)} /></Field>
        <Field label="Contact 1 — relationship" error={errors.emergencyRelationship}><ChoiceSelect allowOther aria-label="Contact 1 relationship" options={asChoices(RELATIONSHIPS)} value={extras.emergencyRelationship} onChange={(value) => setExtra('emergencyRelationship', value)} /></Field>
        <Field label="Contact 1 — phone" error={errors.emergencyPhone}><PhoneInput value={extras.emergencyPhone} invalid={Boolean(errors.emergencyPhone)} onChange={(digits) => setExtra('emergencyPhone', digits)} /></Field>
      </div>
      <div className="patient-form-grid patient-form-grid-second">
        <Field label="Contact 2 — full name" error={errors.emergency2Name}><input maxLength={160} placeholder="Optional" value={extras.emergency2Name} onChange={(event) => setExtra('emergency2Name', event.target.value)} /></Field>
        <Field label="Contact 2 — relationship" error={errors.emergency2Relationship}><ChoiceSelect allowOther aria-label="Contact 2 relationship" options={asChoices(RELATIONSHIPS)} value={extras.emergency2Relationship} onChange={(value) => setExtra('emergency2Relationship', value)} /></Field>
        <Field label="Contact 2 — phone" error={errors.emergency2Phone}><PhoneInput value={extras.emergency2Phone} invalid={Boolean(errors.emergency2Phone)} onChange={(digits) => setExtra('emergency2Phone', digits)} /></Field>
      </div>
    </>}
  </>;
}
