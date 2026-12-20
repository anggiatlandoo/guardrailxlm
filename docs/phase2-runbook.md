# Phase 2 runbook (testnet only)

Status 20 Dec 2026: deploy executed on Stellar testnet. Policy contract
`CDPE3U4QXSQ5PJBKPJDKGI54CI5FPPOFUB3MOT6O5TR4273H35FVYPIP`, deploy tx
`718519d236b9d89753cfef94355880e72138c4f5bf0ef38eb348fd926396ff7f`,
init/whitelist/trustline SUCCESS, over-cap (#4) and non-whitelist (#5)
authorize rejected in simulation. Burn pending faucet USDC.
Verified read-only: repo private, Iris fee quote 27→6 minimumFee 0
(finality 1000 and 2000), USDC issuer account exists on testnet Horizon,
WASM release built (22K, sha256
4a44b9c42f45b3d12c561c6760ddcac48a53b0c71c171e97d517bdbd2f6e9da7),
worker typecheck passes.

## Run

```bash
cd worker && npm install
node scripts/phase2.mjs deploy   # Friendbot admin+agent, upload WASM,
                                 # create contract, init cap 5 USDC/24h,
                                 # whitelist EVM recipient, agent USDC
                                 # trustline, over-cap + non-whitelist
                                 # rejection simulations (contract errors)
node scripts/phase2.mjs status   # addresses + balances (no secrets)
# faucet: faucet.circle.com -> USDC -> Stellar Testnet -> agent address
#         (20 USDC/2h, no account, reCAPTCHA; trustline must exist first)
node scripts/phase2.mjs burn     # authorize 1 USDC, approve,
                                 # deposit_for_burn maxFee=0, poll Iris
# faucet Base Sepolia ETH to evmRecipient (QuickNode: no account/mainnet
# balance for base drip; CDP/Superchain need sign-in; Alchemy needs
# 0.001 mainnet ETH)
node scripts/phase2.mjs receive  # receiveMessage + policy mark_settled
```

Disposable secrets live only in `/tmp/guardrailxlm-state.json` (0600),
never printed or committed; delete it after SETTLED. Rejection proof is a
simulation error from the contract (tx does not reach the ledger) unless
a forced-submit variant is added later — report it as simulation, honestly.

Kill criteria: first CCTP burn must land by end of 22 Dec 2026 WIB or the
third project stops (see plan).
