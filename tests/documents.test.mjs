// Patient document tests (no database, no storage): content sniffing, size/type limits,
// storage path, checksum, storage clean-up when the DB write fails, signed-URL access audit,
// retraction (never delete), permissions.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/documents.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const DOC = 'c9000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-18T10:00:00.000Z');
const auth = { userId: 'auth-me', organizationId: ORG };
const PDF = new TextEncoder().encode('%PDF-1.4\n%TEST\n');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

const state = { uploads: [], removed: [], signed: [], audits: [], recorded: [], failInsert: false, doc: null, permissions: [] };
const docRow = (over = {}) => ({ id: DOC, organization_id: ORG, patient_id: PATIENT, encounter_id: null, document_type: 'lab_report', title: 'TEST- CBC', storage_bucket: 'patient-documents',
  storage_path: `${ORG}/${PATIENT}/${DOC}.pdf`, mime_type: 'application/pdf', file_size: 15, checksum: 'x', status: 'active', uploaded_by_user_id: 'u1', uploaded_at: NOW, metadata: {}, ...over });
const db = {
  async query(text, values) {
    if (/FROM hms\.patients WHERE id/.test(text)) return { rowCount: values[1] === ORG ? 1 : 0, rows: [{}] };
    if (/FROM hms\.app_users u JOIN hms\.staff s/.test(text)) return { rows: [{ id: 'u1' }] };
    if (/INSERT INTO hms\.documents/.test(text)) { if (state.failInsert) throw new Error('insert failed'); return { rows: [docRow({ id: values[0], storage_path: values[7], mime_type: values[8], file_size: values[9], checksum: values[10], metadata: JSON.parse(values[13]) })] }; }
    if (/SELECT \* FROM hms\.documents WHERE id = \$1 AND organization_id = \$2 FOR UPDATE/.test(text)) return { rows: state.doc ? [state.doc] : [] };
    if (/UPDATE hms\.documents SET status = 'entered_in_error'/.test(text)) return { rows: [{ ...state.doc, status: 'entered_in_error', metadata: JSON.parse(values[1]) }] };
    if (/SELECT \* FROM hms\.documents WHERE id = \$1 AND organization_id = \$2/.test(text)) return { rows: state.doc && values[1] === ORG ? [state.doc] : [] };
    throw new Error(`unexpected SQL: ${text.slice(0, 80)}`);
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => db.query(t, v), transaction: async (fn) => fn(db) } });
mock.module(sourceUrl('src/lib/document-storage.ts'), {
  namedExports: {
    DOCUMENT_BUCKET: 'patient-documents', MAX_DOCUMENT_BYTES: 20 * 1024 * 1024, SIGNED_URL_SECONDS: 120,
    ALLOWED_DOCUMENT_TYPES: { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' },
    sniffDocumentType: (bytes) => (bytes[0] === 0x25 && bytes[1] === 0x50 ? 'application/pdf' : bytes[0] === 0x89 ? 'image/png' : null),
    uploadDocumentObject: async (p, bytes, type) => { state.uploads.push({ p, size: bytes.length, type }); },
    removeDocumentObject: async (p) => { state.removed.push(p); },
    signDocumentUrl: async (p, name) => { state.signed.push({ p, name }); return `https://storage.test/${p}?token=t&download=${name}`; },
  },
});
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); }, recordAuditEvent: async (e) => { state.recorded.push(e); }, resolveActorStaffId: async () => 's1' },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: { requirePermission: async (_r, code) => { state.permissions.push(code); return auth; }, requireAnyPermission: async () => auth, checkPermission: async () => ({ allowed: true }) },
});
const documents = await import('../src/modules/documents/documents.ts');
const reset = () => Object.assign(state, { uploads: [], removed: [], signed: [], audits: [], recorded: [], failInsert: false, doc: docRow(), permissions: [] });
const form = (bytes, name, fields = {}) => { const f = new FormData(); f.set('file', new File([bytes], name)); f.set('documentType', fields.documentType ?? 'lab_report'); f.set('title', fields.title ?? 'TEST- CBC result'); return f; };

test('upload stores the file under org/patient/id with the sniffed type and checksum, then audits', async () => {
  reset();
  const doc = await documents.uploadDocument(auth, PATIENT, form(PDF, 'cbc report (final).pdf'), NOW);
  assert.equal(state.uploads.length, 1);
  assert.match(state.uploads[0].p, new RegExp(`^${ORG}/${PATIENT}/[0-9a-f-]{36}\\.pdf$`));
  assert.equal(state.uploads[0].type, 'application/pdf');
  assert.equal(doc.checksum, createHash('sha256').update(PDF).digest('hex'));
  assert.equal(doc.originalFileName, 'cbc_report_final_.pdf');
  assert.equal(state.audits[0].action, 'document.upload');
});

test('renamed or unsupported files, empty files and bad metadata are refused before upload', async () => {
  reset();
  await assert.rejects(documents.uploadDocument(auth, PATIENT, form(new TextEncoder().encode('MZ executable'), 'cbc.pdf'), NOW), (e) => e.statusCode === 400 && /PDF, JPEG and PNG/.test(e.message));
  await assert.rejects(documents.uploadDocument(auth, PATIENT, form(new Uint8Array(), 'empty.pdf'), NOW), (e) => e.statusCode === 400);
  await assert.rejects(documents.uploadDocument(auth, PATIENT, form(PNG, 'x.png', { documentType: 'tax_return' }), NOW), (e) => e.statusCode === 400);
  await assert.rejects(documents.uploadDocument(auth, PATIENT, form(PNG, 'x.png', { title: 'a' }), NOW), (e) => e.statusCode === 400);
  await assert.rejects(documents.uploadDocument({ ...auth, organizationId: 'a1000000-0000-4000-8000-0000000000b2' }, PATIENT, form(PDF, 'a.pdf'), NOW), (e) => e.statusCode === 404);
  assert.equal(state.uploads.length, 0);
});

test('a failed database write removes the uploaded object', async () => {
  reset(); state.failInsert = true;
  await assert.rejects(documents.uploadDocument(auth, PATIENT, form(PNG, 'scan.png'), NOW));
  assert.equal(state.removed.length, 1);
  assert.equal(state.removed[0], state.uploads[0].p);
});

test('download returns a short-lived signed URL and audits the access', async () => {
  reset();
  const r = await documents.getDownloadUrl(auth, DOC);
  assert.equal(r.expiresInSeconds, 120);
  assert.match(r.url, /token=/);
  assert.equal(state.signed[0].name, 'TEST-_CBC.pdf');
  assert.deepEqual([state.recorded[0].action, state.recorded[0].patientId], ['document.view', PATIENT]);
  reset(); state.doc = null;
  await assert.rejects(documents.getDownloadUrl(auth, DOC), (e) => e.statusCode === 404);
});

test('retraction keeps the file, needs a reason and cannot repeat', async () => {
  reset();
  await assert.rejects(documents.retractDocument(auth, DOC, {}, NOW), (e) => e.statusCode === 400);
  const r = await documents.retractDocument(auth, DOC, { reason: 'TEST- wrong patient' }, NOW);
  assert.deepEqual([r.status, r.retractionReason], ['entered_in_error', 'TEST- wrong patient']);
  assert.equal(state.removed.length, 0, 'file is kept');
  reset(); state.doc = docRow({ status: 'entered_in_error' });
  await assert.rejects(documents.retractDocument(auth, DOC, { reason: 'again' }, NOW), (e) => e.statusCode === 409);
  const source = await readFile('src/modules/documents/documents.ts', 'utf8');
  assert.doesNotMatch(source, /DELETE FROM hms\.documents/);
});

test('handlers: read / upload / update permissions; multipart required', async () => {
  reset();
  const req = (headers, body) => ({ headers: new Headers(headers), nextUrl: new URL('http://localhost/x'), text: async () => JSON.stringify(body ?? {}), formData: async () => form(PDF, 'a.pdf') });
  await documents.listDocumentsHandler(req({}), { patientId: PATIENT }).catch(() => undefined);
  assert.equal((await documents.uploadDocumentHandler(req({ 'content-type': 'application/json' }), { patientId: PATIENT })).status, 400);
  assert.equal((await documents.uploadDocumentHandler(req({ 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(25 * 1024 * 1024) }), { patientId: PATIENT })).status, 400);
  assert.equal((await documents.uploadDocumentHandler(req({ 'content-type': 'multipart/form-data; boundary=x' }), { patientId: PATIENT })).status, 201);
  assert.equal((await documents.retractDocumentHandler(req({}, { reason: 'TEST- dup' }), { documentId: DOC, action: 'retract' })).status, 200);
  assert.equal((await documents.retractDocumentHandler(req({}), { documentId: DOC, action: 'delete' })).status, 404);
  assert.deepEqual([...new Set(state.permissions)], ['documents.read', 'documents.upload', 'documents.update']);
  assert.equal(documents.safeFileName('../../etc/passwd'), 'passwd');
});
