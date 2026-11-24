import test from 'node:test';
import assert from 'node:assert/strict';
const c = await import('../src/lib/imaging-catalog.ts');

test('every common study uses a listed modality and body site, and names are unique', () => {
  const modalities = new Set(c.IMAGING_MODALITIES.map((m) => m.code));
  for (const s of c.COMMON_IMAGING_STUDIES) {
    assert.ok(modalities.has(s.modality), s.name);
    assert.ok(c.IMAGING_BODY_SITES.includes(s.bodySite), s.name);
  }
  assert.equal(new Set(c.COMMON_IMAGING_STUDIES.map((s) => s.name)).size, c.COMMON_IMAGING_STUDIES.length);
  assert.equal(c.modalityLabel('xr'), 'X-ray');
  assert.equal(c.modalityLabel('legacy junk'), 'legacy junk');
});
