/**
 * @file receipt.test.js
 * @description Deterministic offline verification using synthetic Ed25519 keys.
 * @license MIT
 * LastUpdatedUTC: 2026-12-18T02:16:05Z
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, verify } from 'node:crypto';
import { verifierKeys, signReceipt, verifyReceipt, verifyReceiptChain, receiptBytes } from '../src/index.js';

const seed = n => createPrivateKey({ format: 'der', type: 'pkcs8',
  key: Buffer.from('302e020100300506032b657004220420' + n.repeat(32), 'hex') });
const a = seed('01'), b = seed('02');
const first = { ledger_id: 'ledger-a', case_id: 'case-1', case_version: 1, content_hash: '1'.repeat(64),
  prev_hash: null, issued_at: '2026-01-05T00:00:00.000Z', claim: 'verifier', method: 'command', outcome: 'successful_application' };
const second = { ...first, prev_hash: first.content_hash, content_hash: '2'.repeat(64), case_version: 2, issued_at: '2026-03-01T00:00:00.000Z' };
const one = signReceipt(first, a), two = signReceipt(second, b);
const pin = (receipt, key) => ({ ledger_id: first.ledger_id, claim: first.claim, key_id: receipt.statement.key_id,
  public_key: createPublicKey(key).export({ type: 'spki', format: 'pem' }), status: 'active', valid_from: '2026-01-01T00:00:00.000Z' });
const keys = [{ ...pin(one, a), status: 'retired', retired_at: '2026-02-01T00:00:00.000Z' }, pin(two, b)];

test('an independent reader authenticates canonical bytes without the original', () => {
  const json = JSON.stringify(one.statement, Object.keys(one.statement).sort());
  assert.equal(receiptBytes(one.statement).toString(), json);
  assert(verify(null, Buffer.from(json), keys[0].public_key, Buffer.from(one.signature, 'hex')));
  assert(verifyReceipt(one, first, keys));
  const history = [a, b].map((privateKey, index) => ({
    public_key: Buffer.from(createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url').toString('hex'),
    status: keys[index].status, created_at: keys[index].valid_from, retired_at: keys[index].retired_at,
  }));
  assert(verifyReceiptChain([one, two], second, verifierKeys(first.ledger_id, history)));
  assert(!verifyReceiptChain(new Array(2), second, keys));
  assert(verifyReceiptChain([one, two], second, keys));
  assert(!verifyReceiptChain([two], second, keys));
  assert(!verifyReceiptChain([one, signReceipt({ ...second, prev_hash: '3'.repeat(64) }, b)], second, keys));
});

test('reject tampering, injected content, wrong scope, unknown, revoked and out-of-period keys', () => {
  for (const change of [{ ledger_id: 'other' }, { case_id: 'other' }, { case_version: 3 }, { content_hash: '0'.repeat(64) },
    { method: 'artifact' }, { outcome: 'attested' }, { claim: 'author' }, { output: 'secret' }]) {
    assert(!verifyReceipt({ ...one, statement: { ...one.statement, ...change } }, first, keys));
    assert(!verifyReceipt(one, { ...first, ...change }, keys));
  }
  for (const change of [{ status: 'revoked' }, { revoked_at: second.issued_at }, { valid_from: second.issued_at },
    { retired_at: first.issued_at }, { public_key: keys[1].public_key }, { claim: 'author' }]) {
    assert(!verifyReceipt(one, first, [{ ...keys[0], ...change }]));
  }
  assert(!verifyReceipt({ ...one, signature: two.signature }, first, keys));
  assert(!verifyReceipt(one, first, []));
  assert(!verifyReceipt(one, first, [...keys, keys[0]]));
  assert.throws(() => signReceipt({ ...first, command: 'private' }, a));
});

test('author and operator statements cannot act as independent verification', () => {
  for (const [claim, method, outcome] of [['author', 'submission', 'attested'], ['operator', 'admission', 'signature_checked']]) {
    const input = { ...first, claim, method, outcome };
    const proof = signReceipt(input, a);
    assert(!verifyReceipt(proof, input, keys));
    assert(verifyReceipt(proof, input, [{ ...keys[0], claim }]));
    assert(!verifyReceipt(proof, first, [{ ...keys[0], claim }]));
  }
});
