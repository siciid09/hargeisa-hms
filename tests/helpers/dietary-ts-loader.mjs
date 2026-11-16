import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve as resolveAliases, load as loadTypeScript } from './ts-alias-loader.mjs';

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.(?:ts|tsx|mjs|js)$/.test(specifier)) {
    const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    const candidate = [`${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`].find(existsSync);
    if (candidate) return { url: pathToFileURL(candidate).href, shortCircuit: true };
  }
  return resolveAliases(specifier, context, nextResolve);
}

export async function load(url, context, nextLoad) {
  return loadTypeScript(url, context, nextLoad);
}
