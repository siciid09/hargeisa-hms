import { PatientBill } from '@/components/modules/billing/patient-bill';

export const metadata = { title: 'Patient bill | Hospital Management' };

export default async function PatientBillPage({ params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  return <PatientBill patientId={patientId} />;
}
