import { ClinicalModuleLanding } from '@/components/modules/clinical-module-landing';

export default function CarePlansPage() {
  return <ClinicalModuleLanding
    title="Care Plans"
    description="Care plan work is available in the Nursing patient workspace."
    requiredAnyPermissions={['care_plans.read', 'care_plans.create']}
    status="The Nursing workspace supports care plan review, creation, goals, and activation for a selected patient. A standalone organization-wide care plan list is not implemented."
    workflows={[{ label: 'Nursing patient workspace', href: '/nursing', requiredPermissions: ['nursing_workspace.read'] }]}
  />;
}
