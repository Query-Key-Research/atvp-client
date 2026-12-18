/**
 * @file HttpTransport.js
 * @description Low-level HTTP client for the Cases API.
 * First-party callers speak application/qkey only.
 * All other SDK modules compose this layer.
 */

import { parseQkeyDocument, stringifyQkeyDocument } from './qkeyWire.js';

/**
 * Standard error shape for all ATVP SDK failures.
 */
export class AtvpError extends Error {
  constructor(message, { status, step, body } = {}) {
    super(message);
    this.name = 'AtvpError';
    this.status = status ?? 0;
    this.step = step ?? 'unknown';
    this.body = body ?? null;
  }
}

/**
 * Minimal, dependency-free HTTP transport for the Cases REST API.
 */
export class HttpTransport {
  /**
   * @param {Object} opts
   * @param {string} opts.apiKey      — QueryKey API key
   * @param {string} opts.baseUrl     — e.g. 'https://www.querykey.com'
   * @param {number} [opts.timeout]   — request timeout in ms (default 30000)
   */
  constructor({ apiKey, baseUrl, timeout = 30000, clientTag = null }) {
    if (!apiKey) throw new AtvpError('apiKey is required');
    if (!baseUrl) throw new AtvpError('baseUrl is required');
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeout = timeout;
    if (clientTag !== null && (typeof clientTag !== 'string' || !clientTag.trim())) {
      throw new AtvpError('clientTag must be a non-empty string when provided');
    }
    this.clientTag = clientTag ? clientTag.trim() : null;
  }

  /**
   * Perform an HTTP request.
   * @param {string} method   — GET, POST, PUT, PATCH, DELETE
   * @param {string} path     — API path (e.g. '/api/v1/cases')
   * @param {Object} [body]   — document sent as application/qkey
   * @returns {Promise<Object>} parsed Qkey document
   */
  async request(method, path, body = undefined, { idempotencyKey, headers: extraHeaders } = {}) {
    const url = `${this.baseUrl}${path}`;
    const controller = new AbortController();

    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/qkey',
      ...(extraHeaders || {}),
    };
    if (body !== undefined) headers['Content-Type'] = 'application/qkey';
    if (this.clientTag) headers['X-QueryKey-Client'] = this.clientTag;
    if (idempotencyKey !== undefined) {
      if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
        throw new AtvpError('idempotencyKey must be a non-empty string when provided', { step: 'idempotency' });
      }
      headers['Idempotency-Key'] = idempotencyKey.trim();
    }

    const fetchOpts = {
      method,
      headers,
      signal: controller.signal,
    };

    if (body !== undefined) {
      fetchOpts.body = await stringifyQkeyDocument(body);
    }

    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      const res = await fetch(url, fetchOpts);
      const text = await res.text();
      const parsed = await parseQkeyDocument(text);

      if (!res.ok) {
        throw new AtvpError(
          parsed.message || `HTTP ${res.status} on ${method} ${path}`,
          { status: res.status, body: parsed }
        );
      }
      return parsed;
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new AtvpError(`Request timeout after ${this.timeout}ms: ${method} ${path}`, { step: 'timeout' });
      }
      if (err instanceof AtvpError) throw err;
      throw new AtvpError(`Network error: ${err.message}`, { step: 'network' });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Convenience wrappers */
  get(path, opts)     { return this.request('GET', path, undefined, opts); }
  post(path, b, opts) { return this.request('POST', path, b, opts); }
  put(path, b, opts)  { return this.request('PUT', path, b, opts); }
  patch(path, b, opts){ return this.request('PATCH', path, b, opts); }
  del(path, opts)     { return this.request('DELETE', path, undefined, opts); }
}
