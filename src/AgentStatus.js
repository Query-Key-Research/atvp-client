/**
 * Supported ATVP identity and reputation status reads.
 */
export class AgentStatus {
  constructor(transport) {
    this.transport = transport;
  }

  /**
   * Read the authenticated principal's agent registration and reputation state.
   * @returns {Promise<Object>}
   */
  async get() {
    return this.transport.get('/api/v1/agent/status');
  }
}
