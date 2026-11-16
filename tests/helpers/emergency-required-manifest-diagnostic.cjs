/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const MANIFEST_NAME = 'required-server-files.json';
const MAX_STACK_LINES = 12;
const MAX_STACK_LENGTH = 2400;

function redactStack(value) {
  return String(value ?? '')
    .replace(/(postgres(?:ql)?:\/\/)[^\s"'<>]+/gi, '$1[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
    .replace(/((?:password|passwd|secret|token)=)[^&\s]+/gi, '$1[redacted]')
    .split(/\r?\n/)
    .slice(0, MAX_STACK_LINES)
    .join('\n')
    .slice(0, MAX_STACK_LENGTH);
}

function resolvePath(value) {
  if (typeof value === 'string' || Buffer.isBuffer(value)) {
    return path.resolve(value.toString());
  }
  if (value instanceof URL && value.protocol === 'file:') {
    return path.resolve(fileURLToPath(value));
  }
  return null;
}

function installRequiredServerFilesDiagnostic({
  enabled = false,
  distDir,
  onDiagnostic = () => {},
  fsModule = fs,
  stackProvider = () => new Error('required-server-files.json access').stack,
} = {}) {
  if (!enabled) return { enabled: false, installed: false, restore() {} };

  let targetPath;
  try {
    targetPath = path.resolve(distDir, MANIFEST_NAME);
  } catch {
    return { enabled: true, installed: false, restore() {} };
  }
  const pathKey = (value) => process.platform === 'win32' ? value.toLowerCase() : value;
  const expectedPath = pathKey(targetPath);
  const originalReadFileSync = fsModule.readFileSync;
  if (typeof originalReadFileSync !== 'function') {
    return { enabled: true, installed: false, restore() {} };
  }

  function readFileSyncWithManifestDiagnostic(file, ...args) {
    let requestedPath;
    try { requestedPath = resolvePath(file); } catch { requestedPath = null; }
    if (!requestedPath || pathKey(requestedPath) !== expectedPath) {
      return originalReadFileSync.call(this, file, ...args);
    }

    try {
      return originalReadFileSync.call(this, file, ...args);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        try {
          onDiagnostic({
            operation: 'fs.readFileSync',
            path: targetPath,
            errorCode: 'ENOENT',
            capturedAt: new Date().toISOString(),
            stack: redactStack(stackProvider()),
          });
        } catch { /* Diagnostics must never replace the original filesystem error. */ }
      }
      throw error;
    }
  }

  try {
    fsModule.readFileSync = readFileSyncWithManifestDiagnostic;
  } catch {
    return { enabled: true, installed: false, restore() {} };
  }
  if (fsModule.readFileSync !== readFileSyncWithManifestDiagnostic) {
    return { enabled: true, installed: false, restore() {} };
  }

  return {
    enabled: true,
    installed: true,
    targetPath,
    restore() {
      if (fsModule.readFileSync === readFileSyncWithManifestDiagnostic) {
        fsModule.readFileSync = originalReadFileSync;
      }
    },
  };
}

module.exports = {
  installRequiredServerFilesDiagnostic,
  redactStack,
};
