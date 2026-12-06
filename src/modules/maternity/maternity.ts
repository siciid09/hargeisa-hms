// Maternity pathway API.
//   GET  /api/v1/maternity/board                                  maternity.read
//   POST /api/v1/maternity/pregnancies                            antenatal.create
//   GET  /api/v1/maternity/pregnancies/{id}                       maternity.read
//   POST /api/v1/maternity/pregnancies/{id}/actions/{action}      per-action permission (MATERNITY_RULES)
// The antenatal record is the pregnancy episode; labour, delivery, newborn and postnatal
// records link to it. Each step locks the pregnancy row, is guarded by its expected stage,
// flags clinical alerts, and writes an audit entry in the same transaction.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS, type PermissionCode } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  DELIVERY_MODES,
  MATERNITY_RULES,
  availableMaternityActions,
  eddFromLmp,
  formatNumber,
  gestationalAge,
  isAbnormalFetalHeartRate,
  isHypertensive,
  isMaternityAction,
  isPostpartumHaemorrhage,
  lmpFromEdd,
  newbornAlerts,
  unlikelyBirthWeight,
  type MaternityAction,
} from './maternity.workflow';
import { patientSearchSql } from '@/lib/search-sql';
import { bloodPressureProblem } from '@/lib/vitals';

/** Weeks from which a birth counts in para (WHO stillbirth limit). */
const PARA_MIN_WEEKS = 28;
/** Hand test note 78: labour and delivery are refused before 20 weeks (a loss before then is a miscarriage). */
const LABOUR_MIN_WEEKS = 20;

type Auth = { userId: string; organizationId: string };
type Pregnancy = Record<string, unknown> & { id: string; patient_id: string; encounter_id: string | null; status: string; metadata: Record<string, unknown> | null };
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const dateOnly = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const num = (v: unknown) => (v == null ? null : Number(v));

async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}
function parse<T extends z.ZodTypeAny>(schema: T, body: unknown, what: string): z.infer<T> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? `Invalid ${what}.`, parsed.error.issues);
  return parsed.data;
}
async function nextNumber(client: PoolClient, prefix: 'ANC' | 'LAB' | 'DEL' | 'NB' | 'PNC', table: string, column: string, year: number) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hms-maternity-number:${prefix}`]);
  const n = await client.query<{ n: string }>(`SELECT count(*) + 1 AS n FROM hms.${table} WHERE ${column} LIKE $1`, [`${prefix}-${year}-%`]);
  return formatNumber(prefix, year, Number(n.rows[0].n));
}
async function actorStaffId(client: PoolClient, auth: Auth) {
  const r = await client.query<{ id: string }>(`SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1`, [auth.userId, auth.organizationId]);
  return r.rows[0]?.id ?? null;
}
const history = (p: Pregnancy) => (Array.isArray(p.metadata?.history) ? (p.metadata!.history as unknown[]) : []);
const alertsOf = (p: Pregnancy) => (Array.isArray(p.metadata?.alerts) ? (p.metadata!.alerts as Array<{ at: string; message: string }>) : []);

function mapPregnancy(row: Record<string, unknown>, today: Date) {
  const lmp = dateOnly(row.lmp_date); const edd = dateOnly(row.edd_date);
  const status = String(row.status);
  return {
    id: row.id, antenatalNumber: row.antenatal_number, stage: status, patientId: row.patient_id, patientName: row.patient_name ?? null, patientMrn: row.patient_mrn ?? null,
    encounterId: row.encounter_id, gravida: row.gravida, para: row.para, lmpDate: lmp, eddDate: edd,
    gestationalAge: status === 'antenatal' || status === 'in_labour' ? gestationalAge(lmp, edd, today) : null,
    highRisk: Boolean(row.high_risk), highRiskReasons: row.high_risk_reasons ?? null, bloodGroup: row.blood_group ?? null, rhesusFactor: row.rhesus_factor ?? null,
    lastBp: row.blood_pressure_systolic ? `${row.blood_pressure_systolic}/${row.blood_pressure_diastolic}` : null, nextVisitAt: iso(row.next_visit_at),
    labourId: row.labour_id ?? null, labourAdmittedAt: iso(row.labour_admitted_at), dilationCm: num(row.cervical_dilation_cm),
    deliveryId: row.delivery_id ?? null, deliveredAt: iso(row.delivered_at), deliveryMode: row.delivery_mode ?? null, newbornCount: num(row.newborn_count) ?? 0,
    stageAt: iso(row.stage_at),
    alerts: alertsOf(row as Pregnancy), visits: Array.isArray((row.metadata as Record<string, unknown> | null)?.visits) ? (row.metadata as Record<string, unknown>).visits : [],
    labourProgress: Array.isArray((row.labour_metadata as Record<string, unknown> | null)?.progress) ? (row.labour_metadata as Record<string, unknown>).progress : [],
    closeReason: (row.metadata as Record<string, unknown> | null)?.closeReason ?? null,
    availableActions: availableMaternityActions(status),
  };
}

/** When the pregnancy reached the stage it is in now. */
const STAGE_DATE = `CASE ar.status WHEN 'in_labour' THEN lr.admitted_at WHEN 'postnatal' THEN dr.delivery_at WHEN 'closed' THEN COALESCE(ar.completed_at, ar.updated_at) ELSE ar.created_at END`;
const PREGNANCY_SELECT = `
  SELECT ar.*, ${STAGE_DATE} AS stage_at, p.medical_record_number AS patient_mrn, NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
    lr.id AS labour_id, lr.admitted_at AS labour_admitted_at, lr.cervical_dilation_cm, lr.metadata AS labour_metadata,
    dr.id AS delivery_id, dr.delivery_at AS delivered_at, dr.delivery_mode,
    (SELECT count(*) FROM hms.newborn_records nb WHERE nb.delivery_id = dr.id) AS newborn_count
  FROM hms.antenatal_records ar
  JOIN hms.patients p ON p.id = ar.patient_id
  LEFT JOIN LATERAL (SELECT * FROM hms.labor_records l WHERE l.antenatal_id = ar.id ORDER BY l.created_at DESC LIMIT 1) lr ON true
  LEFT JOIN LATERAL (SELECT * FROM hms.delivery_records d WHERE d.antenatal_id = ar.id ORDER BY d.delivery_at DESC LIMIT 1) dr ON true`;

// ---- register ----------------------------------------------------------------------------
const registerSchema = z.object({
  patientId: z.uuid(),
  encounterId: z.uuid().nullable().optional(),
  lmpDate: z.iso.date().nullable().optional(),
  eddDate: z.iso.date().nullable().optional(),
  gravida: z.number().int().min(1).max(30),
  para: z.number().int().min(0).max(30),
  livingChildren: z.number().int().min(0).max(30).nullable().optional(),
  abortions: z.number().int().min(0).max(30).nullable().optional(),
  pregnancyType: z.enum(['singleton', 'twins', 'multiple']).default('singleton'),
  bloodGroup: z.enum(['A', 'B', 'AB', 'O']).nullable().optional(),
  rhesusFactor: z.enum(['positive', 'negative']).nullable().optional(),
  highRisk: z.boolean().default(false),
  highRiskReasons: z.string().trim().max(2000).nullable().optional(),
  pastObstetricHistory: z.string().trim().max(4000).nullable().optional(),
}).strict().superRefine((v, ctx) => {
  if (!v.lmpDate && !v.eddDate) ctx.addIssue({ code: 'custom', path: ['lmpDate'], message: 'Enter the last menstrual period or the expected delivery date.' });
  if (v.para >= v.gravida) ctx.addIssue({ code: 'custom', path: ['para'], message: 'Para must be lower than gravida (this pregnancy counts in gravida).' });
  if (v.highRisk && !v.highRiskReasons) ctx.addIssue({ code: 'custom', path: ['highRiskReasons'], message: 'Give the reason the pregnancy is high risk.' });
});

export async function registerPregnancy(auth: Auth, body: unknown, now = new Date()) {
  const data = parse(registerSchema, body, 'pregnancy');
  const lmp = data.lmpDate ?? lmpFromEdd(data.eddDate!);
  const edd = data.eddDate ?? eddFromLmp(lmp);
  const ga = gestationalAge(lmp, edd, now);
  if (!ga) throw new ValidationError('The last menstrual period cannot be in the future.');
  if (ga.weeks > 44) throw new ValidationError('The dates give a gestation over 44 weeks; check the LMP / EDD.');
  return transaction(async (client) => {
    const patient = await client.query<{ sex_at_birth: string | null }>('SELECT sex_at_birth FROM hms.patients WHERE id = $1 AND organization_id = $2', [data.patientId, auth.organizationId]);
    if (!patient.rows[0]) throw new NotFoundError('Patient was not found in this organization.');
    if (patient.rows[0].sex_at_birth && patient.rows[0].sex_at_birth.toLowerCase() === 'male') throw new ValidationError('A pregnancy cannot be registered for a patient recorded as male at birth.');
    const open = await client.query(`SELECT antenatal_number FROM hms.antenatal_records WHERE patient_id = $1 AND status IN ('antenatal','in_labour','postnatal') LIMIT 1`, [data.patientId]);
    if (open.rowCount) throw new ConflictError(`This patient already has an open pregnancy record (${(open.rows[0] as { antenatal_number: string }).antenatal_number}).`);
    const number = await nextNumber(client, 'ANC', 'antenatal_records', 'antenatal_number', now.getUTCFullYear());
    const staffId = await actorStaffId(client, auth);
    const metadata = { visits: [], alerts: [], history: [{ action: 'register', at: now.toISOString(), byAuthUserId: auth.userId }] };
    const inserted = await client.query<{ id: string }>(`INSERT INTO hms.antenatal_records (patient_id, encounter_id, antenatal_number, gravida, para, living_children, abortions,
        lmp_date, edd_date, gestational_age_weeks, gestational_age_days, pregnancy_type, high_risk, high_risk_reasons, blood_group, rhesus_factor,
        past_obstetric_history, status, attending_staff_id, metadata)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'antenatal',$18,$19::jsonb) RETURNING id`,
      [data.patientId, data.encounterId ?? null, number, data.gravida, data.para, data.livingChildren ?? null, data.abortions ?? null, lmp, edd, ga.weeks, ga.days,
        data.pregnancyType, data.highRisk, data.highRiskReasons ?? null, data.bloodGroup ?? null, data.rhesusFactor ?? null, data.pastObstetricHistory ?? null, staffId, JSON.stringify(metadata)]);
    const id = inserted.rows[0].id;
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'maternity.register', entityType: 'antenatal_records', entityId: id,
      patientId: data.patientId, encounterId: data.encounterId ?? undefined, newValues: { antenatalNumber: number, edd, highRisk: data.highRisk } });
    return { id, antenatalNumber: number, stage: 'antenatal', eddDate: edd, gestationalAge: ga };
  });
}

// ---- actions -----------------------------------------------------------------------------
const bp = { systolic: z.number().int().min(50).max(260).nullable().optional(), diastolic: z.number().int().min(30).max(180).nullable().optional() };
const visitSchema = z.object({ ...bp, weightKg: z.number().positive().max(300).nullable().optional(), fundalHeightCm: z.number().min(0).max(60).nullable().optional(),
  fetalHeartRate: z.number().int().min(50).max(250).nullable().optional(), fetalMovement: z.enum(['present', 'reduced', 'absent']).nullable().optional(),
  urine: z.string().trim().max(500).nullable().optional(), hemoglobin: z.number().min(1).max(25).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(), nextVisitAt: z.iso.date().nullable().optional() }).strict();
const admitSchema = z.object({ onsetType: z.enum(['spontaneous', 'induced', 'no_labour_elective_caesarean']), cervicalDilationCm: z.number().min(0).max(10).nullable().optional(),
  membraneStatus: z.enum(['intact', 'ruptured']).nullable().optional(), fetalHeartRate: z.number().int().min(50).max(250).nullable().optional(), ...bp,
  encounterId: z.uuid().nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() }).strict();
const progressSchema = z.object({ cervicalDilationCm: z.number().min(0).max(10), fetalHeartRate: z.number().int().min(50).max(250),
  contractionsPer10Min: z.number().int().min(0).max(10).nullable().optional(), ...bp, liquor: z.enum(['clear', 'meconium', 'blood', 'absent', 'intact']).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional() }).strict();
const newbornSchema = z.object({ sexAtBirth: z.enum(['female', 'male', 'indeterminate']), birthWeightG: z.number().int().min(200).max(7000),
  apgar1: z.number().int().min(0).max(10), apgar5: z.number().int().min(0).max(10), resuscitationRequired: z.boolean().default(false),
  vitaminKGiven: z.boolean().default(false), notes: z.string().trim().max(1000).nullable().optional() }).strict();
const deliverySchema = z.object({ deliveryAt: z.iso.datetime({ offset: true }), deliveryMode: z.enum(DELIVERY_MODES), estimatedBloodLossMl: z.number({ message: 'Enter the estimated blood loss in ml.' }).int().min(0).max(10000),
  placentaComplete: z.boolean(), perinealTearDegree: z.enum(['none', '1', '2', '3', '4']).nullable().optional(), maternalCondition: z.string().trim().min(2, 'Choose the condition of the mother.').max(500),
  newborns: z.array(newbornSchema).min(1, 'Record at least one newborn.').max(6), notes: z.string().trim().max(2000).nullable().optional(),
  /** Note 99: set after staff confirmed weights that look like typing mistakes. */
  confirmUnlikely: z.boolean().optional() }).strict();
const postnatalSchema = z.object({ ...bp, pulse: z.number().int().min(20).max(250).nullable().optional(), temperature: z.number().min(30).max(45).nullable().optional(),
  bleedingStatus: z.enum(['normal', 'heavy', 'minimal']), uterineInvolution: z.enum(['well_contracted', 'boggy']).nullable().optional(),
  breastfeedingStatus: z.enum(['established', 'difficulties', 'not_breastfeeding']).nullable().optional(), emotionalStatus: z.string().trim().max(500).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional() }).strict();
const dischargeSchema = z.object({ dischargeCriteria: z.string().trim().min(3, 'Record the discharge criteria met.').max(2000),
  followUpPlan: z.string().trim().min(3, 'Record the follow-up plan.').max(2000), contraceptionCounselling: z.boolean().default(false),
  dangerSignsEducation: z.boolean().refine((v) => v, 'Danger-sign education must be given before discharge.') }).strict();
const closeSchema = z.object({ reason: z.enum(['miscarriage', 'termination', 'ectopic', 'transferred_out', 'delivered_elsewhere', 'entered_in_error', 'other']),
  details: z.string().trim().min(3, 'Add details.').max(2000) }).strict();

export async function actOnPregnancy(auth: Auth, pregnancyId: string, action: MaternityAction, body: unknown, now = new Date()) {
  if (!z.uuid().safeParse(pregnancyId).success) throw new ValidationError('Pregnancy id must be a valid identifier.');
  const rule = MATERNITY_RULES[action];
  return transaction(async (client) => {
    const locked = await client.query<Pregnancy>(`SELECT ar.* FROM hms.antenatal_records ar JOIN hms.patients p ON p.id = ar.patient_id
      WHERE ar.id = $1 AND p.organization_id = $2 FOR UPDATE OF ar`, [pregnancyId, auth.organizationId]);
    const pregnancy = locked.rows[0];
    if (!pregnancy) throw new NotFoundError('Pregnancy record was not found.');
    if (!(rule.from as readonly string[]).includes(pregnancy.status)) throw new ConflictError(`A pregnancy at stage '${pregnancy.status}' cannot: ${rule.label.toLowerCase()}.`);
    const year = now.getUTCFullYear();
    const staffId = await actorStaffId(client, auth);
    const alerts = [...alertsOf(pregnancy)];
    const addAlert = (message: string) => alerts.push({ at: now.toISOString(), message });
    const metadata: Record<string, unknown> = { ...(pregnancy.metadata ?? {}) };
    const extra: Record<string, unknown> = {};
    const pressure = body && typeof body === 'object' ? bloodPressureProblem((body as Record<string, unknown>).systolic, (body as Record<string, unknown>).diastolic) : null;
    if (pressure) throw new ValidationError(pressure); // note 55: every maternity form

    if (action === 'antenatal_visit') {
      const v = parse(visitSchema, body, 'antenatal visit');
      const ga = gestationalAge(dateOnly(pregnancy.lmp_date), dateOnly(pregnancy.edd_date), now);
      const flags: string[] = [];
      if (isHypertensive(v.systolic, v.diastolic)) flags.push(`Blood pressure ${v.systolic}/${v.diastolic} — hypertension in pregnancy`);
      if (isAbnormalFetalHeartRate(v.fetalHeartRate)) flags.push(`Fetal heart rate ${v.fetalHeartRate} bpm outside 110–160`);
      if (v.fetalMovement === 'reduced' || v.fetalMovement === 'absent') flags.push(`Fetal movements ${v.fetalMovement}`);
      if (v.hemoglobin != null && v.hemoglobin < 11) flags.push(`Haemoglobin ${v.hemoglobin} g/dl — anaemia`);
      flags.forEach(addAlert);
      metadata.visits = [...(Array.isArray(metadata.visits) ? metadata.visits : []), { ...v, at: now.toISOString(), gestationalAge: ga, byAuthUserId: auth.userId, flags }];
      const highRisk = Boolean(pregnancy.high_risk) || flags.some((f) => /hypertension|anaemia|movements absent/.test(f));
      const reasons = highRisk && !pregnancy.high_risk ? flags.join('; ') : pregnancy.high_risk_reasons;
      await client.query(`UPDATE hms.antenatal_records SET blood_pressure_systolic = COALESCE($2, blood_pressure_systolic), blood_pressure_diastolic = COALESCE($3, blood_pressure_diastolic),
          weight_kg = COALESCE($4, weight_kg), fundal_height_cm = COALESCE($5, fundal_height_cm), fetal_heart_rate = COALESCE($6, fetal_heart_rate),
          fetal_movement_status = COALESCE($7, fetal_movement_status), hemoglobin_g_dl = COALESCE($8, hemoglobin_g_dl), next_visit_at = COALESCE($9::date, next_visit_at),
          gestational_age_weeks = $10, gestational_age_days = $11, high_risk = $12, high_risk_reasons = $13 WHERE id = $1`,
        [pregnancyId, v.systolic ?? null, v.diastolic ?? null, v.weightKg ?? null, v.fundalHeightCm ?? null, v.fetalHeartRate ?? null, v.fetalMovement ?? null,
          v.hemoglobin ?? null, v.nextVisitAt ?? null, ga?.weeks ?? null, ga?.days ?? null, highRisk, reasons]);
      extra.flags = flags;
    } else if (action === 'admit_labour') {
      const a = parse(admitSchema, body, 'labour admission');
      const number = await nextNumber(client, 'LAB', 'labor_records', 'labor_number', year);
      const ga = gestationalAge(dateOnly(pregnancy.lmp_date), dateOnly(pregnancy.edd_date), now);
      // Note 78: before 20 weeks this is not labour. A pregnancy that ends this early is closed with the reason miscarriage.
      if (!ga || ga.weeks < LABOUR_MIN_WEEKS) throw new ValidationError(`At ${ga ? `${ga.weeks}+${ga.days}` : 'an unknown number of'} weeks this cannot be labour. Check the last period date (LMP). If the pregnancy has ended, use Close pregnancy record with the reason Miscarriage.`);
      if (ga.weeks < 37) addAlert(`Preterm labour at ${ga.weeks}+${ga.days} weeks`);
      if (isAbnormalFetalHeartRate(a.fetalHeartRate)) addAlert(`Fetal heart rate ${a.fetalHeartRate} bpm outside 110–160 on admission`);
      if (isHypertensive(a.systolic, a.diastolic)) addAlert(`Blood pressure ${a.systolic}/${a.diastolic} on admission`);
      const labour = await client.query<{ id: string }>(`INSERT INTO hms.labor_records (patient_id, encounter_id, antenatal_id, labor_number, admitted_at, onset_type,
          gestational_age_weeks, cervical_dilation_cm, membrane_status, fetal_heart_rate, maternal_bp_systolic, maternal_bp_diastolic, status, attending_staff_id, notes, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active',$13,$14,$15::jsonb) RETURNING id`,
        [pregnancy.patient_id, a.encounterId ?? pregnancy.encounter_id, pregnancyId, number, now.toISOString(), a.onsetType, ga?.weeks ?? null, a.cervicalDilationCm ?? null,
          a.membraneStatus ?? null, a.fetalHeartRate ?? null, a.systolic ?? null, a.diastolic ?? null, staffId, a.notes ?? null,
          JSON.stringify({ progress: a.cervicalDilationCm != null ? [{ at: now.toISOString(), cervicalDilationCm: a.cervicalDilationCm, fetalHeartRate: a.fetalHeartRate ?? null }] : [] })]);
      extra.labourId = labour.rows[0].id; extra.labourNumber = number;
    } else if (action === 'labour_progress') {
      const p = parse(progressSchema, body, 'labour progress');
      const labour = await client.query<{ id: string; metadata: Record<string, unknown> | null; cervical_dilation_cm: string | null }>(
        `SELECT id, metadata, cervical_dilation_cm FROM hms.labor_records WHERE antenatal_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [pregnancyId]);
      if (!labour.rows[0]) throw new ConflictError('No active labour record was found.');
      const previous = num(labour.rows[0].cervical_dilation_cm);
      if (previous != null && p.cervicalDilationCm < previous) throw new ValidationError(`Cervical dilation cannot go down (last recorded ${previous} cm).`);
      if (isAbnormalFetalHeartRate(p.fetalHeartRate)) addAlert(`Fetal heart rate ${p.fetalHeartRate} bpm outside 110–160 in labour`);
      if (p.liquor === 'meconium') addAlert('Meconium-stained liquor');
      if (isHypertensive(p.systolic, p.diastolic)) addAlert(`Blood pressure ${p.systolic}/${p.diastolic} in labour`);
      const lmeta = { ...(labour.rows[0].metadata ?? {}) };
      lmeta.progress = [...(Array.isArray(lmeta.progress) ? lmeta.progress : []), { ...p, at: now.toISOString(), byAuthUserId: auth.userId }];
      await client.query(`UPDATE hms.labor_records SET cervical_dilation_cm = $2, fetal_heart_rate = $3, maternal_bp_systolic = COALESCE($4, maternal_bp_systolic),
          maternal_bp_diastolic = COALESCE($5, maternal_bp_diastolic), metadata = $6::jsonb WHERE id = $1`,
        [labour.rows[0].id, p.cervicalDilationCm, p.fetalHeartRate, p.systolic ?? null, p.diastolic ?? null, JSON.stringify(lmeta)]);
    } else if (action === 'record_delivery') {
      const d = parse(deliverySchema, body, 'delivery');
      if (new Date(d.deliveryAt) > now) throw new ValidationError('The delivery time cannot be in the future.');
      const gaAtBirth = gestationalAge(dateOnly(pregnancy.lmp_date), dateOnly(pregnancy.edd_date), new Date(d.deliveryAt));
      if (!gaAtBirth || gaAtBirth.weeks < LABOUR_MIN_WEEKS) throw new ValidationError('Before 20 weeks this is not a delivery. Close the pregnancy record with the reason Miscarriage.');
      const unlikely = d.newborns.map((b, i) => { const why = unlikelyBirthWeight(b.birthWeightG, gaAtBirth.weeks); return why ? `Baby ${i + 1}: ${why}` : null; }).filter(Boolean);
      if (unlikely.length && !d.confirmUnlikely) throw new ValidationError(`Check the weight: ${unlikely.join('; ')}. If it is right, confirm it.`, [{ path: ['confirmUnlikely'], message: unlikely.join('; ') }]);
      const labour = await client.query<{ id: string; encounter_id: string | null }>(`SELECT id, encounter_id FROM hms.labor_records WHERE antenatal_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [pregnancyId]);
      if (!labour.rows[0]) throw new ConflictError('No active labour record was found.');
      const pph = isPostpartumHaemorrhage(d.deliveryMode, d.estimatedBloodLossMl);
      if (pph) addAlert(`Postpartum haemorrhage — estimated blood loss ${d.estimatedBloodLossMl} ml`);
      if (!d.placentaComplete) addAlert('Placenta incomplete — risk of retained products');
      if (d.perinealTearDegree === '3' || d.perinealTearDegree === '4') addAlert(`Degree ${d.perinealTearDegree} perineal tear`);
      const encounterId = labour.rows[0].encounter_id ?? pregnancy.encounter_id;
      const deliveryNumber = await nextNumber(client, 'DEL', 'delivery_records', 'delivery_number', year);
      const delivery = await client.query<{ id: string }>(`INSERT INTO hms.delivery_records (patient_id, encounter_id, antenatal_id, labor_id, delivery_number, delivery_at, delivery_mode,
          delivering_staff_id, perineal_tear_degree, placenta_complete, estimated_blood_loss_ml, maternal_condition, postpartum_hemorrhage, number_of_newborns, status, notes, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'completed',$15,'{}'::jsonb) RETURNING id`,
        [pregnancy.patient_id, encounterId, pregnancyId, labour.rows[0].id, deliveryNumber, d.deliveryAt, d.deliveryMode, staffId, d.perinealTearDegree ?? null,
          d.placentaComplete, d.estimatedBloodLossMl, d.maternalCondition, pph, d.newborns.length, d.notes ?? null]);
      const newbornIds: string[] = [];
      for (const [index, baby] of d.newborns.entries()) {
        const babyAlerts = newbornAlerts(baby);
        babyAlerts.forEach((m) => addAlert(`Newborn ${index + 1}: ${m}`));
        const nbNumber = await nextNumber(client, 'NB', 'newborn_records', 'newborn_number', year);
        const nb = await client.query<{ id: string }>(`INSERT INTO hms.newborn_records (mother_patient_id, encounter_id, delivery_id, labor_id, newborn_number, birth_order, sex_at_birth,
            birth_at, birth_weight_g, apgar_1_minute, apgar_5_minute, delivery_mode, resuscitation_required, vitamin_k_given, nicu_required, status, attending_staff_id, notes, metadata)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'active',$16,$17,$18::jsonb) RETURNING id`,
          [pregnancy.patient_id, encounterId, delivery.rows[0].id, labour.rows[0].id, nbNumber, index + 1, baby.sexAtBirth, d.deliveryAt, baby.birthWeightG, baby.apgar1, baby.apgar5,
            d.deliveryMode, baby.resuscitationRequired, baby.vitaminKGiven, babyAlerts.length > 0, staffId, baby.notes ?? null, JSON.stringify({ alerts: babyAlerts })]);
        newbornIds.push(nb.rows[0].id);
      }
      await client.query(`UPDATE hms.labor_records SET status = 'delivered', delivered_at = $2, actual_delivery_mode = $3 WHERE id = $1`, [labour.rows[0].id, d.deliveryAt, d.deliveryMode]);
      // Owner decision 2026-12-01: a birth at 28 weeks or more adds 1 to para (twins count once).
      const bornAt = gestationalAge(dateOnly(pregnancy.lmp_date), dateOnly(pregnancy.edd_date), new Date(d.deliveryAt));
      const counts = bornAt !== null && bornAt.weeks >= PARA_MIN_WEEKS;
      if (counts) await client.query('UPDATE hms.antenatal_records SET para = COALESCE(para, 0) + 1 WHERE id = $1', [pregnancyId]);
      else addAlert(bornAt ? `Born at ${bornAt.weeks}+${bornAt.days} weeks: para was not changed. Midwife, please check it` : 'Weeks at birth not known: para was not changed. Midwife, please check it');
      extra.paraAdded = counts;
      extra.deliveryId = delivery.rows[0].id; extra.deliveryNumber = deliveryNumber; extra.newbornIds = newbornIds; extra.postpartumHaemorrhage = pph;
    } else if (action === 'postnatal_check') {
      const c = parse(postnatalSchema, body, 'postnatal check');
      const delivery = await client.query<{ id: string; delivery_at: Date | string; labor_id: string | null; encounter_id: string | null }>(
        `SELECT id, delivery_at, labor_id, encounter_id FROM hms.delivery_records WHERE antenatal_id = $1 ORDER BY delivery_at DESC LIMIT 1`, [pregnancyId]);
      if (!delivery.rows[0]) throw new ConflictError('No delivery is recorded for this pregnancy.');
      if (isHypertensive(c.systolic, c.diastolic)) addAlert(`Postnatal blood pressure ${c.systolic}/${c.diastolic}`);
      if (c.bleedingStatus === 'heavy') addAlert('Heavy postnatal bleeding');
      if (c.uterineInvolution === 'boggy') addAlert('Uterus not well contracted');
      if (c.temperature != null && c.temperature >= 38) addAlert(`Temperature ${c.temperature} °C — possible infection`);
      const day = Math.max(0, Math.floor((now.valueOf() - new Date(String(iso(delivery.rows[0].delivery_at))).valueOf()) / 86_400_000));
      const number = await nextNumber(client, 'PNC', 'postpartum_records', 'postpartum_number', year);
      await client.query(`INSERT INTO hms.postpartum_records (patient_id, encounter_id, antenatal_id, labor_id, delivery_id, postpartum_number, assessed_at, postpartum_day, assessed_by_staff_id,
          blood_pressure_systolic, blood_pressure_diastolic, pulse, temperature, bleeding_status, uterine_involution, breastfeeding_status, emotional_status, status, notes, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'active',$18,'{}'::jsonb)`,
        [pregnancy.patient_id, delivery.rows[0].encounter_id ?? pregnancy.encounter_id, pregnancyId, delivery.rows[0].labor_id, delivery.rows[0].id, number, now.toISOString(), day, staffId,
          c.systolic ?? null, c.diastolic ?? null, c.pulse ?? null, c.temperature ?? null, c.bleedingStatus, c.uterineInvolution ?? null, c.breastfeedingStatus ?? null, c.emotionalStatus ?? null, c.notes ?? null]);
      extra.postnatalNumber = number; extra.postpartumDay = day;
    } else if (action === 'discharge') {
      const x = parse(dischargeSchema, body, 'discharge');
      const checks = await client.query('SELECT 1 FROM hms.postpartum_records WHERE antenatal_id = $1 LIMIT 1', [pregnancyId]);
      if (!checks.rowCount) throw new ValidationError('Record at least one postnatal check before discharge.');
      await client.query(`UPDATE hms.postpartum_records SET status = 'discharged', discharge_at = $2, discharge_criteria = $3, follow_up_plan = $4,
          contraception_counseling = $5, danger_signs_education = 'given' WHERE id = (SELECT id FROM hms.postpartum_records WHERE antenatal_id = $1 ORDER BY assessed_at DESC LIMIT 1)`,
        [pregnancyId, now.toISOString(), x.dischargeCriteria, x.followUpPlan, x.contraceptionCounselling ? 'given' : 'not_given']);
    } else if (action === 'close') {
      const c = parse(closeSchema, body, 'closure');
      metadata.closeReason = { reason: c.reason, details: c.details, at: now.toISOString() };
      await client.query(`UPDATE hms.labor_records SET status = 'closed' WHERE antenatal_id = $1 AND status = 'active'`, [pregnancyId]);
    }

    metadata.alerts = alerts;
    metadata.history = [...history(pregnancy), { action, at: now.toISOString(), byAuthUserId: auth.userId }];
    const updated = await client.query(`UPDATE hms.antenatal_records SET status = $3, metadata = $4::jsonb, completed_at = CASE WHEN $3 = 'closed' THEN $5::timestamptz ELSE completed_at END
      WHERE id = $1 AND status = $2`, [pregnancyId, pregnancy.status, rule.to, JSON.stringify(metadata), now.toISOString()]);
    if (!updated.rowCount) throw new ConflictError('This pregnancy record was changed by someone else. Reload and try again.');
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: `maternity.${action}`, entityType: 'antenatal_records', entityId: pregnancyId,
      patientId: pregnancy.patient_id, encounterId: pregnancy.encounter_id ?? undefined, oldValues: { stage: pregnancy.status }, newValues: { stage: rule.to, ...extra } });
    return { id: pregnancyId, stage: rule.to, newAlerts: alerts.slice(alertsOf(pregnancy).length).map((a) => a.message), ...extra, availableActions: availableMaternityActions(rule.to) };
  });
}

// ---- read --------------------------------------------------------------------------------
const boardSchema = z.object({ view: z.enum(['antenatal', 'in_labour', 'postnatal', 'high_risk', 'closed', 'all']).default('antenatal'), q: z.string().trim().max(255).optional() }).strict();

export async function getMaternityBoard(organizationId: string, raw: unknown, now = new Date()) {
  const f = parse(boardSchema, raw, 'board filters');
  const where = f.view === 'all' ? 'true' : f.view === 'high_risk' ? "ar.high_risk AND ar.status <> 'closed'" : 'ar.status = $3';
  const values: unknown[] = [organizationId, f.q ? `%${f.q}%` : null];
  if (!['all', 'high_risk'].includes(f.view)) values.push(f.view);
  const result = await query<Record<string, unknown>>(`${PREGNANCY_SELECT}
    WHERE p.organization_id = $1 AND ${where}
      AND ($2::text IS NULL OR ar.antenatal_number ILIKE $2 OR ${patientSearchSql('p', '$2')})
    ORDER BY ${STAGE_DATE} DESC NULLS LAST, ar.antenatal_number DESC
    LIMIT 200`, values);
  return result.rows.map((row) => mapPregnancy(row, now));
}

export async function getPregnancy(organizationId: string, id: string, now = new Date()) {
  if (!z.uuid().safeParse(id).success) throw new ValidationError('Pregnancy id must be a valid identifier.');
  const result = await query<Record<string, unknown>>(`${PREGNANCY_SELECT} WHERE ar.id = $1 AND p.organization_id = $2`, [id, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Pregnancy record was not found.');
  const newborns = await query<Record<string, unknown>>(`SELECT nb.id, nb.newborn_number, nb.birth_order, nb.sex_at_birth, nb.birth_at, nb.birth_weight_g, nb.apgar_1_minute, nb.apgar_5_minute,
      nb.resuscitation_required, nb.nicu_required, nb.metadata, nb.newborn_patient_id FROM hms.newborn_records nb JOIN hms.delivery_records d ON d.id = nb.delivery_id WHERE d.antenatal_id = $1 ORDER BY nb.birth_order`, [id]);
  const checks = await query<Record<string, unknown>>(`SELECT postpartum_number, assessed_at, postpartum_day, blood_pressure_systolic, blood_pressure_diastolic, bleeding_status, breastfeeding_status, status
      FROM hms.postpartum_records WHERE antenatal_id = $1 ORDER BY assessed_at`, [id]);
  return {
    ...mapPregnancy(result.rows[0], now),
    newborns: newborns.rows.map((n) => ({ id: n.id, newbornNumber: n.newborn_number, birthOrder: n.birth_order, sexAtBirth: n.sex_at_birth, birthAt: iso(n.birth_at),
      birthWeightG: num(n.birth_weight_g), apgar1: n.apgar_1_minute, apgar5: n.apgar_5_minute, resuscitationRequired: n.resuscitation_required, needsReview: n.nicu_required, newbornPatientId: n.newborn_patient_id ?? null,
      alerts: (n.metadata as Record<string, unknown> | null)?.alerts ?? [] })),
    postnatalChecks: checks.rows.map((c) => ({ number: c.postpartum_number, assessedAt: iso(c.assessed_at), day: c.postpartum_day,
      bp: c.blood_pressure_systolic ? `${c.blood_pressure_systolic}/${c.blood_pressure_diastolic}` : null, bleeding: c.bleeding_status, breastfeeding: c.breastfeeding_status, status: c.status })),
  };
}

// ---- handlers ----------------------------------------------------------------------------
export async function maternityBoardHandler(req: NextRequest) {
  try { const auth = await requirePermission(req, PERMISSIONS.MATERNITY.READ); return successResponse(await getMaternityBoard(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries()))); }
  catch (error) { return errorResponse(error); }
}
export async function registerPregnancyHandler(req: NextRequest) {
  try { const auth = await requirePermission(req, PERMISSIONS.ANTENATAL.CREATE); return successResponse(await registerPregnancy(auth, await readBody(req)), 201); }
  catch (error) { return errorResponse(error); }
}
export async function getPregnancyHandler(req: NextRequest, { pregnancyId }: { pregnancyId: string }) {
  try { const auth = await requirePermission(req, PERMISSIONS.MATERNITY.READ); return successResponse(await getPregnancy(auth.organizationId, pregnancyId)); }
  catch (error) { return errorResponse(error); }
}
export async function pregnancyActionHandler(req: NextRequest, { pregnancyId, action }: { pregnancyId: string; action: string }) {
  try {
    if (!isMaternityAction(action)) throw new NotFoundError(`Unknown maternity action '${action}'.`);
    const auth = await requirePermission(req, MATERNITY_RULES[action].permission as PermissionCode);
    return successResponse(await actOnPregnancy(auth, pregnancyId, action, await readBody(req)));
  } catch (error) { return errorResponse(error); }
}
