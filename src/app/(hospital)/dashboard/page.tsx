import { ManagementDashboard } from '@/components/dashboard/management-dashboard';

export const metadata = {
  title: 'Dashboard | Hospital Management',
  description: 'Live, organization-scoped hospital operations overview.',
};

export default function DashboardPage() {
  return <ManagementDashboard/>;
}
