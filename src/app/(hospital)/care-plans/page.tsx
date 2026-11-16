import { CarePlansWorkspace } from '@/components/modules/care-plans-workspace';

export const metadata = {
  title: 'Care Plans | Hospital Management',
  description: 'Organization-wide care plan list with review tracking, goals and lifecycle actions.',
};

export default function CarePlansPage() {
  return <CarePlansWorkspace />;
}
