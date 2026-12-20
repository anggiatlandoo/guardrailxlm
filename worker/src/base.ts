import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { CONFIG } from "./config.js";
import type { Attestation } from "./iris.js";

const ABI = [
  {
    type: "function",
    name: "receiveMessage",
    stateMutability: "nonpayable",
    inputs: [
      { name: "message", type: "bytes" },
      { name: "attestation", type: "bytes" },
    ],
    outputs: [{ name: "success", type: "bool" }],
  },
] as const;

/** Mint on Base Sepolia. Anyone may relay; USDC goes to the burn's recipient. */
export async function receiveOnBase(att: Attestation): Promise<`0x${string}`> {
  const pk = process.env.BASE_RELAYER_PRIVATE_KEY;
  if (!pk) throw new Error("BASE_RELAYER_PRIVATE_KEY not set");
  const account = privateKeyToAccount(pk as `0x${string}`);
  const client = createWalletClient({
    account,
    chain: baseSepolia,
    transport: http(CONFIG.baseSepoliaRpc),
  });
  return client.writeContract({
    address: CONFIG.messageTransmitterV2,
    abi: ABI,
    functionName: "receiveMessage",
    args: [att.message, att.attestation],
  });
}
