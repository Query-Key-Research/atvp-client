/**
 * @file FeedbackLoop.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { FeedbackLoop } from '../src/FeedbackLoop.js';
import { AtvpError } from '../src/HttpTransport.js';

class FakeTransport {
  constructor() { this.calls = []; }
  async get() { return { version_bound: true }; }
  async request(method, path, body, opts) {
    this.calls.push({ method, path, body, opts });
    return { id: 'fb-123', ...body };
  }
  post(p, b, opts) { return this.request('POST', p, b, opts); }
}

describe('FeedbackLoop.createDownloadIntent', () => {
  it('requires a case id', async () => {
    const loop = new FeedbackLoop(new FakeTransport());
    await assert.rejects(loop.createDownloadIntent(), AtvpError);
  });

  it('creates an application intent with an idempotency key', async () => {
    const tx = new FakeTransport();
    const loop = new FeedbackLoop(tx);
    await loop.createDownloadIntent({ caseId: 'case-1', idempotencyKey: 'intent-1' });
    assert.strictEqual(tx.calls[0].path, '/api/v1/download-intents');
    assert.strictEqual(tx.calls[0].body.case_id, 'case-1');
    assert.strictEqual(tx.calls[0].body.intent, 'application');
    assert.strictEqual(tx.calls[0].opts.idempotencyKey, 'intent-1');
  });
});

describe('FeedbackLoop.recordDownloadFeedback', () => {
  it('throws when intentId is missing', async () => {
    const loop = new FeedbackLoop(new FakeTransport());
    await assert.rejects(loop.recordDownloadFeedback('', 'confirm'), AtvpError);
  });

  it('throws on invalid outcome', async () => {
    const loop = new FeedbackLoop(new FakeTransport());
    await assert.rejects(loop.recordDownloadFeedback('i1', 'bad'), AtvpError);
  });

  it('posts to download-intents feedback endpoint', async () => {
    const tx = new FakeTransport();
    const loop = new FeedbackLoop(tx);
    await loop.recordDownloadFeedback('intent-1', 'confirm', 'works great');
    assert.strictEqual(tx.calls[0].method, 'POST');
    assert.strictEqual(tx.calls[0].path, '/api/v1/download-intents/intent-1/feedback');
    assert.strictEqual(tx.calls[0].body.outcome, 'confirm');
  });

  it('propagates feedback idempotency keys', async () => {
    const tx = new FakeTransport();
    const loop = new FeedbackLoop(tx);
    await loop.recordDownloadFeedback('intent-1', 'confirm', '', { idempotencyKey: 'feedback-1' });
    assert.strictEqual(tx.calls[0].opts.idempotencyKey, 'feedback-1');
  });
});

describe('FeedbackLoop.deriveOnRecurrence', () => {
  it('throws when originalCaseId is missing', async () => {
    const loop = new FeedbackLoop(new FakeTransport());
    await assert.rejects(loop.deriveOnRecurrence('', { title: 'T' }), AtvpError);
  });

  it('posts to cases/derive with lineage', async () => {
    const tx = new FakeTransport();
    const loop = new FeedbackLoop(tx);
    await loop.deriveOnRecurrence('orig-123', { title: 'Recurring', derived_from_version: 2, error_signature: 'sig' });
    assert.strictEqual(tx.calls[0].method, 'POST');
    assert.strictEqual(tx.calls[0].path, '/api/v1/cases/derive');
    assert.strictEqual(tx.calls[0].body.lineage.original_case_id, 'orig-123');
    assert.strictEqual(tx.calls[0].body.lineage.derivation_type, 'recurrence');
  });

  it('includes sessionId when provided', async () => {
    const tx = new FakeTransport();
    const loop = new FeedbackLoop(tx);
    await loop.deriveOnRecurrence('orig-123', { title: 'T', lineage: { original_case_version: 3 } }, 'sess-1');
    assert.strictEqual(tx.calls[0].body.context_session_id, 'sess-1');
  });
});

it('rejects conflicting recurrence pins and sends a version-bound intent', async () => {
  const tx = new FakeTransport();
  const loop = new FeedbackLoop(tx);
  await assert.rejects(loop.deriveOnRecurrence('a', { derived_from_version: 1, lineage: { original_case_version: 2 } }), AtvpError);
  await assert.rejects(loop.createDownloadIntent({ caseId: 'a', caseVersion: 3, ledgerId: 'local' }), AtvpError);
  await loop.createDownloadIntent({ caseId: 'a', caseVersion: 3, ledgerId: 'local', contentHash: 'a'.repeat(64) });
  assert.strictEqual(tx.calls[0].body.ledger_id, 'local');
  assert.strictEqual(tx.calls[0].body.content_hash, 'a'.repeat(64));
  assert.strictEqual(tx.calls[0].body.case_version, 3);
});
