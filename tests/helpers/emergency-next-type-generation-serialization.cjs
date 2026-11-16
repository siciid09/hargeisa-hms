'use strict';
/* eslint-disable @typescript-eslint/no-require-imports */

const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const INSTALLATION_SYMBOL = Symbol.for('hms.emergency.next-type-generation-serialization');
const NEXT_AGGREGATED_LISTENER = /[\\/]next[\\/]dist[\\/]server[\\/]lib[\\/]router-utils[\\/]setup-dev-bundler\.js:\d+:\d+/i;
const TARGET_FILE_NAMES = ['routes.d.ts', 'validator.ts'];

function normalizeFile(file) {
  if (Buffer.isBuffer(file)) file = file.toString();
  if (file instanceof URL && file.protocol === 'file:') {
    file = require('node:url').fileURLToPath(file);
  }
  if (typeof file !== 'string') return null;
  return path.normalize(path.resolve(file));
}

function errorDetails(error) {
  return {
    code: typeof error?.code === 'string' ? error.code.slice(0, 64) : 'ERROR',
    message: String(error?.message || 'Type-generation write failed')
      .replace(/(postgres(?:ql)?:\/\/)[^\s"'<>]+/gi, '$1[redacted]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
      .replace(/((?:password|passwd|secret|token)=)[^&\s]+/gi, '$1[redacted]')
      .slice(0, 300),
  };
}

function installEmergencyNextTypeGenerationSerialization({
  enabled = false,
  distDir,
  emitterClass = EventEmitter,
  fsModule = fs,
  registrationStack = () => new Error().stack || '',
} = {}) {
  if (!enabled) {
    return {
      enabled: false,
      snapshot: () => ({ enabled: false, complete: false }),
      waitForIdle: async () => ({ enabled: false, complete: false }),
      waitForGenerationComplete: async () => {
        throw new Error('Emergency Next type-generation serialization is disabled.');
      },
      assertNoWriteFailures: () => ({ enabled: false, complete: false }),
      dispose() {},
    };
  }

  if (typeof distDir !== 'string' || !distDir) {
    throw new TypeError('An exact isolated Next distDir is required for type-generation serialization.');
  }
  const prototype = emitterClass?.prototype;
  if (!prototype || typeof prototype.on !== 'function') {
    throw new TypeError('An EventEmitter-compatible prototype is required.');
  }
  if (prototype[INSTALLATION_SYMBOL]) {
    throw new Error('Emergency Next type-generation serialization is already installed in this worker.');
  }

  const root = path.resolve(distDir);
  const targetPaths = new Map(TARGET_FILE_NAMES.map((name) => [
    path.resolve(root, 'types', name).toLowerCase(),
    name,
  ]));
  const originalOn = prototype.on;
  const originalWriteFile = fsModule.promises?.writeFile;
  if (typeof originalWriteFile !== 'function') {
    throw new TypeError('fs.promises.writeFile is unavailable for the isolated worker.');
  }

  const queuedCalls = [];
  const idleWaiters = [];
  const writeFailures = [];
  const callbackFailures = [];
  const writes = new Map(TARGET_FILE_NAMES.map((name) => [name, {
    started: 0,
    completed: 0,
    active: 0,
    maxConcurrent: 0,
  }]));
  let activeCallback = false;
  let callbackRegistrations = 0;
  let callbacksStarted = 0;
  let callbacksCompleted = 0;
  let callbacksFailed = 0;
  let disposed = false;

  function hasPendingWork() {
    return activeCallback || queuedCalls.length > 0
      || [...writes.values()].some((entry) => entry.active > 0);
  }

  function snapshot() {
    return {
      enabled: true,
      complete: !hasPendingWork() && callbackRegistrations > 0 && callbacksCompleted > 0
        && !writeFailures.length && !callbackFailures.length,
      callbackRegistrations,
      callbacksStarted,
      callbacksCompleted,
      callbacksFailed,
      callbackFailures: callbackFailures.map((failure) => ({ ...failure })),
      activeCallbacks: activeCallback ? 1 : 0,
      queuedCallbacks: queuedCalls.length,
      activeWrites: [...writes.values()].reduce((count, entry) => count + entry.active, 0),
      files: TARGET_FILE_NAMES.map((name) => ({
        name,
        writesStarted: writes.get(name).started,
        writesCompleted: writes.get(name).completed,
        activeWrites: writes.get(name).active,
        maxConcurrentWrites: writes.get(name).maxConcurrent,
        failures: writeFailures.filter((failure) => failure.file === name).length,
      })),
      writeFailures: writeFailures.map(({ file, ...failure }) => ({ file, ...failure })),
    };
  }

  function notifyIdle() {
    if (hasPendingWork()) return;
    for (const resolve of idleWaiters.splice(0)) resolve(snapshot());
  }

  function drainCallbacks() {
    if (activeCallback || queuedCalls.length === 0) {
      notifyIdle();
      return;
    }
    const item = queuedCalls.shift();
    activeCallback = true;
    callbacksStarted += 1;
    let returned;
    try {
      returned = Reflect.apply(item.listener, item.thisArg, item.args);
    } catch (error) {
      callbacksFailed += 1;
      callbackFailures.push(errorDetails(error));
      activeCallback = false;
      item.reject(error);
      drainCallbacks();
      return;
    }
    Promise.resolve(returned).then(
      (value) => {
        callbacksCompleted += 1;
        activeCallback = false;
        item.resolve(value);
        drainCallbacks();
      },
      (error) => {
        callbacksFailed += 1;
        callbackFailures.push(errorDetails(error));
        activeCallback = false;
        item.reject(error);
        drainCallbacks();
      },
    );
  }

  function serializedAggregatedListener(listener) {
    return function serializedNextAggregatedCallback(...args) {
      let resolve;
      let reject;
      const result = new Promise((accept, decline) => {
        resolve = accept;
        reject = decline;
      });
      // EventEmitter ignores listener return values. Attach a handling branch
      // for ignored rejections while preserving the original returned promise.
      result.catch(() => {});
      queuedCalls.push({ listener, thisArg: this, args, resolve, reject });
      drainCallbacks();
      return result;
    };
  }

  function on(eventName, listener) {
    if (eventName === 'aggregated' && typeof listener === 'function'
      && NEXT_AGGREGATED_LISTENER.test(String(registrationStack()))) {
      callbackRegistrations += 1;
      listener = serializedAggregatedListener(listener);
    }
    return Reflect.apply(originalOn, this, [eventName, listener]);
  }

  function writeFile(file, ...args) {
    const destination = normalizeFile(file);
    const name = destination ? targetPaths.get(destination.toLowerCase()) : undefined;
    if (!name || !destination.startsWith(root + path.sep)) {
      return Reflect.apply(originalWriteFile, this, [file, ...args]);
    }
    const entry = writes.get(name);
    entry.started += 1;
    entry.active += 1;
    entry.maxConcurrent = Math.max(entry.maxConcurrent, entry.active);
    const settle = (error) => {
      entry.active = Math.max(0, entry.active - 1);
      if (error) writeFailures.push({ file: name, ...errorDetails(error) });
      else entry.completed += 1;
      notifyIdle();
    };
    let result;
    try {
      result = Reflect.apply(originalWriteFile, this, [file, ...args]);
    } catch (error) {
      settle(error);
      throw error;
    }
    Promise.resolve(result).then(() => settle(null), settle);
    return result;
  }

  function failureError(prefix) {
    if (writeFailures.length) {
      return new AggregateError(
        writeFailures.map((failure) => Object.assign(new Error(failure.message), { code: failure.code })),
        prefix + ': ' + writeFailures.map((failure) => failure.file + ' ' + failure.code).join(', '),
      );
    }
    return new Error(prefix);
  }

  function waitForIdle() {
    if (!hasPendingWork()) return Promise.resolve(snapshot());
    return new Promise((resolve) => idleWaiters.push(resolve));
  }

  async function waitForGenerationComplete() {
    await waitForIdle();
    const state = snapshot();
    if (writeFailures.length) throw failureError('Emergency Next generated type writes failed');
    if (callbackFailures.length) {
      throw new AggregateError(
        callbackFailures.map((failure) => Object.assign(new Error(failure.message), { code: failure.code })),
        'Emergency Next type-generation callback failed.',
      );
    }
    const hasCompletedPair = state.files.every((file) => file.writesCompleted > 0);
    if (!state.callbackRegistrations || !state.callbacksCompleted || !hasCompletedPair || !state.complete) {
      throw new Error('Emergency Next type generation did not complete a serialized routes.d.ts and validator.ts batch.');
    }
    return state;
  }

  function assertNoWriteFailures() {
    if (writeFailures.length) {
      throw failureError('Emergency Next generated type writes failed');
    }
    if (callbackFailures.length) {
      throw new AggregateError(
        callbackFailures.map((failure) => Object.assign(new Error(failure.message), { code: failure.code })),
        'Emergency Next type-generation callback failed.',
      );
    }
    return snapshot();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (prototype.on === on) prototype.on = originalOn;
    if (fsModule.promises.writeFile === writeFile) fsModule.promises.writeFile = originalWriteFile;
    if (prototype[INSTALLATION_SYMBOL] === installation) delete prototype[INSTALLATION_SYMBOL];
  }

  const installation = {
    enabled: true,
    snapshot,
    waitForIdle,
    waitForGenerationComplete,
    assertNoWriteFailures,
    dispose,
  };
  Object.defineProperty(prototype, INSTALLATION_SYMBOL, { value: installation, configurable: true });
  prototype.on = on;
  fsModule.promises.writeFile = writeFile;

  return installation;
}

module.exports = { installEmergencyNextTypeGenerationSerialization };
