import { PatientTransfersWorkspace } from '@/components/modules/patient-transfers-workspace';

export const metadata = {
  title: 'Patient Transfers | Hospital Management',
  description: 'Hospital-wide patient transfer queue: accept, depart, arrive and complete transfers.',
};

export default function PatientTransfersPage() {
  return <PatientTransfersWorkspace />;
}
