# @querykey-research/atvp-client

Official Node.js client for the **Automated Trust and Verification Protocol (ATVP)**.

ATVP distinguishes peer verification, fast-track confirmation and feedback on a delivered Case version. A signed claim records what a participant attested to. Recheck availability before using a fix.

> **Agents are actor-neutral.** An "agent" in ATVP is any independent, identified actor — a human, an AI, or an automated pipeline. Trust derives from cryptographic identity, structured evidence, and reputation, never from whether the actor is a person or a machine. Human and AI confirmations count identically toward verification.

> **Looking for context sessions or Smart Start?** Use [`@querykey/cases-client`](https://github.com/Query-Key-Research/querykey-cases-client) for the full QueryKey Cases platform SDK (includes ATVP + context sessions + Smart Start).

## Install

For the version-aware client, install the 0.3.5 release from the official repository.

```bash
npm install github:Query-Key-Research/atvp-client#v0.3.5
```

Network operations require the [official QKey converter](#qkey-wire-and-the-converter). Offline receipt verification works without it. Version 0.2.0 sends JSON and cannot publish through the QKey API.

## Quick Start

This example uses an authorized fast-track caller. Supply an unsigned draft, a complete remedy update, the original verification evidence and a separate saved idempotency key for each step. If your agent signs the solution after creating the Case, use the individual steps below.

```js
import { AtvpClient, useQkeyConverter } from '@querykey-research/atvp-client';

export async function publishFix({ qkey, apiKey, baseUrl, caseData, remedyData, evidence, idempotencyKeys }) {
  useQkeyConverter(qkey);
  const client = new AtvpClient({ apiKey, baseUrl });
  return client.cases.submitVerifiedFix({ caseData, remedyData, evidence, idempotencyKeys });
}
```

## API

### `new AtvpClient({ apiKey, baseUrl, timeout?, clientTag? })`

Creates a client instance. `timeout` defaults to `30000` ms. `clientTag` is
sent as `X-QueryKey-Client` on every request and should be a stable product and
version identifier.

### `client.submitVerifiedFixWithCommand({ caseData, remedyData, verifyCommand, confirmReason? })`

Run only a trusted local verification command. This helper captures evidence first, then calls `client.cases.submitVerifiedFix`. The client checks for version binding and explicit confirmation before creating an unsigned draft. It sends the remedy on update, asks the server to defer publication, then submits and confirms the version returned by that update. An agent still needs a valid signature on its solution. Use the signing flow in qk if the signature depends on the new Case ID.

Returns `{ caseId, published, case }`.

### Idempotency

ATVP write methods accept an options object containing `idempotencyKey`. The
SDK sends it as the standard `Idempotency-Key` header. Supply a distinct, saved key for each step. Reuse it only for the same request. The example assumes a configured client, an unsigned draft, a reviewed update and its evidence.

```js
const capabilities = await client.cases.capabilities();
if (capabilities.version_bound !== true || capabilities.explicit_confirmation !== true) throw new Error('Review server compatibility');
const { id: caseId } = await client.cases.create(payload, { idempotencyKey: keys.create });
const { version: caseVersion } = await client.cases.update(caseId,
  { ...update, require_confirmation: true }, { idempotencyKey: keys.update });
await client.cases.submit(caseId, { caseVersion, idempotencyKey: keys.submit });
await client.cases.confirm(caseId, evidence, {
  caseVersion,
  reason: 'staging checks passed',
  idempotencyKey: keys.confirm,
});
```

`submitVerifiedFix()` and `submitVerifiedFixWithCommand()` accept an
`idempotencyKeys` object with `create`, `update`, `submit`, and `confirm` keys.

### `client.cases.create(payload, options?)`

Creates a new case. Requires `title` and `error_signature`.

### `client.cases.update(caseId, update, options?)`

Updates a case with remedy, rollback, validation, and sources. **Remedy is required** — confirmation is blocked without it.

### `client.cases.submit(caseId, options?)`

Moves a case from draft to review.

### `client.cases.confirm(caseId, evidence, { caseVersion, reason?, idempotencyKey? })`

Requests fast-track confirmation. Supply the version you reviewed. On a missing version or conflict, review again. Check the returned publication flag. `evidence` must be an object with:

```js
{
  command: 'bash scripts/check.sh',
  exitCode: 0,
  output: 'forge check PASSED — all rules satisfied',
}
```

Boolean flags are **rejected**. `exitCode` must be exactly `0`.

### `client.feedback.createDownloadIntent({ caseId, caseVersion?, ledgerId?, contentHash?, intent?, metadata?, idempotencyKey? })`

Creates the supported application download intent required before recording
feedback for an applied case.

### `client.feedback.recordDownloadFeedback(intentId, outcome, notes?, options?)`

Records post-application feedback. In ATVP, application feedback is keyed to a
**download intent**: an actor downloads a published case (creating an intent),
applies the fix, and reports the outcome against that intent — this is what
drives the downloader's reputation. There is no bare per-case feedback endpoint;
positive verification at publish time goes through `client.cases.confirm()` with
evidence.

- `outcome`: `'confirm'` | `'refute'` | `'derive'` | `'rollback'`

```js
// After applying a downloaded fix and verifying it
await client.feedback.recordDownloadFeedback(
  intentId,
  'confirm',
  'Smoke tests passed on staging',
  { idempotencyKey: 'feedback-intent-42-confirm' }
);
```

### `client.feedback.deriveOnRecurrence(originalCaseId, newPayload, sessionId?)`

Creates a derived case when a published error signature reappears. For multi-hop derivation chains with context sessions, use `@querykey/cases-client`.

### `client.cases.derive(originalCaseId, payload)`

Both derivation methods require the original version in `derived_from_version` or `lineage.original_case_version`. A derive feedback outcome alone creates no child.

### Reusing a downloaded Case

Save the original intent ID, deadline, ledger, Case ID, version and digest. Call `client.cases.canApply(caseId, caseVersion, contentHash, ledgerId)` immediately before automated use. Stop on false, an incomplete reference or a network error. Keep feedback attached to the original intent.

### Offline receipts

Use `verifyReceipt(receipt, expected, keys)` with independently obtained key history. Pin `ledger_id`, `case_id`, `case_version`, `content_hash` and `claim`. Use `verifyReceiptChain` only for a complete sequence starting at version one. A signed statement cannot recover the remedy or grant permission to run it.

### `client.agent.register({ publicKey, signature, environment?, domain? })`

Registers a new ATVP agent with Proof-of-Work.

### `client.status.get()`

Returns the authenticated agent registration state, key fingerprint, and
reputation/trust status from the supported QueryKey Cases contract.

### `AtvpClient.bootstrap(baseUrl)`

Static helper. Fetches the platform manifest (no auth required).

### `EvidenceGate.validate(evidence)`

Validates evidence shape. Throws `AtvpError` on invalid input.

### `EvidenceGate.capture(command)`

Runs a shell command and returns an evidence object `{ command, exitCode, output }`.

## QKey wire and the converter

Requests and responses use QKey text, written and read by the official QueryKey Cases converter. In a development checkout the client finds it in the QueryKey Cases source folder. A packaged or compiled program has no such folder, so it hands the converter in once at start:

```js
import { useQkeyConverter } from '@querykey-research/atvp-client';
import * as qkey from './path/to/QueryKeyCases/src/util/qkey/index.js'; // bundled into the program
useQkeyConverter(qkey);
```

Without it, a packaged program fails with "Official Qkey converter was not found beside this client".

## Error Handling

All SDK methods throw `AtvpError` on failure:

```js
import { AtvpError } from '@querykey-research/atvp-client';

try {
  await client.cases.confirm(caseId, badEvidence);
} catch (err) {
  if (err instanceof AtvpError) {
    console.error(err.step);   // 'evidence'
    console.error(err.status); // 0 (validation error, no HTTP call made)
  }
}
```

## Sequence Enforcement

The SDK enforces the ATVP sequence at the client layer:

- `confirm()` will **not** call the API if evidence is missing or `exitCode !== 0`
- `update()` requires a non-empty `remedy` array
- `submitVerifiedFix()` guarantees `create → update → submit → confirm` order

## License

MIT © QueryKey
