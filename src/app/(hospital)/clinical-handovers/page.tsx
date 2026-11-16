import { ClinicalModuleLanding } from '@/components/modules/clinical-module-landing';

export default function ClinicalHandoversPage() {
  return <ClinicalModuleLanding
    title="Clinical Handovers"
    description="Clinical handover records are managed from a patient’s clinical record."
    requiredAnyPermissions={['clinical_handovers.read', 'clinical_handovers.create']}
    status="The patient clinical-record workspace supports handover review, creation, and updates. A standalone organization-wide handover queue is not implemented."
    workflows={[{ label: 'Patient clinical records', href: '/clinical', requiredPermissions: ['patients.read'] }]}
  />;
}
