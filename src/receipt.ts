import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { encodeParts, fromBase58, fromBase64, toBase64 } from "./encoding.js";

const DOMAIN = "elva/receipt/v1";
const CONTEXT = utf8ToBytes(DOMAIN);

export type Network = "solana:mainnet" | "solana:devnet";

export interface Intent {
  network: Network;
  /** Wallet to be paid, base58. */
  recipient: string;
  /** "SOL", or a token's mint address. */
  asset: string;
  /** Smallest unit (lamports for SOL), as a decimal string. */
  amount: string;
  /** SHA-256 of the transaction message, hex. `readTransfer` returns it. */
  transaction: string;
  /** Unix time in seconds. */
  expiresAt: number;
}

export interface Policy {
  networks: Network[];
  /** Highest amount per asset, in its smallest unit. An asset not listed is refused. */
  maxAmount: Record<string, string>;
  /** Wallets that may be paid. Leave out to allow any. */
  recipients?: string[];
  /** Longest time a receipt may stay valid, in seconds. Default 600. */
  maxLifetime?: number;
}

export interface PublicKey {
  /** Base64, 32 bytes. */
  ed25519: string;
  /** Base64, 1,952 bytes. */
  mldsa65: string;
}

export interface Signer {
  publicKey: PublicKey;
  sign(message: Uint8Array): Signatures;
}

export interface Signatures {
  /** Base64, 64 bytes. */
  ed25519: string;
  /** Base64, 3,309 bytes. */
  mldsa65: string;
}

export interface Receipt {
  version: 1;
  intent: Intent;
  /** SHA-256 of the policy that approved the payment, hex. */
  policy: string;
  /** Unix time in seconds. */
  issuedAt: number;
  signatures: Signatures;
}

export type Field = keyof Intent;
export interface Problem {
  field: Field;
  message: string;
}

export class PolicyError extends Error {
  constructor(readonly problems: Problem[]) {
    super(problems.map((p) => p.message).join(" "));
    this.name = "PolicyError";
  }
}

/** 32 random bytes to create a signer or a sealing key from. Keep it secret. */
export const generateSeed = (): Uint8Array => randomBytes(32);

/** Derives an Ed25519 and an ML-DSA-65 key from one 32-byte seed. */
export function createSigner(seed: Uint8Array): Signer {
  if (seed.length !== 32) throw new Error("The seed must be 32 bytes.");
  const edSecret = hkdf(sha256, seed, undefined, utf8ToBytes("elva/signer/ed25519/v1"), 32);
  const pq = ml_dsa65.keygen(hkdf(sha256, seed, undefined, utf8ToBytes("elva/signer/ml-dsa-65/v1"), 32));
  return {
    publicKey: { ed25519: toBase64(ed25519.getPublicKey(edSecret)), mldsa65: toBase64(pq.publicKey) },
    sign: (message) => ({
      ed25519: toBase64(ed25519.sign(message, edSecret)),
      mldsa65: toBase64(ml_dsa65.sign(message, pq.secretKey, { context: CONTEXT })),
    }),
  };
}

/** The exact bytes both signatures cover. */
export function receiptBytes(r: Pick<Receipt, "version" | "intent" | "policy" | "issuedAt">): Uint8Array {
  const i = r.intent;
  return encodeParts([
    DOMAIN, String(r.version), i.network, i.recipient, i.asset, i.amount, i.transaction,
    String(i.expiresAt), r.policy, String(r.issuedAt),
  ]);
}

/** Checks a payment against your policy. Returns every problem; an empty list means approved. */
export function reviewIntent(intent: Intent, policy: Policy, now = unixTime()): Problem[] {
  const problems: Problem[] = [];
  const add = (field: Field, message: string) => problems.push({ field, message });

  if (!policy.networks.includes(intent.network)) add("network", `The policy doesn't allow ${intent.network}.`);
  if (!isAddress(intent.recipient)) add("recipient", "The recipient isn't a Solana address.");
  else if (policy.recipients && !policy.recipients.includes(intent.recipient))
    add("recipient", "The recipient isn't on the allowed list.");

  const limit = Object.hasOwn(policy.maxAmount, intent.asset) ? policy.maxAmount[intent.asset] : undefined;
  if (limit === undefined) add("asset", `The policy sets no limit for ${intent.asset}, so it is refused.`);
  if (!/^[1-9]\d{0,19}$/.test(intent.amount)) add("amount", "The amount must be a whole number above zero.");
  else if (limit !== undefined && BigInt(intent.amount) > BigInt(limit))
    add("amount", `The amount is above the limit of ${limit}.`);

  if (!/^[0-9a-f]{64}$/.test(intent.transaction)) add("transaction", "The transaction hash must be 64 hex characters.");
  if (!Number.isSafeInteger(intent.expiresAt) || intent.expiresAt <= now) add("expiresAt", "The payment has expired.");
  else if (intent.expiresAt - now > (policy.maxLifetime ?? 600))
    add("expiresAt", `The expiry is more than ${policy.maxLifetime ?? 600} seconds away.`);
  return problems;
}

/** Reviews a payment and signs a receipt for it. Throws PolicyError if the policy refuses it. */
export function issueReceipt(intent: Intent, policy: Policy, signer: Signer, now = unixTime()): Receipt {
  const problems = reviewIntent(intent, policy, now);
  if (problems.length) throw new PolicyError(problems);
  const { network, recipient, asset, amount, transaction, expiresAt } = intent;
  const body = {
    version: 1 as const,
    intent: { network, recipient, asset, amount, transaction, expiresAt },
    policy: hashPolicy(policy),
    issuedAt: now,
  };
  return { ...body, signatures: signer.sign(receiptBytes(body)) };
}

export interface Checks {
  network: boolean;
  recipient: boolean;
  asset: boolean;
  amount: boolean;
  transaction: boolean;
  /** The expiry matches and hasn't passed. */
  expiry: boolean;
  ed25519: boolean;
  mldsa65: boolean;
}

/**
 * Compares a receipt with the payment in front of you. All eight checks must pass.
 *
 * `publicKey` has to come from somewhere you trust, such as your app's own
 * code. Never take it from whoever sent the receipt.
 */
export function verifyReceipt(
  receipt: Receipt,
  intent: Intent,
  publicKey: PublicKey,
  now = unixTime(),
): { valid: boolean; checks: Checks } {
  const signed = (receipt?.intent ?? {}) as Partial<Intent>;
  const same = (f: Field) => signed[f] !== undefined && signed[f] === intent[f];
  let bytes: Uint8Array | undefined;
  if (receipt?.version === 1 && receipt.intent) bytes = receiptBytes(receipt);

  const signature = (check: (message: Uint8Array) => boolean): boolean => {
    try {
      return bytes !== undefined && check(bytes);
    } catch {
      return false; // malformed key or signature
    }
  };

  const checks: Checks = {
    network: same("network"),
    recipient: same("recipient"),
    asset: same("asset"),
    amount: same("amount"),
    transaction: same("transaction"),
    expiry: same("expiresAt") && Number.isSafeInteger(intent.expiresAt) && now < intent.expiresAt,
    ed25519: signature((m) =>
      ed25519.verify(fromBase64(receipt.signatures.ed25519), m, fromBase64(publicKey.ed25519), { zip215: false })),
    mldsa65: signature((m) =>
      ml_dsa65.verify(fromBase64(receipt.signatures.mldsa65), m, fromBase64(publicKey.mldsa65), { context: CONTEXT })),
  };
  return { valid: Object.values(checks).every(Boolean), checks };
}

/** SHA-256 of a policy. The order of lists and keys doesn't matter. */
export function hashPolicy(p: Policy): string {
  const limits = Object.keys(p.maxAmount).sort().flatMap((k) => [k, p.maxAmount[k]!]);
  const networks = [...p.networks].sort();
  const recipients = p.recipients ? [...p.recipients].sort() : [];
  return bytesToHex(sha256(encodeParts([
    "elva/policy/v1", String(networks.length), ...networks, String(limits.length), ...limits,
    p.recipients ? String(recipients.length) : "any", ...recipients, String(p.maxLifetime ?? 600),
  ])));
}

const unixTime = (): number => Math.floor(Date.now() / 1000);

function isAddress(value: string): boolean {
  try {
    return fromBase58(value).length === 32;
  } catch {
    return false;
  }
}
