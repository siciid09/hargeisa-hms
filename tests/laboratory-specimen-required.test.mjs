import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  getLaboratoryOrderRegressionState,
  resetLaboratoryOrderRegressionDb,
} from './helpers/laboratory-order-regression-db.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRootUrl = pathToFileURL(path.join(repoRoot, 'src')).href;
const testDatabaseUrl = pathToFileURL(path.join(repoRoot, 'tests/helpers/laboratory-order-regression-db.mjs')).href;
const require = createRequire(import.meta.url);
const ts = require('typescript');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/database' || specifier === '@/modules/audit/audit.writer') {
      return { url: testDatabaseUrl, shortCircuit: true };
    }

    let target = null;
    if (specifier.startsWith('@/')) target = path.resolve(repoRoot, 'src', specifier.slice(2));
    else if (specifier.startsWith('.') && context.parentURL?.includes('/src/')) {
      target = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    }
    if (target) {
      if (path.extname(target) && require('node:fs').existsSync(target)) {
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
      for (const extension of ['.ts', '.tsx', '.js', '.mjs']) {
        if (require('node:fs').existsSync(target + extension)) {
          return { url: pathToFileURL(target + extension).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(srcRootUrl) && /\.tsx?$/.test(new URL(url).pathname)) {
      return {
        format: 'module',
        source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { fieldText } = await import('../src/components/modules/laboratory/laboratory-api.ts');
const { createLabOrderService, getLabOrderService, updateLabOrderService } = await import('../src/modules/lab-orders/lab-order.service.ts');
const uiSource = readFileSync('src/components/modules/laboratory/laboratory-orders.tsx', 'utf8');

test('Laboratory draft specimen-required value survives create, load, and draft update for a Blood test', async () => {
  resetLaboratoryOrderRegressionDb();
  const state = getLaboratoryOrderRegressionState();
  assert.equal(state.test.specimen_type, 'Blood');

  assert.match(uiSource, /testIds:\s*tests\.map\(\(test\) => test\.id\), specimenRequired, instructions/);
  assert.match(uiSource, /JSON\.stringify\(\{ instructions: instructions\.trim\(\) \|\| null, specimenRequired: requiresSpecimen \}\)/);
  assert.match(uiSource, /fieldText\(detail, 'specimenRequired', 'specimen_required'\) === 'true'/);

  const created = await createLabOrderService('a0000000-0000-4000-8000-000000000001', {
    serviceRequestId: 'ac000000-0000-4000-8000-000000000001',
    patientId: 'a2000000-0000-4000-8000-000000000001',
    testIds: ['ab000000-0000-4000-8000-000000000001'],
    specimenRequired: true,
  }, 'auth-user-1');

  assert.equal(state.orders.get('order-1').specimen_required, true);
  assert.equal(created.specimenRequired, true);
  assert.equal(state.items[0].specimen_type_snapshot, 'Blood');

  const submittedAt = new Date('2026-10-07T18:54:09.500Z');
  const completedAt = new Date('2026-10-08T17:41:18.345Z');
  Object.assign(state.orders.get('order-1'), { submitted_at: submittedAt, completed_at: completedAt, cancelled_at: null });
  const loaded = await getLabOrderService('a0000000-0000-4000-8000-000000000001', 'order-1');
  assert.equal(loaded.specimenRequired, true);
  assert.equal(loaded.submittedAt, submittedAt.toISOString());
  assert.equal(loaded.completedAt, completedAt.toISOString());
  assert.equal(loaded.cancelledAt, null);
  assert.match(uiSource, /fieldText\(detail, 'completedAt', 'completed_at'\) \|\| fieldText\(detail, 'cancelledAt', 'cancelled_at'\)/);

  const updated = await updateLabOrderService('a0000000-0000-4000-8000-000000000001', 'order-1', { specimenRequired: true });
  assert.equal(state.orders.get('order-1').specimen_required, true);
  assert.equal(updated.specimenRequired, true);

  const cancelledAt = new Date('2026-10-09T10:15:00.000Z');
  Object.assign(state.orders.get('order-1'), { completed_at: null, cancelled_at: cancelledAt });
  const cancelled = await getLabOrderService('a0000000-0000-4000-8000-000000000001', 'order-1');
  assert.equal(cancelled.completedAt, null);
  assert.equal(cancelled.cancelledAt, cancelledAt.toISOString());
});

test('Laboratory text conversion preserves boolean values for detail labels and draft checkbox state', () => {
  assert.equal(fieldText({ specimenRequired: true }, 'specimenRequired', 'specimen_required'), 'true');
  assert.equal(fieldText({ specimen_required: false }, 'specimenRequired', 'specimen_required'), 'false');
});
