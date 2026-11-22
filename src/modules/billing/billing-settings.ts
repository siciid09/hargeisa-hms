// Admission deposit (owner decision 4): a hospital setting, 0 by default, optionally per ward type.
//   GET /api/v1/billing/settings/deposit   billing.read
//   PUT /api/v1/billing/settings/deposit   billing.settings.manage   { default: "50", byWardType: { icu: "200" } }
// Stored in hms.system_settings (organization level, key billing.admission_deposit); changes audited.
import { query, transaction } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

export type DepositSetting = { default: string; byWardType: Record<string, string> };
const KEY = 'billing.admission_deposit';

const amount = (value: unknown, label: string) => {
  const text = String(value ?? '').replace(/[ ,]/g, '') || '0';
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) throw new ValidationError(`${label}: enter an amount in USD, for example 50 or 0.`);
  return Number(text).toFixed(2);
};

export async function getDepositSetting(organizationId: string): Promise<DepositSetting> {
  const row = (await query<{ value: DepositSetting }>(`SELECT setting_value AS value FROM hms.system_settings WHERE organization_id = $1 AND facility_id IS NULL AND setting_key = $2`, [organizationId, KEY])).rows[0];
  return { default: row?.value?.default ?? '0.00', byWardType: row?.value?.byWardType ?? {} };
}

export function depositFor(setting: DepositSetting, wardType: string | null | undefined) {
  return (wardType && setting.byWardType[wardType.toLowerCase()]) || setting.default;
}

export async function setDepositSetting(auth: AuthContext, input: Record<string, unknown>): Promise<DepositSetting> {
  const value: DepositSetting = { default: amount(input.default, 'Default deposit'), byWardType: {} };
  const byWard = input.byWardType && typeof input.byWardType === 'object' ? input.byWardType as Record<string, unknown> : {};
  for (const [ward, v] of Object.entries(byWard)) {
    const key = ward.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_ -]{0,40}$/.test(key)) throw new ValidationError('Ward type names use letters, digits and spaces.');
    if (String(v ?? '').trim() !== '') value.byWardType[key] = amount(v, `Deposit for ${key}`);
  }
  return transaction(async (client) => {
    const user = (await client.query<{ id: string }>('SELECT id FROM hms.app_users WHERE auth_user_id = $1', [auth.userId])).rows[0];
    const before = (await client.query<{ id: string; value: DepositSetting }>(`SELECT id, setting_value AS value FROM hms.system_settings WHERE organization_id = $1 AND facility_id IS NULL AND setting_key = $2 FOR UPDATE`, [auth.organizationId, KEY])).rows[0];
    const saved = before
      ? (await client.query<{ id: string }>(`UPDATE hms.system_settings SET setting_value = $2::jsonb, updated_by_user_id = $3, updated_at = now() WHERE id = $1 RETURNING id`, [before.id, JSON.stringify(value), user?.id ?? null])).rows[0]
      : (await client.query<{ id: string }>(`INSERT INTO hms.system_settings (organization_id, facility_id, setting_key, setting_value, updated_by_user_id, updated_at) VALUES ($1, NULL, $2, $3::jsonb, $4, now()) RETURNING id`, [auth.organizationId, KEY, JSON.stringify(value), user?.id ?? null])).rows[0];
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'billing.settings.deposit_updated', entityType: 'system_setting', entityId: saved.id,
      oldValues: before?.value ?? undefined, newValues: value });
    return value;
  });
}
