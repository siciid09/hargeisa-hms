import { ClinicalPatientSearch } from '@/components/modules/clinical-patient-search';

export const metadata = {
  title: 'Medical Records | Hospital Management',
  description: 'Search organization-scoped patient clinical records.',
};

export default function ClinicalPage() {
  return <ClinicalPatientSearch />;
}
