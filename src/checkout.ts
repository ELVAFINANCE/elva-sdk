import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { encodeParts, fromBase64 } from "./encoding.js";
import { PolicyError, receiptBytes, type Network, type PublicKey, type Receipt, type Signatures, type Signer } from "./receipt.js";

const DOMAIN = "elva/order/v1";
const CONTEXT = utf8ToBytes("elva/receipt/v1"); // the signer's fixed context; DOMAIN keeps the two messages apart

/** An order that a merchant created on the server that signs receipts. */
export interface MerchantOrder {
  id: string;
  /** Who created it, as the server knows them. */
  merchant: { id: string; name: string };
  network: Network;
  /** The merchant's wallet, base58. */
  recipient: string;
  /** Lamports, as a decimal string. */
  amount: string;
  /** Unix time in seconds. */
  createdAt: number;
  expiresAt: number;
}

/**
 * The server's statement that an authenticated merchant created this order and
 * that one receipt belongs to it. A receipt without a proof says nothing about a merchant.
 */
export interface OrderProof {
  version: 1;
  order: MerchantOrder;
  /** SHA-256 of the receipt it belongs to, hex. */
  receipt: string;
  signatures: Signatures;
}

/** SHA-256 of what a receipt's signatures cover, hex. */
export const hashReceipt = (receipt: Receipt): string => bytesToHex(sha256(receiptBytes(receipt)));

const orderBytes = ({ version, order: o, receipt }: Omit<OrderProof, "signatures">): Uint8Array =>
  encodeParts([DOMAIN, String(version), o.id, o.merchant.id, o.merchant.name, o.network, o.recipient, o.amount,
    String(o.createdAt), String(o.expiresAt), receipt]);

const pays = (order: MerchantOrder, { intent: i }: Receipt): boolean =>
  i.network === order.network && i.asset === "SOL" && i.recipient === order.recipient && i.amount === order.amount && i.expiresAt <= order.expiresAt;

/**
 * Binds a receipt to a merchant's order. Call it only for orders that your
 * server stored after it checked who the merchant is.
 */
export function signOrder(order: MerchantOrder, receipt: Receipt, signer: Signer): OrderProof {
  if (!pays(order, receipt)) throw new PolicyError([{ field: "transaction", message: "The receipt doesn't pay this order, or it outlives it." }]);
  const { id, merchant, network, recipient, amount, createdAt, expiresAt } = order;
  const body = {
    version: 1 as const,
    order: { id, merchant: { id: merchant.id, name: merchant.name }, network, recipient, amount, createdAt, expiresAt },
    receipt: hashReceipt(receipt),
  };
  return { ...body, signatures: signer.sign(orderBytes(body)) };
}

/**
 * Checks that a proof belongs to this receipt and was signed by `publicKey`.
 * It doesn't check the receipt itself: use `verifyReceipt` for that.
 */
export function verifyOrder(proof: OrderProof, receipt: Receipt, publicKey: PublicKey): {
  valid: boolean;
  checks: { order: boolean; receipt: boolean; ed25519: boolean; mldsa65: boolean };
} {
  const attempt = (check: () => boolean): boolean => {
    try {
      return proof?.version === 1 && check();
    } catch {
      return false; // malformed proof, key or signature
    }
  };
  const checks = {
    order: attempt(() => pays(proof.order, receipt)),
    receipt: attempt(() => proof.receipt === hashReceipt(receipt)),
    ed25519: attempt(() => ed25519.verify(fromBase64(proof.signatures.ed25519), orderBytes(proof), fromBase64(publicKey.ed25519), { zip215: false })),
    mldsa65: attempt(() => ml_dsa65.verify(fromBase64(proof.signatures.mldsa65), orderBytes(proof), fromBase64(publicKey.mldsa65), { context: CONTEXT })),
  };
  return { valid: Object.values(checks).every(Boolean), checks };
}
