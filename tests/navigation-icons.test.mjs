// Design 4a fix 1: every sidebar / Apps item has its own icon, and every icon exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('sidebar and Apps icons are unique and defined', () => {
  const nav = fs.readFileSync('src/components/shell/navigation-config.ts', 'utf8');
  const icons = fs.readFileSync('src/components/ui/icon.tsx', 'utf8');
  const used = [...nav.matchAll(/icon: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 50);
  const repeated = used.filter((icon, i) => used.indexOf(icon) !== i);
  assert.deepEqual(repeated, [], `repeated icons: ${repeated.join(', ')}`);
  for (const icon of used) assert.match(icons, new RegExp(`^[ ]+'?${icon}'?: <`, 'm'), `icon "${icon}" is not drawn in icon.tsx`);
});
