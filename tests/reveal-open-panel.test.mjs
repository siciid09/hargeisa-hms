// Owner feedback 2026-11-18: opening a patient on Nursing showed the record below the list
// with no scroll, so it "looked like nothing happened". Opened detail panels now scroll into
// view when off-screen, flash a highlight and take focus on their heading.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/reveal-open-panel.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

globalThis.window = { innerHeight: 800, matchMedia: () => ({ matches: false }), setTimeout: (fn) => { fn(); return 1; }, clearTimeout: () => {} };
const { revealPanel } = await import('../src/components/ui/use-reveal.tsx');

function fakePanel(top) {
  const log = [];
  const heading = { attrs: {}, hasAttribute(n) { return n in this.attrs; }, setAttribute(n, v) { this.attrs[n] = v; }, focus(o) { log.push(['focus', o]); } };
  return { log, heading, offsetWidth: 1,
    getBoundingClientRect: () => ({ top }),
    scrollIntoView: (o) => log.push(['scroll', o]),
    classList: { add: (c) => log.push(['add', c]), remove: (c) => log.push(['remove', c]) },
    querySelector: () => heading };
}

test('off-screen panel is scrolled to, highlighted and its heading focused', () => {
  const el = fakePanel(1400);
  revealPanel(el);
  assert.deepEqual(el.log.find((x) => x[0] === 'scroll')?.[1], { behavior: 'smooth', block: 'start' });
  assert.ok(el.log.some((x) => x[0] === 'add' && x[1] === 'reveal-highlight'));
  assert.equal(el.heading.attrs.tabindex, '-1');
  assert.deepEqual(el.log.find((x) => x[0] === 'focus')?.[1], { preventScroll: true });
});

test('a panel already in view is not scrolled (no jump), but still highlighted', () => {
  const el = fakePanel(120);
  revealPanel(el);
  assert.ok(!el.log.some((x) => x[0] === 'scroll'));
  assert.ok(el.log.some((x) => x[0] === 'add'));
});

test('every in-page detail panel uses the reveal marker', async () => {
  const files = ['nursing/nursing-workspace', 'care-plans-workspace', 'clinical-handovers-workspace', 'housekeeping/housekeeping-workspace', 'incidents-workspace',
    'maternity-workspace', 'patient-transfers-workspace', 'procedures-workspace', 'referrals-workspace', 'hospital-locations-management', 'pharmacy-workspace',
    'queue-management-workspace', 'icu/icu-workspace', 'equipment-maintenance/equipment-workspace', 'suppliers/suppliers-workspace', 'procurement/procurement-workspace', 'billing/billing-workspace'];
  for (const f of files) assert.match(await readFile(`src/components/modules/${f}.tsx`, 'utf8'), /<RevealMarker openKey=\{/, f);
});
