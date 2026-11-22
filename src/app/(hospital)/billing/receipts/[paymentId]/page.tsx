import { PaymentReceipt } from '@/components/modules/billing/payment-receipt';

export const metadata = { title: 'Receipt | Hospital Management' };

export default async function ReceiptPage({ params }: { params: Promise<{ paymentId: string }> }) {
  const { paymentId } = await params;
  return <PaymentReceipt paymentId={paymentId} />;
}
