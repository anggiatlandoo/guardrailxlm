# GuardRailXLM — Guarded Cross-Chain Treasury Agent

![GuardRailXLM logo](assets/logo.jpg)

An AI agent manages a USDC treasury on Stellar, but it cannot drain the vault:
a Soroban policy contract enforces a human-set spending cap and recipient
whitelist on-chain. Approved transfers move Stellar Testnet → Base Sepolia
over Circle CCTP v2 (Stellar domain 27). A transfer that violates the cap is
rejected by the contract, not just by the UI.

## Status

Work in progress for Stellar Hacks: Full Orbit (deadline 30 Dec 2026 03:00 WIB).
One route only. Axelar / Squid / LayerZero and the return route are roadmap,
not claimed as done.

Phase 1 done: policy contract passes 5/5 tests, WASM release built, CCTP
route verified (`docs/cctp-route.md`), worker scaffold typechecks.
Phase 2 deployed on Stellar testnet 20 Dec 2026 (see
`docs/phase2-runbook.md`):

- Policy contract: `CDPE3U4QXSQ5PJBKPJDKGI54CI5FPPOFUB3MOT6O5TR4273H35FVYPIP`
- Deploy tx: `718519d236b9d89753cfef94355880e72138c4f5bf0ef38eb348fd926396ff7f`
- Init (cap 5 USDC/24h) tx: `08e56dbafb2a0dd6cc13a57570c471318872485ca2fc544c803003e3bb369aaf`
- Whitelist tx: `fe43065606ad71f1de548553d922d530117ad3c894d9a3906cfd3e34027e787a`
- Agent USDC trustline tx: `0c4baca92ce0001d7566fc76b2a2994f6e5c6dbacdb679cb226145f381e54809`
- Rejection proofs (simulation, contract errors): authorize 10 USDC over
  the 5 USDC cap rejected `Error(Contract, #4)`; authorize 1 USDC to a
  non-whitelisted recipient rejected `Error(Contract, #5)`.
- Agent (testnet): `GCCLJ2CPYTOY6KO4LGT5SBCH3GL7CQNROEI6JR4PH7H5HQWATKMKTOG6`
- Base Sepolia recipient: `0xe09981123c20EDfa15ca7aCF085231ac3cC9924A`

Next: fund agent with testnet USDC (Circle faucet), burn 1 USDC via CCTP,
fund Base Sepolia ETH, receive/mint, mark settled. Burn not claimed yet.

## Architecture

- `contracts/sentinel-policy/` — Soroban policy contract (Rust): admin-set
  spending cap per period, recipient whitelist, restricted agent signer,
  one active transfer at a time, on-chain transfer records.
- `worker/` — TypeScript worker: takes a JSON intent from the agent,
  simulates, executes the CCTP burn on Stellar, polls Circle Iris
  attestation, calls `receiveMessage` on Base Sepolia, records
  PENDING → IN_TRANSIT → SETTLED.

## License

MIT
