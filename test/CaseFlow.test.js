/**
 * @file CaseFlow.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { CaseFlow } from '../src/CaseFlow.js';
import { AtvpError } from '../src/HttpTransport.js';

class FakeTransport {
  constructor() { this.calls = []; }
  async request(method, path, body, opts) {
    this.calls.push({ method, path, body, opts });
    return { id: 'test-case-123', ...(method === 'PUT' ? { version: 4 } : {}), ...body };
  }
  async get() { return { version_bound: true, explicit_confirmation: true }; }
  post(p, b, opts) { return this.request('POST', p, b, opts); }
  put(p, b, opts)  { return this.request('PUT', p, b, opts); }
}

describe('CaseFlow.create', () => {
  it('throws when title is missing', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(flow.create({ error_signature: 'sig' }), AtvpError);
  });

  it('throws when error_signature is missing', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(flow.create({ title: 't' }), AtvpError);
  });

  it('posts to /api/v1/cases with body shape', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    await flow.create({ title: 'T', error_signature: 'sig', ecosystem: 'forge' });
    assert.strictEqual(tx.calls[0].method, 'POST');
    assert.strictEqual(tx.calls[0].path, '/api/v1/cases');
    assert.strictEqual(tx.calls[0].body.title, 'T');
  });
});

describe('CaseFlow.update', () => {
  it('throws when caseId is missing', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(flow.update('', { remedy: [{ step: 1 }] }), AtvpError);
  });

  it('throws when remedy is empty', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(flow.update('abc', { remedy: [] }), AtvpError);
  });

  it('throws when remedy is not an array', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(flow.update('abc', { remedy: 'nope' }), AtvpError);
  });

  it('PUTs to /api/v1/cases/:id with top-level body', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    await flow.update('abc', { remedy: [{ step: 1, description: 'fix', action: 'apply' }] });
    assert.strictEqual(tx.calls[0].method, 'PUT');
    assert.strictEqual(tx.calls[0].path, '/api/v1/cases/abc');
    assert.ok(Array.isArray(tx.calls[0].body.remedy));
  });
});

describe('CaseFlow.confirm', () => {
  it('throws when caseId is missing', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(flow.confirm('', { command: 'c', exitCode: 0, output: 'o' }), AtvpError);
  });

  it('throws when evidence has exitCode !== 0', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(
      flow.confirm('abc', { command: 'c', exitCode: 1, output: 'fail' }),
      AtvpError
    );
  });

  it('POSTs to /api/v1/cases/:id/confirm with evidence', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    await flow.confirm('abc', { command: 'bash check.sh', exitCode: 0, output: 'PASS' }, { caseVersion: 2 });
    assert.strictEqual(tx.calls[0].method, 'POST');
    assert.strictEqual(tx.calls[0].path, '/api/v1/cases/abc/confirm');
    assert.strictEqual(tx.calls[0].body.evidence.exitCode, 0);
  });
});

describe('CaseFlow.submitVerifiedFix', () => {
  it('runs create → update → submit → confirm in sequence', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    const result = await flow.submitVerifiedFix({
      caseData: { title: 'T', error_signature: 'sig' },
      remedyData: { remedy: [{ step: 1, description: 'fix', action: 'apply' }] },
      evidence: { command: 'c', exitCode: 0, output: 'ok' },
    });
    assert.strictEqual(tx.calls.length, 4);
    assert.strictEqual(tx.calls[0].method, 'POST'); // create
    assert.strictEqual(tx.calls[1].method, 'PUT');  // update
    assert.strictEqual(tx.calls[1].body.require_confirmation, true);
    assert.strictEqual(tx.calls[2].method, 'POST'); // submit
    assert.strictEqual(tx.calls[3].method, 'POST'); // confirm
    assert.strictEqual(tx.calls[3].body.case_version, 4);
    assert.strictEqual(result.published, false);
    assert.strictEqual(result.caseId, 'test-case-123');
  });

  it('refuses unsafe publication before sending a draft or remedy', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    const input = { caseData: { title: 'T', error_signature: 'sig' },
      remedyData: { remedy: [{ step: 1 }] }, evidence: { command: 'test', exitCode: 0, output: 'ok' } };
    for (const extra of [{ signature: {} }, { body: { remedy: [{ step: 1 }] } }]) {
      await assert.rejects(flow.submitVerifiedFix({ ...input, caseData: { ...input.caseData, ...extra } }), AtvpError);
    }
    await assert.rejects(flow.submitVerifiedFix({ ...input, evidence: false }), AtvpError);
    for (const advertised of [{ version_bound: true }, { explicit_confirmation: true }]) {
      tx.get = async () => advertised;
      await assert.rejects(flow.submitVerifiedFix(input), AtvpError);
    }
    assert.deepStrictEqual(tx.calls, []);
  });

  it('propagates operation-specific idempotency keys', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    await flow.submitVerifiedFix({
      caseData: { title: 'T', error_signature: 'sig' },
      remedyData: { remedy: [{ step: 1, description: 'fix', action: 'apply' }] },
      evidence: { command: 'c', exitCode: 0, output: 'ok' },
      idempotencyKeys: {
        create: 'create-1',
        update: 'update-1',
        submit: 'submit-1',
        confirm: 'confirm-1',
      },
    });
    assert.deepStrictEqual(tx.calls.map((call) => call.opts.idempotencyKey), [
      'create-1', 'update-1', 'submit-1', 'confirm-1',
    ]);
  });
});

describe('CaseFlow.derive', () => {
  it('throws when originalCaseId is missing', async () => {
    const flow = new CaseFlow(new FakeTransport());
    await assert.rejects(flow.derive('', { title: 'T' }), AtvpError);
  });

  it('POSTs to /api/v1/cases/derive with lineage', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    await flow.derive('orig-123', { title: 'Derived', derived_from_version: 2, error_signature: 'sig' });
    assert.strictEqual(tx.calls[0].method, 'POST');
    assert.strictEqual(tx.calls[0].path, '/api/v1/cases/derive');
    assert.strictEqual(tx.calls[0].body.lineage.original_case_id, 'orig-123');
  });
});

describe('ATVP version compatibility', () => {
  it('stops on missing or conflicting pins without fetching a replacement', async () => {
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    const evidence = { command: 'test', exitCode: 0, output: 'ok', case_version: 1 };
    await assert.rejects(flow.confirm('abc', evidence, { caseVersion: 2 }), AtvpError);
    await assert.rejects(flow.derive('abc', {}), AtvpError);
    await assert.rejects(flow.derive('abc', { derived_from_version: 2, lineage: { original_case_id: 'def' } }), AtvpError);
    assert.strictEqual(tx.calls.length, 0);
    tx.put = async () => ({ updated: true });
    await assert.rejects(flow.submitVerifiedFix({ caseData: { title: 'T', error_signature: 'sig' },
      remedyData: { remedy: [{ step: 1 }] }, evidence }), AtvpError);
    assert.strictEqual(tx.calls.length, 1);
  });

  it('allows cached application only for an exact, affirmative ledger response', async () => {
    const hash = 'a'.repeat(64);
    const state = { ledger_id: 'ledger', case_id: 'abc', case_version: 3, content_hash: hash,
      version_matches: true, verified: true, content_available: true,
      application_allowed: true, availability: 'published', requires_review: false };
    const tx = new FakeTransport();
    const flow = new CaseFlow(tx);
    const check = () => flow.canApply('abc', 3, hash, 'ledger');
    tx.get = async () => state;
    assert.strictEqual(await check(), true);
    for (const patch of [{ ledger_id: 'foreign' }, { case_version: 4 }, { content_hash: 'b'.repeat(64) },
      { availability: 'withdrawn' }, { content_available: false }, { verified: false }, { requires_review: true }, { application_allowed: undefined }]) {
      tx.get = async () => ({ ...state, ...patch });
      assert.strictEqual(await check(), false);
    }
    tx.get = async () => { throw new AtvpError('legacy', { status: 404 }); };
    assert.strictEqual((await flow.capabilities()).version_bound, false);
    await assert.rejects(check(), AtvpError);
    await assert.rejects(flow.confirm('abc', { command: 'test', exitCode: 0, output: 'ok' }, { caseVersion: 3 }),
      error => error.step === 'compatibility');
    await assert.rejects(flow.derive('abc', { derived_from_version: 3 }), error => error.step === 'compatibility');
    assert.strictEqual(tx.calls.length, 0);
  });
});
