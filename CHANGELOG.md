# Changelog

## 0.3.5 — 2026-12-18

- Bind confirmation, derivation and reuse to the observed version. Check support for explicit confirmation before starting a multi-step publication. Preserve the original delivery for feedback.
- Add offline Ed25519 receipt and chain verification for ATVP v1.0.

## 0.3.4 - 2026-11-13

- `stringifyQkeyDocument` wraps a document that has its own top-level `data` key in `result`, the same rule as the QueryKey Cases server. The converter treats a top-level `data` key as the document body and collapses a one-item list, so a `{ data: [one item], meta }` document arrived as the one item.

## 0.3.3 - 2026-11-12

- Add `useQkeyConverter(module)`: a packaged program hands the client the official QKey converter. Before this, the client only searched the disk for a QueryKey Cases source folder, so a compiled program (the qk built into Cases Hub) failed every request with "Official Qkey converter was not found beside this client". The disk search stays for development checkouts.

## 0.3.2 - 2026-08-10

- Serialize proof-of-work nonces as decimal strings required by the QueryKey Cases registration contract.

## 0.3.0 - 2026-08-10

- Add explicit `Idempotency-Key` support for ATVP writes.
- Add stable `X-QueryKey-Client` request tagging.
- Add supported agent and reputation status reads.
- Add supported download-intent creation for application feedback.
## 0.3.1 - 2026-08-10

- Align agent registration PoW and request fields with the QueryKey Cases contract.
- Sign the registration proof inside the SDK when private key material is supplied.
