import { ClinicalPatientSearch } from '@/components/modules/clinical-patient-search';

export const metadata = {
  title: 'Medical Records | Hospital Management',
  description: 'Search patient clinical records.',
};

export default function ClinicalPage() {
  return <ClinicalPatientSearch />;
}
