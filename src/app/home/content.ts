// Everything the /home page says lives here, so it can be updated without touching the layout.
// Items marked CONFIRM are sensible defaults that the hospital must check before going live.

export const CONTACT = {
  phone: '+252 63 000 0000', // CONFIRM: main switchboard / emergency line
  phoneHref: 'tel:+252630000000',
  bookingSms: '+252630000000', // CONFIRM: number that receives booking texts
  email: 'info@hgh.example', // CONFIRM
  address: 'Hargeisa, Somaliland',
};

// Hargeisa runs on East Africa Time (UTC+3). Days: 0 = Sunday … 6 = Saturday.
export const HOURS = {
  outpatient: { days: [6, 0, 1, 2, 3, 4], open: '07:30', close: '14:00', label: 'Saturday to Thursday, 07:30–14:00' }, // CONFIRM
  visiting: [
    { open: '12:00', close: '14:00' },
    { open: '17:00', close: '19:00' },
  ], // CONFIRM
  visitingLabel: 'Daily, 12:00–14:00 and 17:00–19:00',
};

export const FACTS = [
  { value: '1953', label: 'Year the hospital opened its doors' },
  { value: '400', label: 'Inpatient beds across the wards' },
  { value: '~700', label: 'Doctors, nurses and support staff' },
  { value: '30', label: 'Service sections and units' },
  { value: '24/7', label: 'Emergency department, every day' },
];

export type ServiceGroup = 'urgent' | 'women-children' | 'surgery' | 'specialist' | 'tests';

export const SERVICE_GROUPS: { id: ServiceGroup | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'urgent', label: 'Urgent care' },
  { id: 'women-children', label: 'Women & children' },
  { id: 'surgery', label: 'Surgery' },
  { id: 'specialist', label: 'Specialist clinics' },
  { id: 'tests', label: 'Tests & support' },
];

export type Service = {
  name: string;
  note: string;
  group: ServiceGroup;
  when: string;
  bookable: boolean;
};

export const SERVICES: Service[] = [
  { name: 'Emergency & trauma', note: 'Walk-in and ambulance arrivals, assessed on arrival and treated by severity.', group: 'urgent', when: '24 h', bookable: false },
  { name: 'Intensive care', note: 'Close monitoring and breathing support for critically ill patients.', group: 'urgent', when: '24 h', bookable: false },
  { name: 'Maternity & labour', note: 'Antenatal checks, safe delivery, and care for mother and baby afterwards.', group: 'women-children', when: '24 h', bookable: true },
  { name: 'Paediatrics', note: 'Newborns, infants and children, from clinic visits to ward care.', group: 'women-children', when: 'Clinic + wards', bookable: true },
  { name: 'General surgery', note: 'Planned and emergency operations, with assessment before and recovery after.', group: 'surgery', when: 'Theatre daily', bookable: true },
  { name: 'Orthopaedics', note: 'Fractures, joint injuries and bone conditions, from casting to surgery.', group: 'surgery', when: 'Clinic days', bookable: true },
  { name: 'Internal medicine', note: 'Adult conditions such as diabetes, high blood pressure and infections.', group: 'specialist', when: 'Clinic days', bookable: true },
  { name: 'Nephrology & dialysis', note: 'Kidney care, and haemodialysis sessions for kidney failure.', group: 'specialist', when: 'By schedule', bookable: true },
  { name: 'Ophthalmology', note: 'Eye examinations, treatment of eye disease, and cataract care.', group: 'specialist', when: 'Clinic days', bookable: true },
  { name: 'Dental', note: 'Check-ups, fillings, extractions and treatment of mouth infections.', group: 'specialist', when: 'Clinic days', bookable: true },
  { name: 'Laboratory & pathology', note: 'Blood, urine and tissue tests, with results sent straight to your doctor.', group: 'tests', when: 'Daily', bookable: false },
  { name: 'Radiology & imaging', note: 'X-ray and ultrasound, read and reported by the imaging team.', group: 'tests', when: 'Daily', bookable: false },
  { name: 'Pharmacy', note: 'Prescriptions dispensed on site and checked against your record.', group: 'tests', when: 'Daily', bookable: false },
  { name: 'Blood bank', note: 'Screened blood for surgery, births and emergencies. Donors are always welcome.', group: 'tests', when: 'Daily', bookable: false },
];

export const VISIT_STEPS = [
  { title: 'Register at reception', body: 'Bring an ID and any earlier papers. You get a patient number that is used on every visit after this one.' },
  { title: 'Wait to be called', body: 'A nurse checks you first. The most urgent patients are seen first, then everyone in turn by number.' },
  { title: 'See your clinician', body: 'Your doctor sees your history on screen, examines you, and orders any tests from the same record.' },
  { title: 'Tests, medicine, follow-up', body: 'Results go to your doctor, medicine is ready at the pharmacy, and a follow-up is booked before you leave.' },
];

export const SYSTEM_TOOLS = [
  { title: 'Electronic patient record', body: 'History, allergies and past visits in one file, open to the team treating you.' },
  { title: 'Lab results to the doctor', body: 'Results are added to your file as soon as the laboratory has checked them.' },
  { title: 'Pharmacy checks', body: 'Each medicine is checked against the prescription and your allergies before it is handed over.' },
  { title: 'Queues & appointments', body: 'Clinics call patients in order; urgent cases are flagged at the first check.' },
  { title: 'Blood bank tracking', body: 'Every unit is followed from donation, through screening, to the patient.' },
  { title: 'Beds & admissions', body: 'Ward staff see which beds are free, so admissions and transfers move faster.' },
  { title: 'Oxygen & medical gas', body: 'Supply to the wards is logged and watched, so it does not run short.' },
  { title: 'Equipment servicing', body: 'Machines are serviced on a schedule, so they work when they are needed.' },
];

export const ON_SITE = ['X-ray', 'Ultrasound', 'Laboratory analysers', 'Haemodialysis', 'Piped oxygen', 'Operating theatres'];

export const FAQS = [
  { q: 'Do I need to book for the emergency department?', a: 'No. Come straight in, day or night. Patients are seen in order of how serious their condition is, not the time they arrived.' },
  { q: 'What should I bring to my first visit?', a: 'An ID, any earlier prescriptions or test results, the medicines you take now (or a list of them), and a phone number we can reach you on.' },
  { q: 'How do I give blood?', a: 'Come to the blood bank during clinic hours. A short health check comes first; the donation itself takes about ten minutes.' },
  { q: 'Can I get a copy of my records?', a: 'Yes. Ask at reception with your ID and patient number, and we will print a summary of your visit.' },
];
