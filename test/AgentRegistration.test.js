import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { AgentRegistration } from '../src/AgentRegistration.js';

function keyMaterial() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicDer = publicKey.export({ format: 'der', type: 'spki' });
  return {
    publicKey: publicDer.subarray(-32).toString('hex'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }),
  };
}

test('registration uses the Cases challenge contract and signs the proof', async () => {
  const keys = keyMaterial();
  const requests = [];
  const transport = {
    async get(path) {
      assert.equal(path, '/api/v1/registration/challenge');
      return { challenge: '00'.repeat(32), difficulty: 4 };
    },
    async post(path, body) {
      requests.push({ path, body });
      return { agent_id: 'agent-test', api_key: 'qk_agent_test' };
    },
  };
  const client = new AgentRegistration(transport);
  const result = await client.register({ publicKey: keys.publicKey, privateKey: keys.privateKey, label: 'Phase 2 test' });

  assert.equal(result.agent_id, 'agent-test');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/api/v1/registration/agent');
  assert.equal(requests[0].body.challenge, '00'.repeat(32));
  assert.equal(requests[0].body.public_key, keys.publicKey);
  assert.equal(typeof requests[0].body.nonce, 'string');
  assert.match(requests[0].body.nonce, /^[0-9]+$/);
  assert.equal(requests[0].body.label, 'Phase 2 test');
  assert.match(requests[0].body.signature, /^[0-9a-f]{128}$/);
  assert.equal('challenge_id' in requests[0].body, false);
  assert.equal('suffix' in requests[0].body, false);
});

test('registration can use a supplied signature without persisting key material', async () => {
  const transport = {
    async get() { return { challenge: '11'.repeat(32), difficulty: 4 }; },
    async post(_path, body) {
      assert.equal(body.signature, 'ab'.repeat(64));
      return { agent_id: 'agent-signed' };
    },
  };
  const client = new AgentRegistration(transport);
  const result = await client.register({
    publicKey: keyMaterial().publicKey,
    signature: 'ab'.repeat(64),
  });
  assert.equal(result.agent_id, 'agent-signed');
});
