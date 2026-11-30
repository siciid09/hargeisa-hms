#!/usr/bin/env node
// Does the running server know every API route in the code? (2026-11-30: a dev server had lost 29
// routes, so check-in answered "page not found". Restarting it brought them back.)
//   npm run check:routes            all routes
//   npm run check:routes -- actions only routes whose path contains "actions"
// Sends OPTIONS only: no handler runs, nothing is read or changed. Exit code 1 when any is missing.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name === 'route.ts' ? [path.relative(app, dir).replaceAll('\\', '/')] : []);
const filter = process.argv[2] ?? '';
const routes = walk(path.join(app, 'api', 'v1')).filter((r) => r.includes(filter));
const missing = [];
const queue = [...routes];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let route = queue.pop(); route; route = queue.pop()) {
    const url = `${base}/${route.replace(/\[[^\]]+\]/g, '00000000-0000-4000-8000-000000000000')}`;
    try { if ((await fetch(url, { method: 'OPTIONS' })).status === 404) missing.push(route); } catch (error) { missing.push(`${route} (no answer: ${error.message})`); }
  }
}));
console.log(`${routes.length} API routes checked on ${base}: ${missing.length ? `${missing.length} MISSING. Restart the server.` : 'all known.'}`);
for (const route of missing.sort()) console.log(`  ${route}`);
process.exitCode = missing.length || !routes.length ? 1 : 0;
