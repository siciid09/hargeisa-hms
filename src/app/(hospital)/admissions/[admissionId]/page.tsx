import { AdmissionDetail } from '@/components/modules/admission-detail';

export default async function AdmissionDetailPage({ params }: { params: Promise<{ admissionId: string }> }) {
  const { admissionId } = await params;
  return <AdmissionDetail admissionId={admissionId} />;
}
