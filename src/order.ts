import {
  issueReceipt, PolicyError, verifyReceipt,
  type Intent, type Network, type PublicKey, type Receipt, type Signer,
} from "./receipt.js";
import { readTransfer } from "./transfer.js";

export interface Order {
  network: Network;
  /** Wallet to be paid, base58. */
  recipient: string;
  /** Exact price in lamports, as a decimal string. */
  amount: string;
}

/**
 * Reads a transaction, checks that it pays exactly this order, and signs a
 * receipt for it. Throws PolicyError when it doesn't.
 */
export function reviewOrder(
  message: Uint8Array,
  order: Order,
  signer: Signer,
  { lifetime = 300, now = Math.floor(Date.now() / 1000) }: { lifetime?: number; now?: number } = {},
): Receipt {
  const { recipient, asset, amount, transaction } = readTransfer(message);
  if (amount !== order.amount)
    throw new PolicyError([{ field: "amount", message: `The transaction pays ${amount} lamports, but the order costs ${order.amount}.` }]);
  const intent: Intent = { network: order.network, recipient, asset, amount, transaction, expiresAt: now + lifetime };
  return issueReceipt(intent, {
    networks: [order.network], maxAmount: { SOL: order.amount }, recipients: [order.recipient], maxLifetime: lifetime,
  }, signer, now);
}

/** Builds the intent from the bytes the wallet will sign, ready for `verifyReceipt`. */
export function intentFromMessage(message: Uint8Array, network: Network, expiresAt: number): Intent {
  const { recipient, asset, amount, transaction } = readTransfer(message);
  return { network, recipient, asset, amount, transaction, expiresAt };
}

/** Counts how many different team members signed a valid receipt for this payment. */
export function countApprovals(
  receipts: Receipt[],
  intent: Intent,
  members: PublicKey[],
  now = Math.floor(Date.now() / 1000),
): number {
  const distinct = [...new Map(members.map((m) => [m.mldsa65, m])).values()];
  return distinct.filter((m) => receipts.some((r) => verifyReceipt(r, intent, m, now).valid)).length;
}
