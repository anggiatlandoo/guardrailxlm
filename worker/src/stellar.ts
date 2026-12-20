import * as StellarSdk from "@stellar/stellar-sdk";
import { CONFIG } from "./config.js";

const server = new StellarSdk.rpc.Server(CONFIG.stellarRpc);

async function submit(tx: any, signer: any, label: string) {
  const sim = await server.simulateTransaction(tx);
  if (StellarSdk.rpc.Api.isSimulationError(sim)) {
    throw new Error(`${label} simulation failed: ${sim.error}`);
  }
  const prepared = StellarSdk.rpc.assembleTransaction(tx, sim).build();
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`${label} send failed`);
  let result: any = await server.getTransaction(sent.hash);
  for (let i = 0; i < 60 && result.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    result = await server.getTransaction(sent.hash);
  }
  if (result.status !== "SUCCESS") throw new Error(`${label} status ${result.status}`);
  return { hash: sent.hash as string, result };
}

async function buildTx(signer: any, operation: any) {
  const account = await server.getAccount(signer.publicKey());
  return new StellarSdk.TransactionBuilder(account, {
    fee: "1000000",
    networkPassphrase: CONFIG.stellarPassphrase,
  })
    .addOperation(operation)
    .setTimeout(120)
    .build();
}

const addr = (s: string) => StellarSdk.Address.fromString(s).toScVal();
const i128 = (n: bigint) => StellarSdk.nativeToScVal(n, { type: "i128" });
const u32 = (n: number) => StellarSdk.nativeToScVal(n, { type: "u32" });

export function evmToBytes32(evm: string): Buffer {
  const raw = Buffer.from(evm.replace(/^0x/, ""), "hex");
  if (raw.length !== 20) throw new Error("recipient must be a 20-byte EVM address");
  return Buffer.concat([Buffer.alloc(12), raw]);
}

/** Ask the policy contract to authorize. Throws if cap/whitelist rejects. */
export async function authorizeOnChain(
  agent: any,
  amount: bigint,
  recipientEvm: string,
): Promise<{ hash: string; transferId: bigint }> {
  if (!CONFIG.policyContract) throw new Error("POLICY_CONTRACT not set");
  const contract = new StellarSdk.Contract(CONFIG.policyContract);
  const tx = await buildTx(
    agent,
    contract.call(
      "authorize",
      i128(amount),
      u32(CONFIG.destDomain),
      StellarSdk.nativeToScVal(evmToBytes32(recipientEvm), { type: "bytes" }),
    ),
  );
  const { hash, result } = await submit(tx, agent, "policy authorize");
  return { hash, transferId: BigInt(StellarSdk.scValToNative(result.returnValue)) };
}

/** approve + deposit_for_burn. Caller holds the USDC. */
export async function burnUsdc(
  caller: any,
  amount: bigint,
  recipientEvm: string,
  maxFee: bigint,
): Promise<string> {
  const usdc = new StellarSdk.Contract(CONFIG.usdcSac);
  const latest = await server.getLatestLedger();
  const approveTx = await buildTx(
    caller,
    usdc.call(
      "approve",
      addr(caller.publicKey()),
      addr(CONFIG.tokenMessengerMinter),
      i128(amount),
      u32(latest.sequence + 1000),
    ),
  );
  await submit(approveTx, caller, "usdc approve");

  const messenger = new StellarSdk.Contract(CONFIG.tokenMessengerMinter);
  const burnTx = await buildTx(
    caller,
    messenger.call(
      "deposit_for_burn",
      addr(caller.publicKey()),
      i128(amount),
      u32(CONFIG.destDomain),
      StellarSdk.nativeToScVal(evmToBytes32(recipientEvm), { type: "bytes" }),
      addr(CONFIG.usdcSac),
      StellarSdk.nativeToScVal(Buffer.alloc(32), { type: "bytes" }),
      i128(maxFee),
      u32(CONFIG.finalityThreshold),
    ),
  );
  const { hash } = await submit(burnTx, caller, "cctp deposit_for_burn");
  return hash;
}

export async function markSettled(agent: any, transferId: bigint): Promise<string> {
  const contract = new StellarSdk.Contract(CONFIG.policyContract);
  const tx = await buildTx(
    agent,
    contract.call("mark_settled", StellarSdk.nativeToScVal(transferId, { type: "u64" })),
  );
  const { hash } = await submit(tx, agent, "policy mark_settled");
  return hash;
}
