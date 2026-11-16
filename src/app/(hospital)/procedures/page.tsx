import { ClinicalModuleLanding } from '@/components/modules/clinical-module-landing';

export default function ProceduresPage() {
  return <ClinicalModuleLanding
    title="Procedures"
    description="Procedure records are managed from a patient’s clinical record."
    requiredAnyPermissions={['procedures.read', 'procedures.create']}
    status="The patient clinical-record workspace supports procedure review, recording, editing, and deletion subject to API permissions. A standalone organization-wide procedure list is not implemented."
    workflows={[{ label: 'Patient clinical records', href: '/clinical', requiredPermissions: ['patients.read'] }]}
  />;
}
