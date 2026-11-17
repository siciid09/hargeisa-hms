import { InventoryReconciliation } from '@/components/modules/inventory-reconciliation';
import { PharmacyInventoryWorkspace } from '@/components/modules/pharmacy-inventory-workspace';

export default function InventoryPage() {
  return <>
    <PharmacyInventoryWorkspace />
    <InventoryReconciliation />
  </>;
}
