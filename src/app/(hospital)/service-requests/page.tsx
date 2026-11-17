import { ServiceRequestsOverview } from '@/components/modules/service-requests-overview';

export const metadata = {
  title: 'Service Requests | Hospital Management',
  description: 'Read-only overview of every service request across departments.',
};

export default function ServiceRequestsPage() {
  return <ServiceRequestsOverview />;
}
