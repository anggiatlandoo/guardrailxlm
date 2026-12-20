// GuardRailXLM phase 2 — Stellar TESTNET only, disposable accounts.
// Secrets live only in /tmp state (0600), never printed, never in repo.
// Usage: node scripts/phase2.mjs deploy|status|burn|receive
import * as S from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createPublicClient, createWalletClient, http } from "viem";
import { baseSepolia } from "viem/chains";

const RPC = "https://soroban-testnet.stellar.org";
const HORIZON = "https://horizon-testnet.stellar.org";
const PASS = "Test SDF Network ; September 2015";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const MESSENGER = "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP";
const WASM = new URL("../../contracts/sentinel-policy/target/wasm32v1-none/release/sentinel_policy.wasm", import.meta.url);
const STATE = "/tmp/guardrailxlm-state.json";
const CAP = 50_000_000n; // 5 USDC, 7 decimals
const server = new S.rpc.Server(RPC);

const load = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {});
const save = (st) => { writeFileSync(STATE, JSON.stringify(st, null, 2), { mode: 0o600 }); chmodSync(STATE, 0o600); };
const addr = (s) => S.Address.fromString(s).toScVal();
const i128 = (n) => S.nativeToScVal(n, { type: "i128" });
const u32 = (n) => S.nativeToScVal(n, { type: "u32" });
const u64 = (n) => S.nativeToScVal(n, { type: "u64" });
const bytes32 = (buf) => S.nativeToScVal(buf, { type: "bytes" });
export const evmToBytes32 = (evm) => Buffer.concat([Buffer.alloc(12), Buffer.from(evm.slice(2), "hex")]);

async function friendbot(pub) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${pub}`);
  if (!r.ok) throw new Error(`friendbot ${r.status} for ${pub}`);
}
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
  if (sent.status === "ERROR") throw new Error(`${label} send ERROR ${JSON.stringify(sent.errorResult ?? "")}`);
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
    console.log(`${label}: REJECTED in simulation: ${sim.error}`);
    return { rejected: true, error: sim.error };
  }
  console.log(`${label}: simulation OK (unexpected for rejection proof)`);
  return { rejected: false };
}
async function balances(pub) {
  const r = await fetch(`${HORIZON}/accounts/${pub}`);
  if (!r.ok) return null;
  const j = await r.json();
  return j.balances.map((b) => `${b.asset_code ?? "XLM"}=${b.balance}`).join(" ");
}

async function deploy() {
  const st = load();
  if (st.policyContract) { console.log("already deployed:", st.policyContract); return status(); }
  const admin = st.adminSecret ? S.Keypair.fromSecret(st.adminSecret) : S.Keypair.random();
  const agent = st.agentSecret ? S.Keypair.fromSecret(st.agentSecret) : S.Keypair.random();
  const evmKey = st.evmKey ?? generatePrivateKey();
  const evm = privateKeyToAccount(evmKey).address;
  Object.assign(st, { adminSecret: admin.secret(), agentSecret: agent.secret(), evmKey,
    admin: admin.publicKey(), agent: agent.publicKey(), evmRecipient: evm });
  save(st);
  console.log("admin:", st.admin, "\nagent:", st.agent, "\nevmRecipient:", evm);
  if (!(await balances(st.admin))) await friendbot(st.admin);
  if (!(await balances(st.agent))) await friendbot(st.agent);
  console.log("friendbot funded. admin", await balances(st.admin), "| agent", await balances(st.agent));

  const wasm = readFileSync(WASM);
  const up = await submit(admin, S.Operation.uploadContractWasm({ wasm }), "upload-wasm");
  const wasmHash = Buffer.from(S.scValToNative(up.returnValue));
  st.wasmHash = wasmHash.toString("hex"); st.uploadTx = up.hash; save(st);

  const create = await submit(admin, S.Operation.createCustomContract({
    address: S.Address.fromString(st.admin), wasmHash, salt: randomBytes(32),
  }), "create-contract");
  st.policyContract = S.Address.fromScVal(create.returnValue).toString();
  st.deployTx = create.hash; save(st);
  console.log("policyContract:", st.policyContract);

  const policy = new S.Contract(st.policyContract);
  const init = await submit(admin, policy.call("init", addr(st.admin), addr(st.agent), i128(CAP), u64(86400n)), "init cap=5USDC/24h");
  st.initTx = init.hash;
  const wl = await submit(admin, policy.call("whitelist_add", bytes32(evmToBytes32(evm))), "whitelist_add");
  st.whitelistTx = wl.hash; save(st);

  // Agent trustline for testnet USDC (classic op via Horizon submit path in SDK rpc sendTransaction works too)
  const usdc = new S.Asset("USDC", USDC_ISSUER);
  const acct = await server.getAccount(st.agent);
  const trustTx = new S.TransactionBuilder(acct, { fee: "100000", networkPassphrase: PASS })
    .addOperation(S.Operation.changeTrust({ asset: usdc })).setTimeout(180).build();
  trustTx.sign(agent);
  const sent = await server.sendTransaction(trustTx);
  let res = await server.getTransaction(sent.hash);
  for (let i = 0; i < 45 && res.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 2000)); res = await server.getTransaction(sent.hash);
  }
  console.log(`trustline: tx=${sent.hash} status=${res.status}`);
  st.trustlineTx = sent.hash; save(st);

  // Rejection proofs (simulation; contract error, tx never reaches ledger)
  st.overCapSim = await simulateOnly(agent,
    policy.call("authorize", i128(100_000_000n), u32(6), bytes32(evmToBytes32(evm))),
    "authorize 10 USDC over cap 5");
  const stranger = "0x000000000000000000000000000000000000dEaD";
  st.nonWhitelistSim = await simulateOnly(agent,
    policy.call("authorize", i128(10_000_000n), u32(6), bytes32(evmToBytes32(stranger))),
    "authorize 1 USDC non-whitelisted");
  save(st);
  await status();
}

async function status() {
  const st = load();
  console.log(JSON.stringify({ policyContract: st.policyContract, deployTx: st.deployTx,
    initTx: st.initTx, whitelistTx: st.whitelistTx, trustlineTx: st.trustlineTx,
    admin: st.admin, agent: st.agent, evmRecipient: st.evmRecipient,
    overCapRejected: st.overCapSim?.rejected, nonWhitelistRejected: st.nonWhitelistSim?.rejected,
    burnTx: st.burnTx, mintTx: st.mintTx }, null, 2));
  if (st.agent) console.log("agent balances:", await balances(st.agent));
  if (st.admin) console.log("admin balances:", await balances(st.admin));
}

async function burn() {
  const st = load();
  const agent = S.Keypair.fromSecret(st.agentSecret);
  const amount = 10_000_000n; // 1 USDC
  console.log("agent balances before:", await balances(st.agent));
  const policy = new S.Contract(st.policyContract);
  if (!st.authorizeTx) {
    const auth = await submit(agent, policy.call("authorize", i128(amount), u32(6),
      bytes32(evmToBytes32(st.evmRecipient))), "policy authorize 1 USDC");
    st.authorizeTx = auth.hash; st.transferId = String(S.scValToNative(auth.returnValue)); save(st);
  }
  const usdc = new S.Contract(USDC_SAC);
  const latest = await server.getLatestLedger();
  const ap = await submit(agent, usdc.call("approve", addr(st.agent), addr(MESSENGER),
    i128(amount), u32(latest.sequence + 1000)), "usdc approve");
  st.approveTx = ap.hash; save(st);
  const messenger = new S.Contract(MESSENGER);
  const b = await submit(agent, messenger.call("deposit_for_burn", addr(st.agent), i128(amount),
    u32(6), bytes32(evmToBytes32(st.evmRecipient)), addr(USDC_SAC),
    bytes32(Buffer.alloc(32)), i128(0n), u32(2000)), "cctp deposit_for_burn 1 USDC maxFee=0");
  st.burnTx = b.hash; save(st);
  for (let i = 0; i < 18; i++) {
    const r = await fetch(`https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=${b.hash}`);
    const j = await r.json().catch(() => ({}));
    const m = j.messages?.[0];
    console.log(`iris poll ${i}: http=${r.status} status=${m?.status ?? "none"}`);
    if (m?.status === "complete") { st.irisMessage = m.message; st.irisAttestation = m.attestation; save(st); break; }
    await new Promise((res) => setTimeout(res, 10000));
  }
  await status();
}

async function receive() {
  const st = load();
  if (!st.irisMessage) { // one more Iris fetch
    const r = await fetch(`https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=${st.burnTx}`);
    const m = (await r.json()).messages?.[0];
    console.log("iris status:", m?.status);
    if (m?.status !== "complete") return;
    st.irisMessage = m.message; st.irisAttestation = m.attestation; save(st);
  }
  const account = privateKeyToAccount(st.evmKey);
  const pub = createPublicClient({ chain: baseSepolia, transport: http() });
  console.log("base sepolia ETH wei:", String(await pub.getBalance({ address: account.address })));
  const wallet = createWalletClient({ account, chain: baseSepolia, transport: http() });
  const hash = await wallet.writeContract({
    address: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    abi: [{ type: "function", name: "receiveMessage", stateMutability: "nonpayable",
      inputs: [{ name: "message", type: "bytes" }, { name: "attestation", type: "bytes" }],
      outputs: [{ name: "success", type: "bool" }] }],
    functionName: "receiveMessage", args: [st.irisMessage, st.irisAttestation],
  });
  console.log("receiveMessage tx:", hash);
  await pub.waitForTransactionReceipt({ hash });
  st.mintTx = hash; save(st);
  const agent = S.Keypair.fromSecret(st.agentSecret);
  const policy = new S.Contract(st.policyContract);
  const done = await submit(agent, policy.call("mark_settled", u64(BigInt(st.transferId))), "policy mark_settled");
  st.settledTx = done.hash; save(st);
  await status();
}

const cmd = process.argv[2];
if (cmd === "deploy") await deploy();
else if (cmd === "burn") await burn();
else if (cmd === "receive") await receive();
else await status();
