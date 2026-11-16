'use strict';
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function normalizeFile(file) {
  if (Buffer.isBuffer(file)) file = file.toString();
  if (file instanceof URL && file.protocol === 'file:') {
    return path.resolve(require('node:url').fileURLToPath(file));
  }
  return typeof file === 'string' ? path.resolve(file) : null;
}

function installEmergencyNextTypeConfigIsolation({
  enabled = false,
  projectDir,
  distDir,
  config,
  fsModule = fs,
} = {}) {
  if (!enabled) {
    return { enabled: false, dispose() {} };
  }
  if (typeof projectDir !== 'string' || !projectDir || typeof distDir !== 'string' || !distDir) {
    throw new TypeError('Emergency Next type-config isolation requires projectDir and distDir.');
  }
  if (!config || typeof config !== 'object') {
    throw new TypeError('Emergency Next type-config isolation requires the resolved Next config object.');
  }

  const root = path.resolve(projectDir);
  const isolatedDistDir = path.resolve(distDir);
  const relativeDistDir = path.relative(root, isolatedDistDir);
  if (!relativeDistDir || relativeDistDir === '..' || relativeDistDir.startsWith('..' + path.sep)
    || path.isAbsolute(relativeDistDir)) {
    throw new Error('Emergency Next type-config isolation requires a distDir inside the project.');
  }

  const workerSuffix = `${process.pid}-${randomUUID()}`;
  const workerTsconfigPath = path.join(root, `.next-emergency-worker-tsconfig-${workerSuffix}.json`);
  const isolatedNextEnvPath = path.join(root, `next-env.emergency-isolated-${workerSuffix}.d.ts`);
  const rootNextEnvPath = path.join(root, 'next-env.d.ts');
  const isolatedGeneratedTypesInclude = `${relativeDistDir.split(path.sep).join('/')}/types/**/*.ts`;
  const isolatedDistDirRoot = path.dirname(isolatedDistDir);
  const relativeDistDirRoot = path.relative(root, isolatedDistDirRoot);
  if (!relativeDistDirRoot || relativeDistDirRoot === '..' || relativeDistDirRoot.startsWith('..' + path.sep)
    || path.isAbsolute(relativeDistDirRoot)) {
    throw new Error('Emergency Next type-config isolation requires the distDir root inside the project.');
  }
  const isolatedRootGeneratedTypesInclude = `${relativeDistDirRoot.split(path.sep).join('/')}/types/**/*.ts`;
  const nextTypesRelativeInclude = [
    '**/*.mts',
    '**/*.ts',
    '**/*.tsx',
  ];
  const workerTsconfig = {
    extends: './tsconfig.json',
    include: [
      path.basename(isolatedNextEnvPath),
      isolatedRootGeneratedTypesInclude,
      isolatedGeneratedTypesInclude,
      ...nextTypesRelativeInclude,
    ],
    exclude: ['node_modules', '.next/**', 'next-env.d.ts'],
  };

  fsModule.writeFileSync(workerTsconfigPath, JSON.stringify(workerTsconfig, null, 2) + '\n');

  const hadTypescriptProperty = Object.prototype.hasOwnProperty.call(config, 'typescript');
  const originalTypescript = config.typescript;
  const restoreTypescript = () => {
    if (hadTypescriptProperty) config.typescript = originalTypescript;
    else delete config.typescript;
  };
  config.typescript = {
    ...(originalTypescript && typeof originalTypescript === 'object' ? originalTypescript : {}),
    tsconfigPath: path.relative(root, workerTsconfigPath),
  };

  const originalWriteFile = fsModule.promises?.writeFile;
  if (typeof originalWriteFile !== 'function') {
    restoreTypescript();
    throw new TypeError('fs.promises.writeFile is unavailable for Emergency Next type-config isolation.');
  }
  const rootNextEnvResolved = path.resolve(rootNextEnvPath).toLowerCase();
  const idleWaiters = [];
  const writeFailures = [];
  let activeNextEnvWrites = 0;
  function settleWrite(error) {
    if (error) writeFailures.push(String(error?.code || 'ERROR').slice(0, 64));
    activeNextEnvWrites = Math.max(0, activeNextEnvWrites - 1);
    if (activeNextEnvWrites === 0) {
      for (const resolve of idleWaiters.splice(0)) resolve();
    }
  }
  const writeFile = function isolatedNextEnvWrite(file, ...args) {
    const destination = normalizeFile(file);
    if (destination?.toLowerCase() === rootNextEnvResolved) {
      let result;
      try {
        result = Reflect.apply(originalWriteFile, this, [isolatedNextEnvPath, ...args]);
      } catch (error) {
        writeFailures.push(String(error?.code || 'ERROR').slice(0, 64));
        throw error;
      }
      activeNextEnvWrites += 1;
      Promise.resolve(result).then(() => settleWrite(null), settleWrite);
      return result;
    }
    return Reflect.apply(originalWriteFile, this, [file, ...args]);
  };
  fsModule.promises.writeFile = writeFile;

  let disposed = false;
  return {
    enabled: true,
    workerTsconfigPath,
    isolatedNextEnvPath,
    snapshot() {
      return {
        enabled: true,
        workerTsconfigPath,
        isolatedNextEnvPath,
        rootNextEnvRedirected: true,
        rootTsconfigRedirected: true,
        activeNextEnvWrites,
        nextEnvWriteFailures: writeFailures.length,
      };
    },
    waitForIdle() {
      if (activeNextEnvWrites === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
    assertNoWriteFailures() {
      if (writeFailures.length) {
        throw new Error(`Emergency isolated next-env write failed (${writeFailures.length} failure(s)).`);
      }
      return this.snapshot();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (fsModule.promises.writeFile === writeFile) fsModule.promises.writeFile = originalWriteFile;
      restoreTypescript();
      for (const file of [workerTsconfigPath, isolatedNextEnvPath]) {
        if (fsModule.existsSync(file)) fsModule.unlinkSync(file);
      }
    },
  };
}

module.exports = { installEmergencyNextTypeConfigIsolation };
