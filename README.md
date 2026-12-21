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

- Policy contract: `CB3PHJEJDMAY2SJKQKAPFSL3OG6BO5VHOU6VNTJTSVMWLNWOFOPVNNGV`
- Deploy tx: `943fbdcac457d88baad572902fa0a13a48525b1d63d02681ab940637ed9aef1d`
- Init (cap 5 USDC/24h) tx: `547f5bde35ca7c28ded8db016cdd0daf4e824f0def207448ce03422afd496b2b`
- Whitelist tx: `c68457c9b9b50df81e77be25dd71f58cac6e8e275ac8c64404d7934e78f65161`
- Agent USDC trustline tx: `a56676db7e161704d389c9896a9db7b00eb589920f5670f101170e7e7baec641`
- Rejection proofs (simulation, contract errors): authorize 10 USDC over
  the 5 USDC cap rejected `Error(Contract, #4)`; authorize 1 USDC to a
  non-whitelisted recipient rejected `Error(Contract, #5)`.
- Agent (testnet): `GAWEJETNXE3YUL654HGIZICMJRIHX5IAS6NQBM4MPLGOXHX7OZSKDSZN`
- Base Sepolia recipient: `0xe24Cf1F15704D1193918C885e9dd90E0a100C49b`
- USDC obtained by swapping testnet XLM on the Stellar DEX
  (path payment strict receive 2 USDC): tx
  `baa6594eb7a85f97eee3c356629a05035b048128810548cec1e65e9747a54d4f`
- Policy authorize 1 USDC tx:
  `6bfed58f37452f479b56759969308a62325e97ab037e57e725f05f725e52cf76`
- CCTP `deposit_for_burn` 1 USDC tx:
  `62955dae841d73fddf3272eb0c121f9d200ab1bc7406ae34331a8d048b14aa95`
- Circle Iris attestation: **complete**.
- Base Sepolia mint (`receiveMessage`) tx:
  `0x60ec36883cda1e20fae152f3e1c1eaf42c2e66d486c70b308e80c962663c25b4`
- Policy `mark_settled` tx:
  `3c9daf3862dc1d8d33804192c491e352d66cde73757a690e292e202234acdc32`

### Five verified end-to-end test cycles (21 Dec 2026)

Cycle 1 (1 USDC) plus four additional cycles of 0.5 USDC each were run
back to back. Every cycle: policy `authorize` → CCTP `deposit_for_burn` →
Circle Iris attestation complete → `receiveMessage` mint on Base Sepolia →
policy `mark_settled`, with the on-chain transfer record read back as
`Settled` and the recipient USDC balance verified after each mint.
Cumulative spend in the period: **3 of 5 USDC cap** — the cap was never
exceeded. Additional USDC was obtained by swapping testnet XLM on the
Stellar DEX (tx `77fc9561f7fb5be24df63fe6d147af18e7593bbd00023b0ca971cb2480e45143`).
Rejection proofs were re-run against the live cumulative state before the
extra cycles: authorizing 5 USDC over the remaining cap rejected
`Error(Contract, #4)`; authorizing 0.5 USDC to a non-whitelisted recipient
rejected `Error(Contract, #5)` (simulation against the live contract).
Reproduce with `worker/scripts/multi-cycle.mjs` (resumable).

| # | Amount | Policy authorize (Stellar) | CCTP burn (Stellar) | Mint (Base Sepolia) | mark_settled (Stellar) | Recipient USDC after |
|---|---|---|---|---|---|---|
| 1 | 1 USDC | `6bfed58f37452f479b56759969308a62325e97ab037e57e725f05f725e52cf76` | `62955dae841d73fddf3272eb0c121f9d200ab1bc7406ae34331a8d048b14aa95` | `0x60ec36883cda1e20fae152f3e1c1eaf42c2e66d486c70b308e80c962663c25b4` | `3c9daf3862dc1d8d33804192c491e352d66cde73757a690e292e202234acdc32` | 1 |
| 2 | 0.5 USDC | `fd5eb0a79f96085801bd692c6ad7e580365f2fb0d86cc78c237aca3fd477cdb9` | `1dd504aa22a69824f0a5a5f55692ee47364e3bb4a01039fe4b7141c89b0901a6` | `0x359d54d613fbd398d418308f3d620819d96fdd174eae7fa766c58648e6286aab` | `9a9e34f2b4d746639ef51b7ac108664e1a134dc680249c8024f58b460244d357` | 1.5 |
| 3 | 0.5 USDC | `23258a1dbf8ecf9e20b7d610b8656439c33c669dd951552a4434ad152cf68f0e` | `9472531396cd3ee07678ff229c83736a8e7861a64798dad6c25dcac3d1202261` | `0x0e6f8c90cc4921990ccf9c9b650eba9d772f5292b05c12acd7b2480fa6097edd` | `c07685dd80928b7c287af2d7ee8867bf2a5d53f73e68d89b366d7fa98eedfbc0` | 2 |
| 4 | 0.5 USDC | `2766d9ad9a68bf71ec0a1dd1b565aadf706da73ed7051efa911d69a7fc419ed0` | `1e2bdea3718ea5209d30b532968981c77a332d1fdead67e4d9c589fb476910f5` | `0xaa9b49b6cb01edff1860b9967011df46492eff00f1a8188948087e148ea9c1f1` | `fc1667d31d1f1948a9c8d47800a33beeed9e891de1474ba7582d9d2c670e1755` | 2.5 |
| 5 | 0.5 USDC | `a979d09d37bca3e827ded19e423e2a1a6bab4b21c5e00ddf3277d5249f14a2bb` | `f5ab685a6311ab8123a340b501f8d0bd512bce9e2b4b6d41bc7f488cf7c06cb1` | `0x8cf91164c6cd1e264054430a1cb80970dbbf84d80556d059dfe155c0993cf32e` | `2bdb5b0a23bad517f92a910c88ea2729170d79f680b0dd6d619078faf67b3097` | 3 |

Note: an earlier testnet deployment
(`CDPE3U4QXSQ5PJBKPJDKGI54CI5FPPOFUB3MOT6O5TR4273H35FVYPIP`) was replaced
after its disposable signer state was lost; its 20 testnet USDC are stranded
on testnet only. End-to-end route verified five times; see table above.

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

## What is real, what is not

| Part | Status |
|---|---|
| Soroban policy contract (cap + whitelist) | **Real** — Stellar Testnet, 5/5 unit tests |
| Five end-to-end cycles (authorize → CCTP burn → attestation → Base Sepolia mint → settled) | **Real** — testnet USDC, hashes above |
| Live policy tester + judge tour on the website | **Real contract, read-only simulation** — nothing submitted |
| AI agent decision-making | Worker takes a JSON intent; intelligence is the operator's, guardrails are the contract's |
| Axelar / Squid / LayerZero / return route | Roadmap — not built, not claimed |
| Mainnet funds | None — testnet only |

## Judge tour

The website's judge tour runs four read-only simulations against the live
policy contract in one click: an honest 1 USDC transfer (approved), 10 USDC
over the cap (rejected, error #4 CapExceeded), 0.5 USDC to a non-whitelisted
stranger (rejected, error #5 RecipientNotWhitelisted), and 0 USDC (rejected,
error #3 InvalidAmount). No wallet, no signing, nothing submitted.

## Security notes

- Found and fixed: the first testnet deployment was abandoned after its
  disposable signer state was lost, stranding 20 testnet USDC. The current
  deployment replaced it and completed five verified cycles.
- Known limits: one active transfer at a time; a single admin key sets cap
  and whitelist on testnet (mainnet would need multisig/timelock); no
  external audit yet. The contract is small (9 named errors) and open source.
- The website tester simulates `authorize`; simulation cannot move funds,
  and a real transfer still needs the agent signature plus a passing policy
  check on-chain.
