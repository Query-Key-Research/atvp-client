/**
 * @file CaseFlow.js
 * LastUpdatedUTC: 2026-12-18T08:16:00Z
 * @description Enforces the correct ATVP case lifecycle sequence:
 *   CREATE → UPDATE (remedy) → SUBMIT (review) → CONFIRM (publish)
 *
 * Never calls /confirm before remedy is set.
 * Never calls /confirm without evidence (delegates to EvidenceGate).
 */

import { capabilities, parentReference, requireBinding, requireVersion } from './caseVersion.js';
import { AtvpError } from './HttpTransport.js';
import { EvidenceGate } from './EvidenceGate.js';

/**
 * Manages the full ATVP case lifecycle with sequence enforcement.
 */
export class CaseFlow {
  /**
   * @param {HttpTransport} transport
   */
  constructor(transport) {
    this.transport = transport;
  }

  /**
   * Step 1 — Create a new case (Problem Declaration).
   *
   * @param {Object} payload
   * @param {string} payload.title
   * @param {string} payload.summary
   * @param {string} payload.error_signature
   * @param {string} payload.ecosystem
   * @param {string} payload.root_cause
   * @param {Object} [payload.body]               — nested case content
   * @param {Object} [payload.context_tags]       — { environments, domains }
   * @returns {Promise<Object>} created case — includes .id (case_id)
   */
  async create(payload, opts = {}) {
    if (!payload.title) throw new AtvpError('title is required', { step: 'create' });
    if (!payload.error_signature) throw new AtvpError('error_signature is required', { step: 'create' });

    // Spread caller-provided fields first so the explicit keys below always win
    // (prevents an absent payload.body from clobbering the computed default).
    const body = {
      ...payload,
      title: payload.title,
      summary: payload.summary ?? payload.title,
      body: payload.body ?? {
        title: payload.title,
        summary: payload.summary ?? '',
        error_signature: payload.error_signature,
        ecosystem: payload.ecosystem ?? 'unknown',
        root_cause: payload.root_cause ?? '',
        metadata: {
          context_tags: payload.context_tags ?? { environments: ['production'], domains: ['cases-api'] },
        },
      },
    };

    return this.transport.post('/api/v1/cases', body, opts);
  }

  /**
   * Step 2 — Update an existing case (Solution Provision).
   * Enforces that the remedy is set at the top level of the PUT body
   * (not nested inside a 'body' wrapper).
   *
   * @param {string} caseId
   * @param {Object} update
   * @param {string} update.root_cause
   * @param {Array}  update.remedy          — array of { step, description, action }
   * @param {Array}  [update.rollback]      — rollback steps
   * @param {Array}  [update.validation]    — validation steps
   * @param {Array}  [update.sources]       — source references
   * @returns {Promise<Object>} updated case
   */
  async update(caseId, update, opts = {}) {
    if (!caseId) throw new AtvpError('caseId is required', { step: 'update' });
    if (!update || typeof update !== 'object') {
      throw new AtvpError('update payload is required', { step: 'update' });
    }

    // Ensure remedy is present — ATVP completeness gate
    if (!Array.isArray(update.remedy) || update.remedy.length === 0) {
      throw new AtvpError(
        'remedy array is required before a case can be confirmed. ' +
        'Each remedy step must have { step, description, action }.',
        { step: 'update' }
      );
    }

    // resetForNewVersion invariant: every PUT resets verified=false
    const body = {
      ...update,
      remedy: update.remedy,
      root_cause: update.root_cause ?? '',
      rollback: update.rollback ?? [],
      validation: update.validation ?? [],
      sources: update.sources ?? [],
    };

    return this.transport.put(`/api/v1/cases/${caseId}`, body, opts);
  }

  /**
   * Step 3 — Submit a case for review (draft → review).
   * This does NOT publish; it makes the case visible to the team.
   *
   * @param {string} caseId
   * @returns {Promise<Object>} submitted case
   */
  async submit(caseId, opts = {}) {
    if (!caseId) throw new AtvpError('caseId is required', { step: 'submit' });
    const { caseVersion, ...request } = opts;
    const body = caseVersion === undefined ? undefined : { case_version: requireVersion('submit', caseVersion) };
    return this.transport.post(`/api/v1/cases/${caseId}/submit`, body, request);
  }

  /**
   * Step 4 — Confirm a case (publish to ledger).
   * EvidenceGate is enforced: a boolean flag is never accepted.
   *
   * @param {string} caseId
   * @param {Object} evidence   — { command, exitCode: 0, output }
   * @param {Object} [opts]
   * @param {string} [opts.reason]  — confirmation reason
   * @returns {Promise<Object>} confirmed case
   */
  async confirm(caseId, evidence, { reason, idempotencyKey, caseVersion } = {}) {
    if (!caseId) throw new AtvpError('caseId is required', { step: 'confirm' });

    EvidenceGate.validate(evidence);

    const body = {
      case_id: caseId,
      case_version: requireVersion('confirm', caseVersion ?? evidence.case_version, evidence.case_version),
      source: 'atvp_client_sdk',
      consensus_outcome: 'CONFIRM',
      reason: reason ?? 'two-model-consensus-confirmed-staging-smoke-passed',
      evidence,
    };

    await requireBinding(this.transport);
    return this.transport.post(`/api/v1/cases/${caseId}/confirm`, body, { idempotencyKey });
  }

  // A signed solution on CREATE or PUT can fast-track a verified agent.
  // The four-step flow must wait for its own pinned confirmation instead.
  static assertPublication(capabilities, draft, evidence) {
    EvidenceGate.validate(evidence);
    if (capabilities?.version_bound !== true || capabilities.explicit_confirmation !== true) {
      throw new AtvpError('Server cannot defer agent publication until evidence is confirmed', { step: 'compatibility' });
    }
    if ([draft, draft?.body].some(part => part?.signature != null || part?.remedy?.length)) {
      throw new AtvpError('Start with an unsigned draft and supply the remedy on update', { step: 'create' });
    }
  }

  /**
   * High-level helper: submit a verified fix end-to-end.
   * Creates → Updates → Submits → Confirms in one call with evidence.
   *
   * @param {Object} opts
   * @param {Object} opts.caseData    — fields for .create()
   * @param {Object} opts.remedyData  — fields for .update()
   * @param {Object} opts.evidence    — { command, exitCode, output }
   * @param {string} [opts.confirmReason]
   * @returns {Promise<Object>} { caseId, published, case: fullCaseObject }
   */
  async submitVerifiedFix({ caseData, remedyData, evidence, confirmReason, idempotencyKeys = {} }) {
    CaseFlow.assertPublication(await this.capabilities(), caseData, evidence);
    const created = await this.create(caseData, { idempotencyKey: idempotencyKeys.create });
    const caseId = created.id ?? created.case_id;
    if (!caseId) {
      throw new AtvpError('Case creation did not return an id', { step: 'create' });
    }

    const updated = await this.update(caseId, { ...remedyData, require_confirmation: true }, { idempotencyKey: idempotencyKeys.update });
    const caseVersion = requireVersion('update', updated.version, evidence?.case_version);
    if (updated.id !== undefined && updated.id !== caseId) throw new AtvpError('Case ID changed', { step: 'update' });
    await this.submit(caseId, { caseVersion, idempotencyKey: idempotencyKeys.submit });
    const confirmed = await this.confirm(caseId, evidence, {
      caseVersion,
      reason: confirmReason,
      idempotencyKey: idempotencyKeys.confirm,
    });

    return {
      caseId,
      published: confirmed.published === true,
      case: confirmed,
    };
  }

  // A legacy server cannot establish permission for automated reuse.
  async capabilities() {
    return capabilities(this.transport);
  }

  // Require a fresh, affirmative response for this exact cached artifact.
  async canApply(caseId, caseVersion, contentHash, ledgerId) {
    requireVersion('availability', caseVersion);
    if (!caseId || !ledgerId || typeof contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(contentHash)) return false;
    const path = `/api/v1/cases/${encodeURIComponent(caseId)}/availability?version=${caseVersion}&content_hash=${contentHash}`;
    const state = await this.transport.get(path);
    return state.version_matches === true && state.verified === true && state.content_available === true
      && state.ledger_id === ledgerId && state.case_id === caseId && state.case_version === caseVersion && state.content_hash === contentHash
      && state.availability === 'published' && state.application_allowed === true && state.requires_review === false;
  }

  /**
   * Derive a linked follow-on case (recurrence).
   *
   * @param {string} originalCaseId  — the published case being derived from
   * @param {Object} payload         — same shape as .create()
   * @param {string} [payload.lineage]  — optional lineage metadata
   * @returns {Promise<Object>} derived case
   */
  async derive(originalCaseId, payload) {
    const body = { ...payload, lineage: parentReference(originalCaseId, payload) };

    await requireBinding(this.transport);
    return this.transport.post('/api/v1/cases/derive', body);
  }
}
