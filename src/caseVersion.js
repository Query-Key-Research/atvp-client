/**
 * @file caseVersion.js
 * @description Bind actions to the version the caller observed.
 * @license MIT
 * LastUpdatedUTC: 2026-12-18T02:21:09Z
 */
import { AtvpError } from './HttpTransport.js';

export async function capabilities(transport) {
  try {
    return await transport.get('/api/v1/cases/atvp/capabilities');
  } catch (error) {
    if (error.status === 404) return { version_bound: false, portable_receipts: false };
    throw error;
  }
}

export async function requireBinding(transport) {
  if ((await capabilities(transport)).version_bound !== true) {
    throw new AtvpError('This server cannot bind an action to the reviewed Case version', { step: 'compatibility' });
  }
}

export function requireVersion(step, version, alternate = version) {
  if (!Number.isSafeInteger(version) || version < 1 || alternate !== version) {
    throw new AtvpError('A single positive Case version is required', { step });
  }
  return version;
}

export function parentReference(id, payload) {
  const lineage = payload.lineage ?? {};
  if (!id || [payload.derived_from, lineage.original_case_id].some(value => value !== undefined && value !== id)) {
    throw new AtvpError('A single original Case ID is required', { step: 'derive' });
  }
  const version = requireVersion('derive', lineage.original_case_version ?? payload.derived_from_version, payload.derived_from_version);
  return { ...lineage, original_case_id: id, original_case_version: version };
}
