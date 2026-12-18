/**
 * @file qkeyWire.test.js
 * A packaged program hands the client its converter (useQkeyConverter); the
 * client then never searches the disk for a QueryKeyCases source folder.
 * 11/12/2026: the qk compiled into Cases Hub had no such folder and every
 * search failed.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { useQkeyConverter, stringifyQkeyDocument, parseQkeyDocument } from '../src/qkeyWire.js';

describe('qkeyWire converter injection', () => {
  it('refuses a module without QKeyConverter.stringifyText and parseText', () => {
    assert.throws(() => useQkeyConverter(null), TypeError);
    assert.throws(() => useQkeyConverter({ QKeyConverter: { stringifyText() {} } }), TypeError);
  });

  it('uses the converter it was handed for both directions', async () => {
    const calls = [];
    useQkeyConverter({
      QKeyConverter: {
        stringifyText(document, options) { calls.push(['stringify', document, options]); return 'q: 1\n'; },
        parseText(text, options) { calls.push(['parse', text, options]); return { data: { q: 1 } }; }
      }
    });
    assert.equal(await stringifyQkeyDocument({ q: 1 }), 'q: 1\n');
    assert.deepEqual(await parseQkeyDocument('q: 1\n'), { q: 1 });
    assert.deepEqual(calls.map((c) => c[0]), ['stringify', 'parse']);
    assert.deepEqual(calls[0][2], { restoreComments: true, forceReformat: true });
  });
});

describe('qkeyWire envelope', () => {
  it('sends a document with its own data key inside result, like the Cases server', async () => {
    let sent;
    useQkeyConverter({
      QKeyConverter: {
        stringifyText(document) { sent = document; return 'x'; },
        parseText() { return {}; }
      }
    });
    await stringifyQkeyDocument({ data: [{ id: 1 }], meta: { total: 1 } });
    assert.deepStrictEqual(sent, { result: { data: [{ id: 1 }], meta: { total: 1 } } });
    await stringifyQkeyDocument({ title: 't' });
    assert.deepStrictEqual(sent, { title: 't' });
  });
});
