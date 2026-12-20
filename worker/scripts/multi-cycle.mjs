// GuardRailXLM multi-cycle verification — Stellar TESTNET + Base Sepolia only.
// Runs additional small authorize -> CCTP burn -> Iris attestation ->
// receiveMessage mint -> mark_settled cycles, respecting the on-chain
// cumulative cap (5 USDC / 24h). Resumable: progress is recorded in the
// private state file after every step; secrets are never printed.
// Usage: GUARDRAIL_STATE=~/workspace/private/guardrailxlm/state.json \
//        node scripts/multi-cycle.mjs [cycles] [amountUsdc]
import * as S from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { createPublicClient, createWalletClient, http } from "viem";
import { baseSepolia } from "viem/chains";

const RPC = "https://soroban-testnet.stellar.org";
const HORIZON = "https://horizon-testnet.stellar.org";
const PASS = "Test SDF Network ; September 2015";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const MESSENGER = "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP";
const TRANSMITTER = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275";
const BASE_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const STATE = process.env.GUARDRAIL_STATE;
if (!STATE) throw new Error("set GUARDRAIL_STATE to the private state file");
const CYCLES = Number(process.argv[2] ?? 4);
const AMOUNT = BigInt(Math.round(Number(process.argv[3] ?? 0.5) * 1e7)); // 7 decimals
const server = new S.rpc.Server(RPC);
const horizon = new S.Horizon.Server(HORIZON);

const load = () => JSON.parse(readFileSync(STATE, "utf8"));
const save = (st) => { writeFileSync(STATE, JSON.stringify(st, null, 2), { mode: 0o600 }); chmodSync(STATE, 0o600); };
const addr = (s) => S.Address.fromString(s).toScVal();
const i128 = (n) => S.nativeToScVal(n, { type: "i128" });
const u32 = (n) => S.nativeToScVal(n, { type: "u32" });
const u64 = (n) => S.nativeToScVal(n, { type: "u64" });
const bytes32 = (buf) => S.nativeToScVal(buf, { type: "bytes" });
const evmToBytes32 = (evm) => Buffer.concat([Buffer.alloc(12), Buffer.from(evm.slice(2), "hex")]);

async function buildTx(kp, op) {
  const account = await server.getAccount(kp.publicKey());
  return new S.TransactionBuilder(account, { fee: "1000000", networkPassphrase: PASS })
    .addOperation(op).setTimeout(180).build();
}
async function submit(kp, op, label) {
  const tx = await buildTx(kp, op);
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(`${label} sim: ${sim.error}`);
  const prepared = S.rpc.assembleTransaction(tx, sim).build();
  prepared.sign(kp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`${label} send ERROR`);
  let res = await server.getTransaction(sent.hash);
  for (let i = 0; i < 45 && res.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    res = await server.getTransaction(sent.hash);
  }
  console.log(`${label}: tx=${sent.hash} status=${res.status}`);
  if (res.status !== "SUCCESS") throw new Error(`${label} status ${res.status}`);
  return { hash: sent.hash, returnValue: res.returnValue };
}
async function simulateOnly(kp, op, label) {
  const tx = await buildTx(kp, op);
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) {
    console.log(`${label}: REJECTED ${sim.error}`);
    return { rejected: true, error: String(sim.error) };
  }
  console.log(`${label}: simulation OK (unexpected)`);
  return { rejected: false };
}
async function readContract(kp, contractId, fn, ...args) {
  const tx = await buildTx(kp, new S.Contract(contractId).call(fn, ...args));
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(`${fn} sim: ${sim.error}`);
  return S.scValToNative(sim.result.retval);
}
async function agentUsdc(pub) {
  const r = await fetch(`${HORIZON}/accounts/${pub}`);
  const j = await r.json();
  return Number(j.balances.find((b) => b.asset_code === "USDC")?.balance ?? 0);
}

const st = load();
const agent = S.Keypair.fromSecret(st.agentSecret);
const policy = new S.Contract(st.policyContract);
st.cycles ??= [];
const pub = createPublicClient({ chain: baseSepolia, transport: http() });
const evmAccount = privateKeyToAccount(st.evmKey);
const baseUsdcBalance = () => pub.readContract({
  address: BASE_USDC,
  abi: [{ type: "function", name: "balanceOf", stateMutability: "view",
    inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] }],
  functionName: "balanceOf", args: [evmAccount.address],
});

const cap = BigInt(await readContract(agent, st.policyContract, "cap"));
const spentBefore = BigInt(await readContract(agent, st.policyContract, "spent_in_period"));
console.log(`cap=${cap} spentInPeriod=${spentBefore} planned=${AMOUNT * BigInt(CYCLES)} (7-dec units)`);
if (spentBefore + AMOUNT * BigInt(CYCLES) > cap) throw new Error("planned cycles would exceed cumulative cap");

// Rejection proofs against current cumulative state (simulation only).
if (!st.multiRejectionProofs) {
  const overRemaining = cap - spentBefore + 10_000_000n; // 1 USDC over remaining
  st.multiRejectionProofs = {
    cumulativeOverCap: await simulateOnly(agent,
      policy.call("authorize", i128(overRemaining), u32(6), bytes32(evmToBytes32(st.evmRecipient))),
      `authorize ${Number(overRemaining) / 1e7} USDC over remaining cap`),
    nonWhitelist: await simulateOnly(agent,
      policy.call("authorize", i128(AMOUNT), u32(6),
        bytes32(evmToBytes32("0x000000000000000000000000000000000000dEaD"))),
      "authorize non-whitelisted recipient"),
  };
  save(st);
}

// Top up agent USDC via Stellar DEX path payment if needed.
const needed = Number(AMOUNT * BigInt(CYCLES)) / 1e7;
let bal = await agentUsdc(st.agent);
console.log(`agent USDC=${bal} needed=${needed}`);
if (bal < needed && !st.multiSwapTx) {
  const buy = Math.ceil((needed - bal) * 2) / 2 + 1; // round up + 1 buffer
  const acct = await horizon.loadAccount(st.agent);
  const tx = new S.TransactionBuilder(acct, { fee: "100000", networkPassphrase: PASS })
    .addOperation(S.Operation.pathPaymentStrictReceive({
      sendAsset: S.Asset.native(), sendMax: "100",
      destination: st.agent, destAsset: new S.Asset("USDC", USDC_ISSUER),
      destAmount: buy.toFixed(7), path: [],
    })).setTimeout(180).build();
  tx.sign(agent);
  const res = await horizon.submitTransaction(tx);
  console.log(`dex swap buy ${buy} USDC: tx=${res.hash} successful=${res.successful}`);
  st.multiSwapTx = res.hash; st.multiSwapUsdc = buy; save(st);
  bal = await agentUsdc(st.agent);
  console.log(`agent USDC after swap=${bal}`);
}
if (bal < needed) throw new Error("agent USDC still insufficient");

for (let i = 0; i < CYCLES; i++) {
  const cyc = st.cycles[i] ?? (st.cycles[i] = { amountUsdc: Number(AMOUNT) / 1e7 });
  console.log(`--- cycle ${i + 2} (overall) amount=${cyc.amountUsdc} USDC ---`);
  if (!cyc.authorizeTx) {
    const auth = await submit(agent, policy.call("authorize", i128(AMOUNT), u32(6),
      bytes32(evmToBytes32(st.evmRecipient))), "policy authorize");
    cyc.authorizeTx = auth.hash;
    cyc.transferId = String(S.scValToNative(auth.returnValue));
    save(st);
  }
  if (!cyc.burnTx) {
    const usdc = new S.Contract(USDC_SAC);
    const latest = await server.getLatestLedger();
    const ap = await submit(agent, usdc.call("approve", addr(st.agent), addr(MESSENGER),
      i128(AMOUNT), u32(latest.sequence + 1000)), "usdc approve");
    cyc.approveTx = ap.hash; save(st);
    const b = await submit(agent, new S.Contract(MESSENGER).call("deposit_for_burn",
      addr(st.agent), i128(AMOUNT), u32(6), bytes32(evmToBytes32(st.evmRecipient)),
      addr(USDC_SAC), bytes32(Buffer.alloc(32)), i128(0n), u32(2000)), "cctp deposit_for_burn");
    cyc.burnTx = b.hash; save(st);
  }
  if (!cyc.irisMessage) {
    for (let p = 0; p < 30; p++) {
      const r = await fetch(`https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=${cyc.burnTx}`);
      const m = (await r.json().catch(() => ({}))).messages?.[0];
      console.log(`iris poll ${p}: status=${m?.status ?? "none"}`);
      if (m?.status === "complete") {
        cyc.irisMessage = m.message; cyc.irisAttestation = m.attestation;
        cyc.attestation = "complete"; save(st); break;
      }
      await new Promise((res) => setTimeout(res, 10000));
    }
    if (!cyc.irisMessage) throw new Error("iris attestation not complete yet; rerun to resume");
  }
  if (!cyc.mintTx) {
    cyc.baseUsdcBefore = String(await baseUsdcBalance());
    const wallet = createWalletClient({ account: evmAccount, chain: baseSepolia, transport: http() });
    const hash = await wallet.writeContract({
      address: TRANSMITTER,
      abi: [{ type: "function", name: "receiveMessage", stateMutability: "nonpayable",
        inputs: [{ name: "message", type: "bytes" }, { name: "attestation", type: "bytes" }],
        outputs: [{ name: "success", type: "bool" }] }],
      functionName: "receiveMessage", args: [cyc.irisMessage, cyc.irisAttestation],
    });
    const receipt = await pub.waitForTransactionReceipt({ hash });
    console.log(`receiveMessage mint: tx=${hash} status=${receipt.status}`);
    if (receipt.status !== "success") throw new Error("mint receipt reverted");
    cyc.mintTx = hash;
    cyc.baseUsdcAfter = String(await baseUsdcBalance());
    save(st);
  }
  if (!cyc.settledTx) {
    const done = await submit(agent, policy.call("mark_settled", u64(BigInt(cyc.transferId))),
      "policy mark_settled");
    cyc.settledTx = done.hash; save(st);
  }
  const transfer = await readContract(agent, st.policyContract, "get_transfer", u64(BigInt(cyc.transferId)));
  cyc.policyStatus = Array.isArray(transfer.status) ? transfer.status[0] : String(transfer.status);
  save(st);
  console.log(`cycle done: transferId=${cyc.transferId} policyStatus=${cyc.policyStatus} baseUsdc ${cyc.baseUsdcBefore} -> ${cyc.baseUsdcAfter}`);
}

const spentAfter = BigInt(await readContract(agent, st.policyContract, "spent_in_period"));
console.log(`spentInPeriod after=${spentAfter} cap=${cap} agentUsdc=${await agentUsdc(st.agent)} baseUsdc=${await baseUsdcBalance()}`);
console.log(JSON.stringify(st.cycles.map(({ irisMessage, irisAttestation, ...rest }) => rest), null, 2));
