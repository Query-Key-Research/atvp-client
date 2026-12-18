/**
 * @file receipt.js
 * @description Offline ATVP v1 claims. Trust anchors come from the relying party.
 * @license MIT
 * LastUpdatedUTC: 2026-12-18T02:16:05Z
 */
import { createHash, createPublicKey, sign, verify } from 'node:crypto';

const fields = ['case_id', 'case_version', 'claim', 'content_hash', 'format', 'issued_at',
  'key_id', 'ledger_id', 'method', 'outcome', 'prev_hash'];
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const exact = (value, keys) => value && Object.keys(value).sort().join('|') === keys.join('|');
const methods = new Set(['command', 'reproduction', 'artifact', 'reference', 'attestation']);

function fingerprint(key) {
  if (key.asymmetricKeyType !== 'ed25519') throw new TypeError('Ed25519 key required');
  return createHash('sha256').update(key.export({ format: 'jwk' }).x, 'base64url').digest('hex');
}

// Convert an independently obtained user-key history into verifier pins.
// Never infer authorization from a key embedded in a receipt.
export function verifierKeys(ledgerId, history) {
  if (!id(ledgerId) || !Array.isArray(history)) throw new TypeError('Trusted ledger and key history required');
  return history.map(row => {
    if (!hash(row.public_key)) throw new TypeError('Invalid Ed25519 public key');
    const key = createPublicKey({ format: 'jwk', key: {
      kty: 'OKP', crv: 'Ed25519', x: Buffer.from(row.public_key, 'hex').toString('base64url'),
    } });
    return { ledger_id: ledgerId, claim: 'verifier', key_id: fingerprint(key),
      public_key: key.export({ type: 'spki', format: 'pem' }), status: row.status, valid_from: row.created_at,
      retired_at: row.retired_at, revoked_at: row.revoked_at };
  });
}

// The fixed, flat ASCII field set is sorted before UTF-8 encoding. No evidence
// text, account identity, self-asserted public key or embedded authority.
export function receiptBytes(statement) {
  if (!exact(statement, fields)) throw new TypeError('Unexpected ATVP receipt fields');
  const s = Object.fromEntries(fields.map(key => [key, statement[key]]));
  const permitted = (s.claim === 'verifier' && methods.has(s.method) && s.outcome === 'successful_application')
    || (s.claim === 'author' && s.method === 'submission' && s.outcome === 'attested')
    || (s.claim === 'operator' && s.method === 'admission' && s.outcome === 'signature_checked');
  if (!permitted || s.format !== 'atvp-case-claim/v1' || !id(s.ledger_id) || !id(s.case_id)
    || !time(s.issued_at) || !hash(s.content_hash) || !hash(s.key_id)
    || !Number.isSafeInteger(s.case_version) || s.case_version < 1
    || !(s.case_version === 1 ? s.prev_hash === null : hash(s.prev_hash))) {
    throw new TypeError('Invalid ATVP receipt statement');
  }
  return Buffer.from(JSON.stringify(s), 'utf8');
}

export function signReceipt(claim, privateKey) {
  const statement = { ...claim, format: 'atvp-case-claim/v1', key_id: fingerprint(createPublicKey(privateKey)) };
  return { statement, signature: sign(null, receiptBytes(statement), privateKey).toString('hex') };
}

// Each key is pinned to a ledger and role. Retired keys cover a closed historical
// interval. Revocation invalidates even a purportedly backdated signature.
export function verifyReceipt(receipt, expected, keys) {
  try {
    if (!exact(receipt, ['signature', 'statement']) || typeof receipt.signature !== 'string'
      || !/^[a-f0-9]{128}$/.test(receipt.signature)) return false;
    const s = receipt.statement;
    const bytes = receiptBytes(s);
    if (!['ledger_id', 'case_id', 'case_version', 'content_hash', 'claim'].every(k => s[k] === expected[k])
      || !Object.keys(expected).every(k => fields.includes(k) && s[k] === expected[k])) return false;
    const pins = keys.filter(k => k.ledger_id === s.ledger_id && k.claim === s.claim && k.key_id === s.key_id);
    if (pins.length !== 1) return false;
    const pin = pins[0];
    if (!time(pin.valid_from) || pin.valid_from > s.issued_at || Date.parse(s.issued_at) > Date.now()
      || pin.revoked_at != null || !['active', 'retired'].includes(pin.status)
      || (pin.status === 'retired' ? !time(pin.retired_at) || pin.retired_at <= s.issued_at : pin.retired_at != null)) return false;
    const key = createPublicKey(pin.public_key);
    return fingerprint(key) === s.key_id && verify(null, bytes, key, Buffer.from(receipt.signature, 'hex'));
  } catch {
    return false;
  }
}

// An individually authentic statement may still have an incomplete history.
export function verifyReceiptChain(receipts, expected, keys) {
  return Array.isArray(receipts) && receipts.length > 0 && receipts.length === expected.case_version
    && Array.from(receipts).every((item, index) => {
      const s = item?.statement;
      return s?.case_version === index + 1 && s.prev_hash === (index ? receipts[index - 1].statement.content_hash : null)
        && verifyReceipt(item, index === receipts.length - 1 ? expected : {
          ledger_id: expected.ledger_id, case_id: expected.case_id, claim: expected.claim,
          case_version: index + 1, content_hash: s.content_hash,
        }, keys);
    });
}
