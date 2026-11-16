import { ClinicalModuleLanding } from '@/components/modules/clinical-module-landing';

export default function PatientTransfersPage() {
  return <ClinicalModuleLanding
    title="Patient Transfers"
    description="Review patient transfer workflows in their admission context."
    requiredAnyPermissions={['patient_transfers.read', 'admissions.read']}
    status="Transfer requests and status actions currently appear in an admission’s detail page. A standalone transfer list is not implemented."
    workflows={[{ label: 'Admissions and embedded transfer details', href: '/admissions', requiredPermissions: ['admissions.read'] }]}
  />;
}
