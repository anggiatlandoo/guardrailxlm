# Stellar Sentinel — Guarded Cross-Chain Treasury Agent

An AI agent manages a USDC treasury on Stellar, but it cannot drain the vault:
a Soroban policy contract enforces a human-set spending cap and recipient
whitelist on-chain. Approved transfers move Stellar Testnet → Base Sepolia
over Circle CCTP v2 (Stellar domain 27). A transfer that violates the cap is
rejected by the contract, not just by the UI.

## Status

Work in progress for Stellar Hacks: Full Orbit (deadline 30 Dec 2026 03:00 WIB).
One route only. Axelar / Squid / LayerZero and the return route are roadmap,
not claimed as done.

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
