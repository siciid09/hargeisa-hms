// The Excel template for data import (2026-11-24). Built by the app (Settings > Import data >
// Download template) and by scripts/make-import-template.mjs into "Claude outputs".
import { DEPARTMENT_TYPES } from '@/lib/department-types';
import { INVENTORY_CATEGORIES, UNITS_OF_MEASURE } from '@/lib/form-options';
import { SPECIMEN_TYPES } from '@/lib/specimen-types';
import { STYLE, writeXlsx, type Cell, type SheetSpec } from '@/lib/xlsx-writer';
import { TEMPLATE } from './data-import';

const ROWS = 1000; // drop-downs cover rows 3..1000
const WARD_TYPES = ['general', 'medical', 'surgical', 'maternity', 'paediatric', 'icu', 'nicu', 'private', 'isolation'];
const BED_TYPES = ['standard', 'icu', 'cot', 'incubator', 'maternity', 'private'];
const PRICE_CATEGORIES = ['consultation', 'laboratory', 'imaging', 'procedure', 'surgery', 'pharmacy', 'bed_day', 'nursing', 'other'];

/** Hint under each header: what to type. */
const HINTS: Record<string, string> = {
  'Facility code': 'Facility code as in Facilities (e.g. HGH-MAIN)', 'Department code': 'Short code, e.g. PAED', 'Department name': 'Full name',
  'Department type': 'Pick from the list', 'Parent department code': 'Optional: code of the parent department', Description: 'Optional',
  'Ward code': 'Short code, e.g. W-MAT', 'Ward name': 'Full name', 'Ward type': 'Pick: decides the bed-day price (BED-<TYPE>)', 'Room number': 'e.g. 101',
  'Room type': 'Optional, e.g. general', 'Bed number': 'e.g. 101-A (one row per bed)', 'Bed type': 'Pick from the list',
  'Employee number': 'Unique staff number', 'First name': 'Given name', "Father's name": 'Optional', "Grandfather's name": 'Optional', Sex: 'Male or Female',
  'Date of birth': 'dd/mm/yyyy', Phone: '+252 63 …', Email: 'Optional', 'Professional title': 'e.g. Registered Nurse', 'Job title': 'Optional',
  'Hire date': 'dd/mm/yyyy', 'Licence number': 'Optional', 'Licence expiry': 'dd/mm/yyyy', 'Role code': 'Pick the role for the login',
  'Create login (yes/no)': 'yes = create a login (temporary password shown once)', 'Login email': 'Email to sign in with (default: Email)',
  'Service code': 'e.g. CONS-OPD, LAB-CBC, BED-GENERAL, MED-AMOX500', 'Service name': 'Shown on the bill', Category: 'Pick from the list',
  'Price (USD)': 'Number, e.g. 5.00', 'Effective from': 'dd/mm/yyyy (default: today)',
  'Medicine code': 'Unique, e.g. AMOX500', 'Generic name': 'e.g. Amoxicillin', 'Brand name': 'Optional', Strength: 'e.g. 500 mg', 'Dosage form': 'e.g. capsule',
  Route: 'e.g. oral', 'Stock unit': 'Unit you count stock in', 'Stock category': 'Pick from the list', 'Pharmacy location code': 'e.g. PH-MAIN (created if new)',
  'Pharmacy location name': 'e.g. Main Pharmacy', 'Batch number': 'Required with stock', 'Expiry date': 'dd/mm/yyyy, required with stock', Quantity: 'Opening stock count',
  'Unit cost (USD)': 'Optional purchase cost per unit',
  'Test code': 'Unique, e.g. CBC', 'Test name': 'e.g. Full blood count', 'Specimen type': 'Pick from the list', Unit: 'e.g. g/dL', 'Reference range': 'e.g. 12-16',
  'Turnaround (minutes)': 'e.g. 60',
};

/** Which drop-down list (column on the hidden Lists sheet) each header uses. */
const LIST_OF: Record<string, string> = {
  'Department type': 'A', Sex: 'B', 'Ward type': 'C', 'Bed type': 'D', 'Create login (yes/no)': 'E', 'Role code': 'F', 'Stock unit': 'G', 'Stock category': 'H', Category: 'I', 'Specimen type': 'J',
};

const EXAMPLES: Record<string, string[]> = {
  Departments: ['HGH-MAIN', 'PAED', 'Paediatrics', 'Paediatrics', '', 'Children\'s ward and clinic'],
  'Wards and beds': ['HGH-MAIN', 'PAED', 'W-PAED', 'Paediatric Ward', 'paediatric', '101', 'general', '101-A', 'standard'],
  Staff: ['EMP-0042', 'Amina', 'Ahmed', 'Hassan', 'Female', '14/03/1990', '+252 63 412 3456', 'amina@hospital.so', 'Registered Nurse', 'PAED', 'Ward nurse', '01/01/2024', 'RN-1234', '31/12/2027', 'nurse', 'yes', 'amina@hospital.so'],
  Prices: ['CONS-OPD', 'OPD consultation', 'consultation', '5.00', '01/12/2026'],
  'Medicines and stock': ['AMOX500', 'Amoxicillin', 'Amoxil', '500 mg', 'capsule', 'oral', 'capsule', 'antibiotics', 'HGH-MAIN', 'PH-MAIN', 'Main Pharmacy', 'B2026-11', '30/06/2028', '500', '0.05'],
  'Lab tests': ['CBC', 'Full blood count', 'Haematology', 'Blood', '', 'See report', '60', '4.00'],
};

export function buildImportTemplate(roleCodes: string[]): Buffer {
  const lists: string[][] = [DEPARTMENT_TYPES.map((d) => d.name), ['Male', 'Female'], WARD_TYPES, BED_TYPES, ['yes', 'no'], roleCodes,
    UNITS_OF_MEASURE.map((u) => u.value), INVENTORY_CATEGORIES.map((c) => c.value), PRICE_CATEGORIES, [...SPECIMEN_TYPES]];
  const listRows: Cell[][] = [['Department type', 'Sex', 'Ward type', 'Bed type', 'Yes/No', 'Role code', 'Stock unit', 'Stock category', 'Price category', 'Specimen type'].map((v) => ({ v, s: STYLE.bold }))];
  for (let i = 0; i < Math.max(...lists.map((l) => l.length)); i++) listRows.push(lists.map((l) => l[i] ?? null));

  const readme: Cell[][] = [
    [{ v: 'Hargeisa Group Hospital — data import template', s: STYLE.title }],
    [{ v: 'Fill in the coloured sheets, save, then in the app open Settings > Import data, choose this file and click "Check file". Fix any rows it reports, then click "Import".', s: STYLE.wrap }],
    [{ v: 'Row 1 = column names (orange = required, green = optional). Row 2 = what to type (grey). Type your data from row 3. Do not rename sheets or columns; leave sheets you do not need empty.', s: STYLE.wrap }],
    [{ v: 'Codes that already exist are skipped, so importing the same file twice is safe. Sheets are imported in this order: Departments, Wards and beds, Staff, Prices, Medicines and stock, Lab tests.', s: STYLE.wrap }],
    [{ v: 'Billing codes: consultation CONS-<department code>, lab LAB-<test code>, imaging IMG-<modality>, medicine MED-<medicine code>, bed day BED-<WARD TYPE>. Prices are in US dollars.', s: STYLE.wrap }],
    [{ v: 'Logins: a Staff row with "Create login" = yes gets a login with the chosen role; the temporary password is shown once on the import result — give it to the person; they must change it at first sign-in.', s: STYLE.wrap }],
    [],
    [{ v: 'One example row per sheet (do not copy it unless it is real):', s: STYLE.bold }],
  ];
  for (const [sheet, def] of Object.entries(TEMPLATE)) {
    readme.push([], [{ v: sheet, s: STYLE.bold }], def.headers.map((h) => ({ v: h, s: h.endsWith('*') ? STYLE.requiredHeader : STYLE.header })), EXAMPLES[sheet]);
  }

  const data: SheetSpec[] = Object.entries(TEMPLATE).map(([name, def]) => ({
    name, freezeRows: 2,
    widths: def.headers.map((h) => Math.min(34, Math.max(14, h.length + 4))),
    rows: [def.headers.map((h) => ({ v: h, s: h.endsWith('*') ? STYLE.requiredHeader : STYLE.header })),
      def.headers.map((h) => ({ v: name === 'Lab tests' && h === 'Category' ? 'e.g. Haematology' : name === 'Lab tests' && h === 'Price (USD)' ? 'Optional: also sets LAB-<code> in Billing' : HINTS[h.replace(/\*$/, '')] ?? '', s: STYLE.hint }))],
    lists: def.headers.map((h, i) => ({ h: h.replace(/\*$/, ''), i })).filter(({ h }) => LIST_OF[h] && !(name === 'Lab tests' && h === 'Category'))
      .map(({ h, i }) => ({ column: i, fromRow: 3, toRow: ROWS, source: `Lists!$${LIST_OF[h]}$2:$${LIST_OF[h]}$${1 + lists['ABCDEFGHIJ'.indexOf(LIST_OF[h])].length}` })),
  }));
  return writeXlsx([
    { name: 'Read me', rows: readme, widths: [26, 22, 22, 22, 18, 18, 18, 18, 22, 22, 18, 18, 18, 18, 18, 22, 22] },
    ...data,
    { name: 'Lists', rows: listRows, hidden: true, widths: Array(10).fill(22) },
  ]);
}
