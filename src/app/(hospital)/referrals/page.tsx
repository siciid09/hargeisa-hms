import { ClinicalModuleLanding } from '@/components/modules/clinical-module-landing';

export default function ReferralsPage() {
  return <ClinicalModuleLanding
    title="Referrals"
    description="Referral records are currently shown in the related patient profile."
    requiredAnyPermissions={['referrals.read']}
    status="The patient referral API and profile history view exist. A standalone referral list and referral entry form are not implemented."
    workflows={[{ label: 'Patient profiles and referral history', href: '/patients', requiredPermissions: ['patients.read'] }]}
  />;
}
