// Unit tests for the real document-storage helpers (no network): content-type sniffing.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/document-storage.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { sniffDocumentType, ALLOWED_DOCUMENT_TYPES, MAX_DOCUMENT_BYTES } = await import('../src/lib/document-storage.ts');
const bytes = (...b) => new Uint8Array([...b, 0, 0, 0, 0]);

test('recognises PDF, JPEG and PNG by content, not by name', () => {
  assert.equal(sniffDocumentType(new TextEncoder().encode('%PDF-1.7\n')), 'application/pdf');
  assert.equal(sniffDocumentType(bytes(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg');
  assert.equal(sniffDocumentType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), 'image/png');
});

test('rejects anything else, including disguised executables and HTML', () => {
  for (const sample of [new TextEncoder().encode('MZ\x90\x00'), new TextEncoder().encode('<html><script>'), new TextEncoder().encode('%PDF'), bytes(0x47, 0x49, 0x46, 0x38), new Uint8Array()]) {
    assert.equal(sniffDocumentType(sample), null);
  }
});

test('limits match the private bucket: PDF/JPEG/PNG, 20 MB', () => {
  assert.deepEqual(Object.keys(ALLOWED_DOCUMENT_TYPES).sort(), ['application/pdf', 'image/jpeg', 'image/png']);
  assert.equal(MAX_DOCUMENT_BYTES, 20 * 1024 * 1024);
});
