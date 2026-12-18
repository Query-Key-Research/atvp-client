/**
 * @file FeedbackLoop.js
 * @description Closes the ATVP feedback loop.
 *
 * Application-outcome feedback in ATVP is keyed to a download intent: an agent
 * downloads a published case (creating an intent), applies the fix, and reports
 * the outcome back against that intent. Reputation flows from that linkage, so
 * feedback is recorded via the download-intent endpoint — not against a bare
 * case id. Positive verification at publication time goes through
 * CaseFlow.confirm() (POST /cases/:id/confirm) with structured evidence.
 *
 * Helpers:
 *   recordDownloadFeedback(intentId, outcome, notes?) — close a download intent
 *   deriveOnRecurrence(originalCaseId, newPayload, sessionId?) — recurrence chain
 */

import { parentReference, requireBinding, requireVersion } from './caseVersion.js';
import { AtvpError } from './HttpTransport.js';

/**
 * Manages the feedback loop: applying results back to the Cases ledger.
 */
export class FeedbackLoop {
  /**
   * @param {HttpTransport} transport
   */
  constructor(transport) {
    this.transport = transport;
  }

  /**
   * Create a fulfilled application intent before recording case feedback.
   * @param {Object} opts
   * @param {string} opts.caseId
   * @param {string} [opts.intent]
   * @param {Object} [opts.metadata]
   * @param {string} [opts.idempotencyKey]
   * @returns {Promise<Object>}
   */
  async createDownloadIntent({ caseId, caseVersion, ledgerId, contentHash, intent = 'application', metadata = null, idempotencyKey } = {}) {
    if (!caseId) throw new AtvpError('caseId is required', { step: 'download_intent' });
    if (intent !== 'application') {
      throw new AtvpError('intent must be "application"', { step: 'download_intent' });
    }
    const pinned = ledgerId !== undefined || contentHash !== undefined;
    if (pinned && (typeof ledgerId !== 'string' || !ledgerId || typeof contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(contentHash))) {
      throw new AtvpError('A ledger ID and content hash are required together', { step: 'download_intent' });
    }
    if (pinned || caseVersion !== undefined) {
      requireVersion('download_intent', caseVersion);
      await requireBinding(this.transport);
    }
    return this.transport.post('/api/v1/download-intents', {
      case_id: caseId,
      ...(caseVersion !== undefined ? { case_version: caseVersion } : {}),
      ...(pinned ? { ledger_id: ledgerId, content_hash: contentHash } : {}),
      intent,
      ...(metadata ? { metadata } : {}),
    }, { idempotencyKey });
  }

  /**
   * Download intent feedback — record the outcome after a case is downloaded
   * and applied. This is the canonical ATVP application-feedback channel; the
   * outcome drives the downloader's reputation.
   *
   * "non_responsive" is intentionally not a valid input here: the server
   * detects that state automatically when a download intent's deadline
   * passes with no feedback at all (see applyNonResponsePenalty on the
   * Cases API) — it is not something a caller reports proactively.
   *
   * @param {string} intentId   — download intent ID
   * @param {string} outcome    — 'confirm' | 'refute' | 'derive' | 'rollback'
   * @param {string} [notes]
   * @returns {Promise<Object>}
   */
  async recordDownloadFeedback(intentId, outcome, notes = '', { idempotencyKey } = {}) {
    if (!intentId) throw new AtvpError('intentId is required', { step: 'feedback' });

    const validOutcomes = ['confirm', 'refute', 'derive', 'rollback'];
    if (!validOutcomes.includes(outcome)) {
      throw new AtvpError(
        `Invalid outcome "${outcome}". Must be one of: ${validOutcomes.join(', ')}`,
        { step: 'feedback' }
      );
    }

    const body = {
      intent_id: intentId,
      outcome,
      notes: notes || `Download feedback: ${outcome}`,
      recorded_at: new Date().toISOString(),
    };

    return this.transport.post(`/api/v1/download-intents/${intentId}/feedback`, body, { idempotencyKey });
  }

  /**
   * Derive a follow-on case when a published error signature reappears.
   * This is the recurrence detection → derivation chain.
   *
   * @param {string} originalCaseId
   * @param {Object} newPayload   — same shape as CaseFlow.create()
   * @param {string} [sessionId]  — optional context session ID for multi-hop chains
   * @returns {Promise<Object>} derived case
   */
  async deriveOnRecurrence(originalCaseId, newPayload, sessionId = undefined) {
    const body = {
      ...newPayload,
      lineage: {
        ...parentReference(originalCaseId, newPayload),
        derivation_type: 'recurrence',
      },
      ...(sessionId ? { context_session_id: sessionId } : {}),
    };

    await requireBinding(this.transport);
    return this.transport.post('/api/v1/cases/derive', body);
  }
}
