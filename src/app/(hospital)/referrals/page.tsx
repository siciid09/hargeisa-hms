import { ReferralsWorkspace } from '@/components/modules/referrals-workspace';

export const metadata = {
  title: 'Referrals | Hospital Management',
  description: 'Referral work queue: request, accept or decline, and complete patient referrals.',
};

export default function ReferralsPage() {
  return <ReferralsWorkspace />;
}
