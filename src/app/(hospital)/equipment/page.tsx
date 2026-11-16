import { EquipmentWorkspace } from '@/components/modules/equipment-maintenance/equipment-workspace';

export const metadata = { title: 'Equipment Register | Hospital Management', description: 'Facility-scoped hospital equipment register and lifecycle.' };

export default function EquipmentPage() { return <EquipmentWorkspace mode="equipment" />; }
