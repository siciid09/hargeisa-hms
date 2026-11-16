import { BillingWorkspace } from '@/components/modules/billing/billing-workspace';

export default function PaymentsPage() {
  return <BillingWorkspace initialTab="Payments" paymentsOnly />;
}
