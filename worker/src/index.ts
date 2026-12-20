import * as StellarSdk from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import type { Intent, TransferRecord } from "./config.js";
import { authorizeOnChain, burnUsdc, markSettled } from "./stellar.js";
import { pollAttestation, quoteMaxFee } from "./iris.js";
import { receiveOnBase } from "./base.js";

const STATE_FILE = new URL("../state.json", import.meta.url).pathname;

function loadState(): TransferRecord | null {
  return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : null;
}
function saveState(r: TransferRecord) {
  r.updatedAt = new Date().toISOString();
  writeFileSync(STATE_FILE, JSON.stringify(r, null, 2) + "\n");
  console.log(`[${r.state}]`, JSON.stringify(r));
}

/**
 * One transfer at a time, idempotent by intent hash.
 * Policy authorization happens on-chain BEFORE any burn; if the cap or
 * whitelist rejects, nothing moves.
 */
export async function runIntent(intent: Intent): Promise<TransferRecord> {
  const key = createHash("sha256").update(JSON.stringify(intent)).digest("hex");
  const existing = loadState();
  if (existing && existing.state !== "SETTLED" && existing.state !== "FAILED") {
    if (existing.idempotencyKey === key) return resume(existing);
    throw new Error(`transfer ${existing.idempotencyKey} still ${existing.state}; refusing a second one`);
  }
  const record: TransferRecord = {
    idempotencyKey: key,
    state: "PENDING",
    intent,
    updatedAt: new Date().toISOString(),
  };
  saveState(record);
  return resume(record);
}

async function resume(record: TransferRecord): Promise<TransferRecord> {
  const secret = process.env.AGENT_STELLAR_SECRET;
  if (!secret) throw new Error("AGENT_STELLAR_SECRET not set");
  const agent = StellarSdk.Keypair.fromSecret(secret);
  const amount = BigInt(record.intent.amount);
  if (amount % 10n !== 0n) throw new Error("amount must be a multiple of 10 stroops (CCTP 6 decimals)");

  try {
    if (record.state === "PENDING") {
      const auth = await authorizeOnChain(agent, amount, record.intent.recipient);
      record.policyTransferId = Number(auth.transferId);
      record.state = "AUTHORIZED";
      saveState(record);
    }
    if (record.state === "AUTHORIZED") {
      const maxFee = await quoteMaxFee();
      record.burnTxHash = await burnUsdc(agent, amount, record.intent.recipient, maxFee);
      record.state = "IN_TRANSIT";
      saveState(record);
    }
    if (record.state === "IN_TRANSIT") {
      const att = await pollAttestation(record.burnTxHash!);
      record.mintTxHash = await receiveOnBase(att);
      await markSettled(agent, BigInt(record.policyTransferId!));
      record.state = "SETTLED";
      saveState(record);
    }
    return record;
  } catch (e) {
    record.state = "FAILED";
    saveState(record);
    throw e;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const intent: Intent = JSON.parse(process.argv[2] ?? "{}");
  runIntent(intent).catch((e) => {
    console.error("FAILED:", e.message);
    process.exit(1);
  });
}
