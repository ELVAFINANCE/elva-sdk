import { useMemo } from "react";
import { intentFromMessage } from "./order.js";
import { verifyReceipt, type Checks, type Network, type PublicKey, type Receipt } from "./receipt.js";

export interface ReceiptState {
  status: "waiting" | "approved" | "refused";
  checks?: Checks;
  /** Set when the transaction itself can't be read. */
  error?: string;
}

/** Verifies a receipt against the message bytes your wallet is about to sign. */
export function useReceipt(input: {
  message?: Uint8Array;
  receipt?: Receipt;
  network: Network;
  publicKey: PublicKey;
}): ReceiptState {
  const { message, receipt, network, publicKey } = input;
  return useMemo(() => {
    if (!message || !receipt) return { status: "waiting" };
    try {
      const intent = intentFromMessage(message, network, receipt.intent.expiresAt);
      const { valid, checks } = verifyReceipt(receipt, intent, publicKey);
      return { status: valid ? "approved" : "refused", checks };
    } catch (e) {
      return { status: "refused", error: e instanceof Error ? e.message : String(e) };
    }
  }, [message, receipt, network, publicKey]);
}
