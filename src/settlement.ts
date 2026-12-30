import { ed25519 } from "@noble/curves/ed25519.js";
import { fromBase58, fromBase64 } from "./encoding.js";
import type { Receipt } from "./receipt.js";
import { parseTransfer, type Transfer } from "./transfer.js";

/** What Solana's `getTransaction` returns with `encoding: "base64"`. */
export interface RpcTransaction {
  slot: number;
  blockTime?: number | null;
  meta: { err: unknown; fee: number; preBalances: number[]; postBalances: number[] } | null;
  transaction: [string, "base64"];
}

export interface Settlement {
  settled: boolean;
  transfer: Transfer;
  checks: {
    /** The transaction ran without an error. */
    succeeded: boolean;
    /** The payer's Ed25519 signature is valid for these bytes. */
    walletSignature: boolean;
    /** The recipient's balance rose by the amount. */
    balance: boolean;
    /** Same recipient, amount and bytes as the receipt. Only with a receipt. */
    receipt?: boolean;
  };
}

/** Splits a serialized transaction into its signatures and its message. */
export function splitTransaction(bytes: Uint8Array): { signatures: Uint8Array[]; message: Uint8Array } {
  const count = bytes[0] ?? 0;
  if (count < 1 || count > 12 || bytes.length <= 1 + count * 64) throw new Error("This isn't a Solana transaction.");
  return {
    signatures: Array.from({ length: count }, (_, i) => bytes.slice(1 + i * 64, 65 + i * 64)),
    message: bytes.slice(1 + count * 64),
  };
}

/** Whether the payer's Ed25519 signature is valid for the message. */
export function checkSignature({ signatures, message }: { signatures: Uint8Array[]; message: Uint8Array }): boolean {
  try {
    const { sender } = parseTransfer(message, { maxPriorityFee: 1n << 63n });
    return ed25519.verify(signatures[0]!, message, fromBase58(sender));
  } catch {
    return false; // malformed signature or message
  }
}

/**
 * Checks a transaction that your RPC provider reports as finalized. Ask for it
 * with `commitment: "finalized"`; finality itself is the provider's word.
 */
export function checkSettlement(tx: RpcTransaction, receipt?: Receipt): Settlement {
  const { signatures, message } = splitTransaction(fromBase64(tx.transaction[0]));
  const { recipientIndex, ...transfer } = parseTransfer(message, { maxPriorityFee: 1n << 63n });
  const { meta } = tx;
  const checks: Settlement["checks"] = {
    succeeded: meta !== null && meta.err === null,
    walletSignature: checkSignature({ signatures, message }),
    balance: meta !== null &&
      BigInt(meta.postBalances[recipientIndex] ?? 0) - BigInt(meta.preBalances[recipientIndex] ?? 0) === BigInt(transfer.amount),
  };
  if (receipt) {
    const i = receipt.intent;
    checks.receipt = i.recipient === transfer.recipient && i.asset === transfer.asset &&
      i.amount === transfer.amount && i.transaction === transfer.transaction;
  }
  return { settled: Object.values(checks).every(Boolean), transfer, checks };
}
