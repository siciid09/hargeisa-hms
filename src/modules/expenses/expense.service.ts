import type { PoolClient, QueryResultRow } from 'pg';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  canTransitionExpense,
  normalizeExpenseId,
  parseExpenseCorrection,
  parseExpenseDraft,
  parseExpenseFilters,
  parseExpenseMoneyCents,
  parseExpensePayment,
  parseExpenseReason,
} from './expense-rules.mjs';
import type { ExpenseDraftInput, ExpenseStatus } from './expense-rules.mjs';

type DbRow = QueryResultRow & Record<string, unknown>;
type ExpenseRecord = DbRow & {
  id: string;
  organization_id: string;
  expense_number: string;
  status: ExpenseStatus;
  created_by: string;
  amount: string;
  currency: string;
  facility_id: string | null;
  department_id: string | null;
  supplier_id: string | null;
};
type Actor = { userId: string };
type DraftValues = ExpenseDraftInput;
type DraftPatch = Partial<DraftValues>;

function validated<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError(error instanceof Error ? error.message : 'Expense input is invalid.');
  }
}

function asExpense(row: DbRow | undefined): ExpenseRecord {
  return row as unknown as ExpenseRecord;
}

function snapshot(row: ExpenseRecord) {
  return {
    expenseNumber: row.expense_number,
    status: row.status,
    category: row.category,
    amount: row.amount,
    currency: row.currency,
    expenseDate: row.expense_date,
    supplierId: row.supplier_id,
    facilityId: row.facility_id,
    departmentId: row.department_id,
  };
}

async function resolveActor(client: PoolClient, auth: AuthContext): Promise<Actor> {
  const result = await client.query<{ id: string }>(
    "SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2 " +
    "WHERE u.auth_user_id=$1 AND u.status='active' LIMIT 1",
    [auth.userId, auth.organizationId],
  );
  if (!result.rows[0]) throw new NotFoundError('Authenticated staff account is unavailable in this organization.');
  return { userId: result.rows[0].id };
}

async function withExpenseTransaction<T>(
  auth: AuthContext,
  work: (client: PoolClient, actor: Actor) => Promise<T>,
): Promise<T> {
  return transaction(async (client) => {
    const actor = await resolveActor(client, auth);
    return work(client, actor);
  });
}

async function writeExpenseAudit(
  client: PoolClient,
  auth: AuthContext,
  input: {
    action: string;
    expenseId: string;
    oldValues?: unknown;
    newValues?: unknown;
    reason?: string;
  },
) {
  await writeAuditEvent(client, {
    organizationId: auth.organizationId,
    authUserId: auth.userId,
    action: input.action,
    entityType: 'expense',
    entityId: input.expenseId,
    oldValues: input.oldValues,
    newValues: input.newValues,
    reason: input.reason,
  });
}

async function recordExpenseEvent(
  client: PoolClient,
  auth: AuthContext,
  actor: Actor,
  input: {
    expenseId: string;
    eventType: string;
    reason?: string | null;
    oldValues?: unknown;
    newValues?: unknown;
    relatedExpenseId?: string | null;
  },
) {
  await client.query(
    'INSERT INTO hms.expense_events (organization_id,expense_id,event_type,actor_user_id,reason,old_values,new_values,related_expense_id) ' +
    'VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)',
    [
      auth.organizationId,
      input.expenseId,
      input.eventType,
      actor.userId,
      input.reason ?? null,
      input.oldValues === undefined ? null : JSON.stringify(input.oldValues),
      input.newValues === undefined ? null : JSON.stringify(input.newValues),
      input.relatedExpenseId ?? null,
    ],
  );
}

async function validateReferences(
  client: PoolClient,
  organizationId: string,
  values: { facilityId?: string | null; departmentId?: string | null; supplierId?: string | null },
) {
  if (values.facilityId) {
    const facility = await client.query(
      'SELECT 1 FROM hms.facilities WHERE id=$1 AND organization_id=$2',
      [values.facilityId, organizationId],
    );
    if (!facility.rowCount) throw new NotFoundError('Facility was not found in this organization.');
  }
  if (values.departmentId) {
    if (!values.facilityId) throw new ValidationError('Select a facility for the selected department.');
    const department = await client.query(
      'SELECT 1 FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id ' +
      'WHERE d.id=$1 AND d.facility_id=$2 AND f.organization_id=$3',
      [values.departmentId, values.facilityId, organizationId],
    );
    if (!department.rowCount) throw new NotFoundError('Department was not found in the selected facility and organization.');
  }
  if (values.supplierId) {
    const supplier = await client.query(
      "SELECT 1 FROM hms.suppliers WHERE id=$1 AND organization_id=$2 AND lower(status)='active'",
      [values.supplierId, organizationId],
    );
    if (!supplier.rowCount) throw new NotFoundError('Active supplier was not found in this organization.');
  }
}

async function nextExpenseNumber(client: PoolClient, organizationId: string) {
  const year = new Date().getUTCFullYear();
  const result = await client.query<{ allocated: string }>(
    'INSERT INTO hms.expense_number_sequences (organization_id,document_year,next_value) ' +
    'VALUES ($1,$2,2) ON CONFLICT (organization_id,document_year) ' +
    'DO UPDATE SET next_value=hms.expense_number_sequences.next_value+1 ' +
    'RETURNING (next_value-1)::text AS allocated',
    [organizationId, year],
  );
  return 'EXP-' + String(year) + '-' + result.rows[0].allocated.padStart(8, '0');
}

const SELECT_EXPENSE = [
  'SELECT e.*,s.name AS supplier_name,f.name AS facility_name,d.name AS department_name,',
  "COALESCE(NULLIF(cs.display_name,''),NULLIF(concat_ws(' ',cs.first_name,cs.last_name),''),'—') AS created_by_name,",
  "COALESCE(NULLIF(asf.display_name,''),NULLIF(concat_ws(' ',asf.first_name,asf.last_name),''),'—') AS approved_by_name ",
  'FROM hms.expenses e ',
  'LEFT JOIN hms.suppliers s ON s.id=e.supplier_id AND s.organization_id=e.organization_id ',
  'LEFT JOIN hms.facilities f ON f.id=e.facility_id AND f.organization_id=e.organization_id ',
  'LEFT JOIN hms.departments d ON d.id=e.department_id AND d.facility_id=e.facility_id ',
  'LEFT JOIN hms.app_users cu ON cu.id=e.created_by ',
  'LEFT JOIN hms.staff cs ON cs.user_id=cu.id AND cs.organization_id=e.organization_id ',
  'LEFT JOIN hms.app_users au ON au.id=e.approved_by ',
  'LEFT JOIN hms.staff asf ON asf.user_id=au.id AND asf.organization_id=e.organization_id ',
].join('');

async function loadExpenseForUpdate(client: PoolClient, auth: AuthContext, id: string) {
  const result = await client.query(
    'SELECT * FROM hms.expenses WHERE organization_id=$1 AND id=$2 FOR UPDATE',
    [auth.organizationId, id],
  );
  if (!result.rows[0]) throw new NotFoundError('Expense was not found in this organization.');
  return asExpense(result.rows[0] as DbRow);
}

function draftParams(values: DraftValues, organizationId: string, actorId: string, number: string, correctedFrom?: string, correctionReason?: string) {
  return [
    organizationId, number, values.facilityId, values.departmentId, values.category,
    values.description, values.supplierId, values.currency, values.amount,
    values.expenseDate, values.paymentMethod, values.referenceNumber, actorId,
    JSON.stringify(values.metadata), correctedFrom ?? null, correctionReason ?? null,
  ];
}

const INSERT_EXPENSE = [
  'INSERT INTO hms.expenses (organization_id,expense_number,facility_id,department_id,category,description,',
  'supplier_id,currency,amount,expense_date,payment_method,reference_number,created_by,metadata,',
  'corrected_from_expense_id,correction_reason,status) ',
  "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,'draft') RETURNING *",
].join('');

export async function createExpense(auth: AuthContext, input: unknown) {
  const values = validated(() => parseExpenseDraft(input) as DraftValues);
  parseExpenseMoneyCents(values.amount);
  return withExpenseTransaction(auth, async (client, actor) => {
    await validateReferences(client, auth.organizationId, values);
    const number = await nextExpenseNumber(client, auth.organizationId);
    const inserted = await client.query(INSERT_EXPENSE, draftParams(values, auth.organizationId, actor.userId, number));
    const expense = asExpense(inserted.rows[0] as DbRow);
    const next = snapshot(expense);
    await recordExpenseEvent(client, auth, actor, { expenseId: expense.id, eventType: 'created', newValues: next });
    await writeExpenseAudit(client, auth, { action: 'expense.created', expenseId: expense.id, newValues: next });
    return expense;
  });
}

export async function listExpenses(auth: AuthContext, params: URLSearchParams) {
  const filters = validated(() => parseExpenseFilters(params));
  const where = ['e.organization_id=$1'];
  const values: unknown[] = [auth.organizationId];
  function add(clause: string, value: unknown) {
    values.push(value);
    where.push(clause.replace('?', '$' + values.length));
  }
  if (filters.status) add('e.status=?', filters.status);
  if (filters.category) add('e.category=?', filters.category);
  if (filters.supplierId) add('e.supplier_id=?', filters.supplierId);
  if (filters.departmentId) add('e.department_id=?', filters.departmentId);
  if (filters.dateFrom) add('e.expense_date>=?::date', filters.dateFrom);
  if (filters.dateTo) add('e.expense_date<=?::date', filters.dateTo);
  if (filters.search) {
    const pattern = '%' + filters.search + '%';
    const searchIndex = values.length + 1;
    values.push(pattern, pattern, pattern);
    where.push('(e.expense_number ILIKE $' + searchIndex + ' OR e.description ILIKE $' + (searchIndex + 1) + ' OR e.reference_number ILIKE $' + (searchIndex + 2) + ')');
  }
  const countResult = await query<{ total: string }>(
    'SELECT count(*)::text AS total FROM hms.expenses e WHERE ' + where.join(' AND '),
    values,
  );
  const limitPosition = values.length + 1;
  const offsetPosition = values.length + 2;
  const result = await query(
    SELECT_EXPENSE + 'WHERE ' + where.join(' AND ') +
    ' ORDER BY e.expense_date DESC,e.id DESC LIMIT $' + limitPosition + ' OFFSET $' + offsetPosition,
    [...values, filters.limit, filters.offset],
  );
  return {
    items: result.rows,
    total: Number(countResult.rows[0]?.total ?? 0),
    limit: filters.limit,
    offset: filters.offset,
  };
}

export async function getExpense(auth: AuthContext, inputId: string) {
  const id = validated(() => normalizeExpenseId(inputId, 'Expense identifier'));
  const result = await query(
    SELECT_EXPENSE + 'WHERE e.organization_id=$1 AND e.id=$2',
    [auth.organizationId, id],
  );
  if (!result.rows[0]) throw new NotFoundError('Expense was not found in this organization.');
  const events = await query(
    "SELECT ev.id,ev.event_type,ev.occurred_at,ev.reason,ev.old_values,ev.new_values,ev.related_expense_id," +
    "COALESCE(NULLIF(s.display_name,''),NULLIF(concat_ws(' ',s.first_name,s.last_name),''),'Staff') AS actor_name " +
    'FROM hms.expense_events ev JOIN hms.app_users u ON u.id=ev.actor_user_id ' +
    'LEFT JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=ev.organization_id ' +
    'WHERE ev.organization_id=$1 AND ev.expense_id=$2 ORDER BY ev.occurred_at DESC,ev.id DESC',
    [auth.organizationId, id],
  );
  return { expense: result.rows[0], history: events.rows };
}

export async function getExpenseAuthorizationScope(auth: AuthContext, inputId: string) {
  const id = validated(() => normalizeExpenseId(inputId, 'Expense identifier'));
  const result = await query<{ facility_id: string | null; department_id: string | null }>(
    'SELECT facility_id,department_id FROM hms.expenses WHERE organization_id=$1 AND id=$2',
    [auth.organizationId, id],
  );
  if (!result.rows[0]) throw new NotFoundError('Expense was not found in this organization.');
  return { facilityId: result.rows[0].facility_id, departmentId: result.rows[0].department_id };
}

export async function getExpenseLookups(auth: AuthContext) {
  const [facilities, departments, suppliers] = await Promise.all([
    query('SELECT id,name FROM hms.facilities WHERE organization_id=$1 AND active ORDER BY name,id', [auth.organizationId]),
    query('SELECT d.id,d.name,d.facility_id,f.name AS facility_name FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id WHERE f.organization_id=$1 AND d.active AND f.active ORDER BY f.name,d.name,d.id', [auth.organizationId]),
    query("SELECT id,name FROM hms.suppliers WHERE organization_id=$1 AND lower(status)='active' ORDER BY name,id", [auth.organizationId]),
  ]);
  return { facilities: facilities.rows, departments: departments.rows, suppliers: suppliers.rows };
}

export async function getExpenseSummary(auth: AuthContext) {
  const byState = await query(
    'SELECT status,currency,count(*)::int AS count,coalesce(sum(amount),0)::numeric(14,2)::text AS total ' +
    'FROM hms.expenses WHERE organization_id=$1 GROUP BY status,currency ORDER BY status,currency',
    [auth.organizationId],
  );
  const totals = await query(
    'SELECT currency,count(*)::int AS count,coalesce(sum(amount),0)::numeric(14,2)::text AS total ' +
    "FROM hms.expenses WHERE organization_id=$1 AND status NOT IN ('cancelled','voided') GROUP BY currency ORDER BY currency",
    [auth.organizationId],
  );
  const counts = await query(
    'SELECT status,count(*)::int AS count FROM hms.expenses WHERE organization_id=$1 GROUP BY status ORDER BY status',
    [auth.organizationId],
  );
  return { totals: totals.rows, counts: counts.rows, byState: byState.rows };
}

export async function updateExpenseDraft(auth: AuthContext, inputId: string, input: unknown) {
  const id = validated(() => normalizeExpenseId(inputId, 'Expense identifier'));
  const patch = validated(() => parseExpenseDraft(input, { partial: true }) as DraftPatch);
  return withExpenseTransaction(auth, async (client, actor) => {
    const current = await loadExpenseForUpdate(client, auth, id);
    if (current.status !== 'draft') throw new ConflictError('Only Expense drafts can be edited.');
    const value = (field: keyof DraftValues, column: keyof ExpenseRecord) =>
      Object.hasOwn(patch, field) ? patch[field] : current[column];
    const candidate = {
      facilityId: value('facilityId', 'facility_id') as string | null,
      departmentId: value('departmentId', 'department_id') as string | null,
      supplierId: value('supplierId', 'supplier_id') as string | null,
    };
    await validateReferences(client, auth.organizationId, candidate);
    const mapping: Array<[keyof DraftValues, string, boolean]> = [
      ['category','category',false],['description','description',false],['amount','amount',false],
      ['currency','currency',false],['expenseDate','expense_date',false],['facilityId','facility_id',false],
      ['departmentId','department_id',false],['supplierId','supplier_id',false],
      ['paymentMethod','payment_method',false],['referenceNumber','reference_number',false],
      ['metadata','metadata',true],
    ];
    const selected = mapping.filter(([key]) => Object.hasOwn(patch, key));
    const args: unknown[] = [auth.organizationId, id];
    const assignments = selected.map(([key, column, json]) => {
      const patchValue = patch[key];
      args.push(json ? JSON.stringify(patchValue) : patchValue);
      return column + '=$' + args.length + (json ? '::jsonb' : '');
    });
    const updated = await client.query(
      'UPDATE hms.expenses SET ' + assignments.join(',') +
      ' WHERE organization_id=$1 AND id=$2 RETURNING *',
      args,
    );
    const expense = asExpense(updated.rows[0] as DbRow);
    const oldValues = snapshot(current);
    const newValues = snapshot(expense);
    await recordExpenseEvent(client, auth, actor, { expenseId: id, eventType: 'updated', oldValues, newValues });
    await writeExpenseAudit(client, auth, { action: 'expense.updated', expenseId: id, oldValues, newValues });
    return expense;
  });
}

async function setWorkflowAction(client: PoolClient, action: string) {
  await client.query("SELECT set_config('hms.expense_action',$1,true)", [action]);
}

async function transition(
  auth: AuthContext,
  inputId: string,
  action: string,
  fields: Record<string, unknown> | ((actor: Actor) => Record<string, unknown>),
  reason?: string,
) {
  const id = validated(() => normalizeExpenseId(inputId, 'Expense identifier'));
  return withExpenseTransaction(auth, async (client, actor) => {
    const current = await loadExpenseForUpdate(client, auth, id);
    const nextStatus = canTransitionExpense(current.status, action);
    if (!nextStatus) throw new ConflictError('This Expense cannot perform the requested action from its current status.');
    const actionFields = typeof fields === 'function' ? fields(actor) : fields;
    await setWorkflowAction(client, action);
    const assignments = ['status=$3','updated_at=now()'];
    const values: unknown[] = [auth.organizationId,id,nextStatus];
    for (const [column,value] of Object.entries(actionFields)) {
      values.push(value);
      assignments.push(column + '=$' + values.length);
    }
    const updated = await client.query(
      'UPDATE hms.expenses SET ' + assignments.join(',') + ' WHERE organization_id=$1 AND id=$2 RETURNING *',
      values,
    );
    const expense = asExpense(updated.rows[0] as DbRow);
    const oldValues = snapshot(current);
    const newValues = snapshot(expense);
    // The history table records what happened (past tense), not the action name: 'submit' → 'submitted'.
    const eventType = EXPENSE_EVENT_FOR_ACTION[action] ?? action;
    if (reason) await recordExpenseEvent(client, auth, actor, { expenseId: id, eventType, reason, oldValues, newValues });
    else await recordExpenseEvent(client, auth, actor, { expenseId: id, eventType, oldValues, newValues });
    await writeExpenseAudit(client, auth, {
      action: 'expense.' + (action === 'void' ? 'voided' : action),
      expenseId: id,
      oldValues,
      newValues,
      reason,
    });
    return expense;
  });
}

/** expense_events.event_type allows past-tense events only (see its check constraint). */
export const EXPENSE_EVENT_FOR_ACTION: Record<string, string> = { submit: 'submitted', approve: 'approved', reject: 'rejected', cancel: 'cancelled', pay: 'paid', void: 'voided', correct: 'corrected' };

export async function submitExpense(auth: AuthContext, id: string) {
  return transition(auth, id, 'submit', (actor) => ({ submitted_by: actor.userId, submitted_at: new Date() }));
}

export async function approveExpense(auth: AuthContext, id: string, allowSelfApproval: boolean) {
  return withExpenseTransaction(auth, async (client, actor) => {
    const current = await loadExpenseForUpdate(client, auth, validated(() => normalizeExpenseId(id, 'Expense identifier')));
    if (current.status !== 'submitted') throw new ConflictError('Only submitted Expenses can be approved.');
    if (current.created_by === actor.userId && !allowSelfApproval) {
      throw new ForbiddenError('Expense creators cannot approve their own records.');
    }
    await setWorkflowAction(client, 'approve');
    const result = await client.query(
      "UPDATE hms.expenses SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2 RETURNING *",
      [auth.organizationId,current.id,actor.userId],
    );
    const expense = asExpense(result.rows[0] as DbRow);
    const oldValues = snapshot(current);
    const newValues = snapshot(expense);
    await recordExpenseEvent(client, auth, actor, { expenseId: current.id, eventType: 'approved', oldValues, newValues });
    await writeExpenseAudit(client, auth, { action: 'expense.approved', expenseId: current.id, oldValues, newValues });
    return expense;
  });
}

export async function rejectExpense(auth: AuthContext, id: string, input: unknown) {
  const reason = validated(() => parseExpenseReason(input, 'Rejection reason'));
  return transition(auth, id, 'reject', (actor) => ({ rejected_by: actor.userId, rejected_at: new Date(), rejection_reason: reason }), reason);
}

export async function cancelExpense(auth: AuthContext, id: string, input: unknown) {
  const reason = validated(() => parseExpenseReason(input, 'Cancellation reason'));
  return transition(auth, id, 'cancel', (actor) => ({ cancelled_by: actor.userId, cancelled_at: new Date(), cancellation_reason: reason }), reason);
}

export async function payExpense(auth: AuthContext, id: string, input: unknown) {
  const payment = validated(() => parseExpensePayment(input));
  return transition(auth, id, 'pay', (actor) => ({
    paid_by: actor.userId,
    paid_at: new Date(),
    paid_via: payment.paymentMethod,
    paid_reference: payment.referenceNumber,
  }));
}

export async function voidExpense(auth: AuthContext, id: string, input: unknown) {
  const reason = validated(() => parseExpenseReason(input, 'Void reason'));
  return transition(auth, id, 'void', (actor) => ({ voided_by: actor.userId, voided_at: new Date(), void_reason: reason }), reason);
}

export async function correctExpense(auth: AuthContext, inputId: string, input: unknown) {
  const correction = validated(() => parseExpenseCorrection(input));
  const id = validated(() => normalizeExpenseId(inputId, 'Expense identifier'));
  return withExpenseTransaction(auth, async (client, actor) => {
    const current = await loadExpenseForUpdate(client, auth, id);
    if (!canTransitionExpense(current.status, 'correct')) {
      throw new ConflictError('Only approved or paid Expenses can be corrected.');
    }
    await validateReferences(client, auth.organizationId, correction);
    await setWorkflowAction(client, 'correct');
    const voided = await client.query(
      "UPDATE hms.expenses SET status='voided',voided_by=$3,voided_at=now(),void_reason=$4 WHERE organization_id=$1 AND id=$2 RETURNING *",
      [auth.organizationId,id,actor.userId,correction.reason],
    );
    const replacementNumber = await nextExpenseNumber(client, auth.organizationId);
    const replacementResult = await client.query(
      INSERT_EXPENSE,
      draftParams(correction, auth.organizationId, actor.userId, replacementNumber, id, correction.reason),
    );
    const replacement = asExpense(replacementResult.rows[0] as DbRow);
    const oldValues = snapshot(current);
    const replacementValues = snapshot(replacement);
    await recordExpenseEvent(client, auth, actor, {
      expenseId: id,
      eventType: 'corrected',
      reason: correction.reason,
      oldValues,
      newValues: { status: 'voided', replacementExpenseId: replacement.id, replacementExpenseNumber: replacement.expense_number },
      relatedExpenseId: replacement.id,
    });
    await recordExpenseEvent(client, auth, actor, {
      expenseId: replacement.id,
      eventType: 'corrected',
      reason: correction.reason,
      oldValues: { correctsExpenseId: id, correctsExpenseNumber: current.expense_number },
      newValues: replacementValues,
      relatedExpenseId: id,
    });
    await writeExpenseAudit(client, auth, {
      action: 'expense.corrected',
      expenseId: id,
      oldValues,
      newValues: { status: 'voided', replacementExpenseId: replacement.id, replacementExpenseNumber: replacement.expense_number },
      reason: correction.reason,
    });
    await writeExpenseAudit(client, auth, {
      action: 'expense.correction_draft.created',
      expenseId: replacement.id,
      newValues: { ...replacementValues, correctsExpenseId: id },
      reason: correction.reason,
    });
    return { original: voided.rows[0], replacement };
  });
}
