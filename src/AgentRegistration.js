/**
 * @file AgentRegistration.js
 * @description ATVP agent registration with Proof-of-Work (PoW) challenge.
 * Enforces the gate sequence: AUTH → POW → SIGNATURE → QUOTA.
 */

import { AtvpError } from './HttpTransport.js';
import { parseQkeyDocument } from './qkeyWire.js';
import { createHash, createPrivateKey, sign as signPayload } from 'node:crypto';

function privateKeyObject(value) {
  if (value && typeof value === 'object' && value.type === 'private') return value;
  if (Buffer.isBuffer(value)) return createPrivateKey({ key: value, format: 'der', type: 'pkcs8' });
  return createPrivateKey(value);
}

/**
 * Handles ATVP agent registration: fetching a PoW challenge,
 * solving it, and registering the agent with a signed response.
 */
export class AgentRegistration {
  /**
   * @param {HttpTransport} transport
   */
  constructor(transport) {
    this.transport = transport;
  }

  /**
   * Fetch a PoW challenge from the Cases API.
   * @returns {Promise<Object>} challenge — { challenge, difficulty, expires_at }
   */
  async fetchChallenge() {
    return this.transport.get('/api/v1/registration/challenge');
  }

  /**
   * Solve the Cases PoW challenge over challenge bytes, public-key bytes, and
   * the UTF-8 nonce, matching the server registration contract.
   * @param {Object} challenge
   * @param {string} challenge.challenge
   * @param {string} challenge.publicKey
   * @param {number} challenge.difficulty  — number of leading zero hex chars
   * @returns {Promise<Object>} { nonce, hash }
   */
  async solveChallenge({ challenge, publicKey, difficulty }) {
    if (!challenge || !publicKey) {
      throw new AtvpError('challenge and publicKey are required', { step: 'pow' });
    }
    const targetBits = Number(difficulty);
    if (!Number.isInteger(targetBits) || targetBits < 4 || targetBits > 30) {
      throw new AtvpError('PoW difficulty must be an integer from 4 to 30', { step: 'pow' });
    }
    let suffix = 0;

    // eslint-disable-next-line no-constant-condition
    while (true) {
      // Cases validates nonce as a decimal integer string.
      const candidate = suffix.toString(10);
      const hash = createHash('sha256')
        .update(Buffer.from(challenge, 'hex'))
        .update(Buffer.from(publicKey, 'hex'))
        .update(Buffer.from(candidate, 'utf8'))
        .digest();
      const fullBytes = Math.floor(targetBits / 8);
      const remainingBits = targetBits % 8;
      let valid = true;
      for (let i = 0; i < fullBytes; i += 1) {
        if (hash[i] !== 0) { valid = false; break; }
      }
      if (valid && remainingBits) {
        valid = (hash[fullBytes] & (0xff << (8 - remainingBits))) === 0;
      }
      if (valid) {
        return { nonce: candidate, hash: hash.toString('hex') };
      }
      suffix += 1;

      // Safety valve: if this takes more than ~2^24 iterations, something is wrong
      if (suffix > 16_777_216) {
        throw new AtvpError('PoW challenge exceeded safety iteration limit', { step: 'pow' });
      }
    }
  }

  /**
   * Complete agent registration.
   * @param {Object} opts
   * @param {string} opts.publicKey     — agent's public key (hex)
   * @param {string|Buffer|object} [opts.privateKey] — PKCS#8 private key material
   * @param {string} [opts.signature]  — precomputed signed proof (hex)
   * @param {string} [opts.label]       — agent label
   * @param {string} [opts.environment] — e.g. 'production', 'staging'
   * @param {string} [opts.domain]      — e.g. 'forge', 'sentry'
   * @returns {Promise<Object>} registered agent — { agent_id, api_key, ... }
   */
  async register({ publicKey, privateKey, signature, label = null, environment = 'production', domain = 'generic' }) {
    if (!publicKey) throw new AtvpError('publicKey is required', { step: 'signature' });

    const challenge = await this.fetchChallenge();
    const solution = await this.solveChallenge({
      challenge: challenge.challenge,
      publicKey,
      difficulty: challenge.difficulty,
    });
    const proof = Buffer.concat([
      Buffer.from(challenge.challenge, 'hex'),
      Buffer.from(publicKey, 'hex'),
      Buffer.from(solution.nonce, 'utf8'),
    ]);
    const signed = signature || (privateKey
      ? signPayload(null, proof, privateKeyObject(privateKey)).toString('hex')
      : null);

    const payload = {
      challenge: challenge.challenge,
      nonce: solution.nonce,
      hash: solution.hash,
      public_key: publicKey,
      signature: signed,
      label,
      environment,
      domain,
    };

    return this.transport.post('/api/v1/registration/agent', payload);
  }

  /**
   * Bootstrap call — fetch platform manifest and schema (no auth required).
   * This is the first call a new agent makes before registration.
   * @param {HttpTransport} bareTransport  — HttpTransport with no apiKey, or empty string key
   * @returns {Promise<Object>} manifest
   */
  static async bootstrap(baseUrl) {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/v1/bootstrap/start`, {
      method: 'POST',
      headers: { Accept: 'application/qkey' },
    });
    const text = await res.text();
    const parsed = await parseQkeyDocument(text);
    if (!res.ok) {
      throw new AtvpError(parsed.message || `Bootstrap failed: HTTP ${res.status}`, { status: res.status, body: parsed });
    }
    return parsed;
  }
}
