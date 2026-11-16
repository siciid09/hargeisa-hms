import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'next/server') {
    return { url: pathToFileURL(require.resolve('next/server.js')).href, shortCircuit: true };
  }
  if (!specifier.startsWith('@/')) return nextResolve(specifier, context);
  const base = path.resolve(process.cwd(), 'src', specifier.slice(2));
  const candidate = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, path.join(base, 'index.ts')].find(existsSync);
  if (!candidate) throw new Error(`Could not resolve HMS test alias '${specifier}'.`);
  return { url: pathToFileURL(candidate).href, shortCircuit: true };
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith('file:') || !/\.tsx?$/.test(new URL(url).pathname)) return nextLoad(url, context);
  const source = await readFile(new URL(url), 'utf8');
  const transformed = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      verbatimModuleSyntax: false,
    },
    fileName: new URL(url).pathname,
  }).outputText;
  return { format: 'module', source: transformed, shortCircuit: true };
}
