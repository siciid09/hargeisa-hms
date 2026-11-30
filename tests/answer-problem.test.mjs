// lib/answer-problem.ts: hand test 2026-11-30, check-in said only "The patient could not be checked
// in." when the server answered with a web page (404) instead of data.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { connectionProblem, readAnswer } = await import('../src/lib/answer-problem.ts');
const FALLBACK = 'The patient could not be checked in.';
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const page = (status) => new Response('<!DOCTYPE html><html></html>', { status, headers: { 'content-type': 'text/html' } });

test('our own refusal is shown exactly as the server wrote it', async () => {
  const message = 'This patient is already in the queue (ticket R-014).';
  await assert.rejects(readAnswer(json(409, { success: false, error: { message } }), FALLBACK), { message });
});

test('a web page instead of data says what failed and why', async () => {
  await assert.rejects(readAnswer(page(404), FALLBACK), /^Error: The patient could not be checked in\. The server does not know this action/);
  await assert.rejects(readAnswer(page(500), FALLBACK), /error 500/);
  await assert.rejects(readAnswer(page(503), FALLBACK), /restarting or too busy/);
  await assert.rejects(readAnswer(page(401), FALLBACK), /Sign in again/);
});

test('JSON without a usable message or data still gives a reason', async () => {
  await assert.rejects(readAnswer(json(500, null), FALLBACK), /error 500/);
  await assert.rejects(readAnswer(json(401, { success: false, error: { message: 'x' } }), FALLBACK), { message: 'Your session has expired. Sign in again.' });
});

test('a good answer returns its data', async () => {
  assert.deepEqual(await readAnswer(json(201, { success: true, data: { id: 'a' } }), FALLBACK), { id: 'a' });
});

test('no connection warns that it may be saved; an aborted request stays an abort', () => {
  assert.match(connectionProblem(new TypeError('Failed to fetch'), FALLBACK).message, /No answer from the server.*may already be saved/);
  const abort = new DOMException('stop', 'AbortError');
  assert.equal(connectionProblem(abort, FALLBACK), abort);
});
