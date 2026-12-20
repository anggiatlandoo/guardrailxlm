# CCTP route: Stellar Testnet → Base Sepolia

Verified from official Circle/Stellar docs, 20 Dec 2026.

- Domains: Stellar 27, Base Sepolia 6
- TokenMessengerMinter (Stellar testnet): `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`
- MessageTransmitter (Stellar testnet): `CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY`
- USDC SAC (Stellar testnet): `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- USDC issuer (trustline): `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- MessageTransmitterV2 (Base Sepolia): `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275`
- Iris sandbox: `https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=<hash, no 0x>`
- Fee quote: `GET /v2/burn/USDC/fees/27/6`

Flow: trustline + fund → SAC `approve` messenger → `deposit_for_burn(caller, amount, 6, mint_recipient32, usdc_sac, destination_caller32, max_fee, 2000)` → poll Iris → `receiveMessage(message, attestation)` on Base Sepolia.

Notes: Stellar USDC 7 decimals, CCTP 6 — amounts must be multiples of 10 stroops.
No Fast Transfer from Stellar; finality threshold 2000.

Sources: developers.circle.com/cctp/references/stellar-contracts,
developers.stellar.org/docs/tokens/cross-chain-transfers,
developers.circle.com/cctp/references/contract-addresses
