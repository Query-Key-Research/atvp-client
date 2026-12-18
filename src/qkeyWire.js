/**
 * Official Qkey HTTP document for this client.
 * The converter is the same commercial build QueryKey Cases uses on the wire.
 * This file does not hand-build Qkey text.
 *
 * Where the converter comes from, in order:
 *   1. useQkeyConverter(module): the program hands it in. A compiled or
 *      packaged program (the qk binary, a desktop app) must do this, because
 *      it has no QueryKeyCases source folder to find (11/12/2026: the qk built
 *      into Cases Hub failed every search with "converter was not found").
 *   2. A QueryKeyCases source folder above this file (development checkouts).
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

let converterPromise;

/**
 * Hand this client the official converter module (the object that exports
 * QKeyConverter, e.g. QueryKeyCases src/util/qkey/index.js).
 * @param {{QKeyConverter: {stringifyText: Function, parseText: Function}}} converterModule
 */
export function useQkeyConverter(converterModule) {
  const converter = converterModule && converterModule.QKeyConverter;
  if (!converter || typeof converter.stringifyText !== 'function' || typeof converter.parseText !== 'function') {
    throw new TypeError('useQkeyConverter needs the module that exports QKeyConverter (stringifyText and parseText).');
  }
  converterPromise = Promise.resolve(converterModule);
}

function converterCandidates() {
  const start = path.dirname(fileURLToPath(import.meta.url));
  const found = [];
  let dir = start;
  for (let i = 0; i < 12; i += 1) {
    found.push(path.join(dir, 'src/util/qkey/index.js'));
    found.push(path.join(dir, 'QueryKeyCases/src/util/qkey/index.js'));
    found.push(path.join(dir, 'dev-plane/product-surfaces/QueryKeyCases/src/util/qkey/index.js'));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return found;
}

async function loadConverter() {
  if (!converterPromise) {
    const hit = converterCandidates().find((candidate) => existsSync(candidate));
    if (!hit) {
      throw new Error('Official Qkey converter was not found beside this client. A packaged program must call useQkeyConverter() with the QueryKey Cases converter.');
    }
    converterPromise = import(pathToFileURL(hit).href);
  }
  return converterPromise;
}

export async function stringifyQkeyDocument(value) {
  const { QKeyConverter } = await loadConverter();
  // Same rule as the QueryKey Cases server (src/util/qkey/wire.js): the
  // converter treats a top-level data key as the document body and collapses a
  // one-item list, so a document with its own data key travels inside result.
  // Without it a { data: [one], meta } list arrived as the one item (11/13/2026).
  const document = value && typeof value === 'object' && !Array.isArray(value)
    ? (Object.prototype.hasOwnProperty.call(value, 'data') ? { result: value } : value)
    : { result: value };
  return QKeyConverter.stringifyText(document, {
    restoreComments: true,
    forceReformat: true
  });
}

export async function parseQkeyDocument(text) {
  if (text == null || String(text).trim() === '') return {};
  const { QKeyConverter } = await loadConverter();
  const parsed = QKeyConverter.parseText(String(text), { preserveComments: true });
  if (!parsed || typeof parsed !== 'object') return {};
  let record = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
    ? parsed.data
    : parsed;
  if (
    record && typeof record === 'object' && !Array.isArray(record)
    && Object.keys(record).length === 1
    && record.result && typeof record.result === 'object' && !Array.isArray(record.result)
    && Object.prototype.hasOwnProperty.call(record.result, 'data')
  ) {
    record = record.result;
  }
  return record;
}
