/**
 * @file HttpTransport.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { HttpTransport, AtvpError } from '../src/HttpTransport.js';
import { stringifyQkeyDocument } from '../src/qkeyWire.js';

describe('HttpTransport', () => {
  it('throws when apiKey is missing', () => {
    assert.throws(() => new HttpTransport({ baseUrl: 'https://example.com' }), AtvpError);
  });

  it('throws when baseUrl is missing', () => {
    assert.throws(() => new HttpTransport({ apiKey: 'test' }), AtvpError);
  });

  it('strips trailing slash from baseUrl', () => {
    const t = new HttpTransport({ apiKey: 'k', baseUrl: 'https://example.com/' });
    assert.strictEqual(t.baseUrl, 'https://example.com');
  });

  it('uses default timeout of 30000', () => {
    const t = new HttpTransport({ apiKey: 'k', baseUrl: 'https://example.com' });
    assert.strictEqual(t.timeout, 30000);
  });

  it('rejects an empty clientTag', () => {
    assert.throws(
      () => new HttpTransport({ apiKey: 'k', baseUrl: 'https://example.com', clientTag: '  ' }),
      AtvpError
    );
  });

  it('sends stable client and idempotency headers', async () => {
    const originalFetch = globalThis.fetch;
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return new Response(await stringifyQkeyDocument({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/qkey' },
      });
    };
    try {
      const transport = new HttpTransport({
        apiKey: 'k',
        baseUrl: 'https://example.com/',
        clientTag: '@querykey/cli/0.2.0-beta',
      });
      await transport.post('/api/v1/cases', { title: 'T' }, { idempotencyKey: 'case-create-1' });
      assert.strictEqual(request.options.headers.Accept, 'application/qkey');
      assert.strictEqual(request.options.headers['Content-Type'], 'application/qkey');
      assert.match(String(request.options.body), /title:/);
      assert.strictEqual(request.options.headers['X-QueryKey-Client'], '@querykey/cli/0.2.0-beta');
      assert.strictEqual(request.options.headers['Idempotency-Key'], 'case-create-1');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects an empty idempotency key before fetch', async () => {
    const transport = new HttpTransport({ apiKey: 'k', baseUrl: 'https://example.com' });
    await assert.rejects(
      transport.post('/api/v1/cases', {}, { idempotencyKey: ' ' }),
      (err) => err instanceof AtvpError && err.step === 'idempotency'
    );
  });
});
