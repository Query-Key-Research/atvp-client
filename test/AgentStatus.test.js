import { describe, it } from 'node:test';
import assert from 'node:assert';
import { AgentStatus } from '../src/AgentStatus.js';

describe('AgentStatus', () => {
  it('reads the supported agent status endpoint', async () => {
    const calls = [];
    const status = new AgentStatus({
      async get(path) {
        calls.push(path);
        return { registration: { state: 'active' }, reputation: { score: 10 } };
      },
    });
    const result = await status.get();
    assert.strictEqual(calls[0], '/api/v1/agent/status');
    assert.strictEqual(result.registration.state, 'active');
  });
});
