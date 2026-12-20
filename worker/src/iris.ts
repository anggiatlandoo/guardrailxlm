import { CONFIG } from "./config.js";

export interface Attestation {
  message: `0x${string}`;
  attestation: `0x${string}`;
}

/** Poll Circle Iris until the Stellar burn is attested. */
export async function pollAttestation(
  stellarTxHash: string,
  { timeoutMs = 30 * 60_000, intervalMs = 10_000 } = {},
): Promise<Attestation> {
  const url = `${CONFIG.irisBase}/v2/messages/27?transactionHash=${stellarTxHash.replace(/^0x/, "")}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await fetch(url);
    if (res.ok) {
      const body: any = await res.json();
      const msg = body?.messages?.[0];
      if (msg?.status === "complete" && msg.message && msg.attestation) {
        return { message: msg.message, attestation: msg.attestation };
      }
    } else if (res.status !== 404) {
      throw new Error(`Iris HTTP ${res.status}`);
    }
    if (Date.now() > deadline) throw new Error("Iris attestation timeout");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** Quote max_fee for Stellar(27) -> Base Sepolia(6), in 7-decimal units. */
export async function quoteMaxFee(): Promise<bigint> {
  const res = await fetch(`${CONFIG.irisBase}/v2/burn/USDC/fees/27/6`);
  if (!res.ok) throw new Error(`fee quote HTTP ${res.status}`);
  const body: any = await res.json();
  const fee = Array.isArray(body) ? body[0]?.minimumFee : body?.minimumFee;
  if (fee === undefined) throw new Error("fee quote shape unexpected");
  // minimumFee is in 6-decimal USDC units; convert to Stellar 7-decimal.
  return BigInt(Math.ceil(Number(fee))) * 10n;
}
