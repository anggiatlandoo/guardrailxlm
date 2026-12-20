export const CONFIG = {
  stellarRpc: process.env.STELLAR_RPC ?? "https://soroban-testnet.stellar.org",
  stellarPassphrase: "Test SDF Network ; September 2015",
  // Circle CCTP Stellar testnet (domain 27)
  tokenMessengerMinter: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
  usdcSac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  policyContract: process.env.POLICY_CONTRACT ?? "",
  // Base Sepolia (domain 6)
  baseSepoliaRpc: process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org",
  messageTransmitterV2: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275" as const,
  irisBase: "https://iris-api-sandbox.circle.com",
  destDomain: 6,
  finalityThreshold: 2000, // standard transfer; no Fast Transfer from Stellar
};

export interface Intent {
  action: "transfer";
  /** USDC amount in 7-decimal stroops, multiple of 10 */
  amount: string;
  /** EVM recipient 0x... on Base Sepolia */
  recipient: `0x${string}`;
  reason: string;
}

export type TransferState = "PENDING" | "AUTHORIZED" | "IN_TRANSIT" | "SETTLED" | "FAILED";

export interface TransferRecord {
  idempotencyKey: string;
  state: TransferState;
  intent: Intent;
  policyTransferId?: number;
  burnTxHash?: string;
  mintTxHash?: string;
  updatedAt: string;
}
