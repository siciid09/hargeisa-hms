import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const count = (value, pattern) => [...value.matchAll(pattern)].length;

test('hospital route shell renders one frame, topbar, breadcrumb and route child', () => {
  const shell = read('src/components/shell/hospital-shell.tsx');
  const routeLayout = read('src/app/(hospital)/layout.tsx');
  const rootLayout = read('src/app/layout.tsx');
  const dashboardPage = read('src/app/(hospital)/dashboard/page.tsx');

  assert.equal(count(shell, /<div className="hospital-frame">/g), 1);
  assert.equal(count(shell, /<aside id="hospital-sidebar"/g), 1);
  assert.equal(count(shell, /<header className="hospital-topbar">/g), 1);
  assert.equal(count(shell, /<nav className="hospital-breadcrumb"/g), 1);
  // 2026-11-24 G10: the connection banner sits just above the page.
  assert.equal(count(shell, /<div className="hospital-content">\s*<ConnectionBanner \/>\s*<div className="hms-page-container">\{children\}<\/div>\s*<\/div>/g), 1);
  assert.equal(count(routeLayout, /<HospitalShell>\{children\}<\/HospitalShell>/g), 1);
  assert.equal(count(rootLayout, /\{children\}/g), 1);
  assert.equal(count(dashboardPage, /<ManagementDashboard\s*\/>/g), 1);
});

test('responsive shell retains compact desktop, internal nav scrolling and modal mobile drawer', () => {
  const shell = read('src/components/shell/hospital-shell.tsx');
  const styles = read('src/app/hospital-shell.css');

  assert.match(styles, /--hospital-sidebar-width:\s*260px/);
  assert.match(styles, /--hospital-sidebar-width:\s*72px/);
  assert.match(styles, /height:\s*100dvh/);
  assert.match(styles, /overflow-y:\s*auto/);
  assert.match(styles, /@media\s*\(max-width:\s*850px\)/);
  assert.match(styles, /width:\s*min\(320px,\s*84vw\)/);
  assert.match(shell, /aria-label="Open navigation"[\s\S]*aria-controls="hospital-sidebar"/);
  assert.match(shell, /aria-modal=\{mobileOpen/);
  assert.match(shell, /document\.body\.style\.overflow = 'hidden'/);
  assert.match(shell, /event\.key === 'Escape'/);
  assert.match(shell, /event\.key !== 'Tab'/);
});
