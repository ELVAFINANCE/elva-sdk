import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { fromBase58, toBase58 } from "./encoding.js";

const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const MAX_COMPUTE_UNITS = 1_400_000n;

export interface Transfer {
  /** Wallet that pays, base58. */
  sender: string;
  /** Wallet that is paid, base58. */
  recipient: string;
  asset: "SOL";
  /** Lamports, as a decimal string. */
  amount: string;
  /** Highest priority fee the message allows, in lamports. */
  priorityFee: string;
  /** SHA-256 of the exact message bytes, hex. */
  transaction: string;
}

/** SHA-256 of a serialized Solana message, as hex. */
export const hashTransaction = (message: Uint8Array): string => bytesToHex(sha256(message));

/**
 * Reads a SOL transfer out of the exact message bytes a wallet will sign.
 *
 * Accepts one System Program transfer, with optional compute budget
 * instructions. Everything else throws, so an extra instruction can't hide
 * behind an ordinary-looking payment. Reader.lean in Elva's Lean model proves
 * rules for a model of this function.
 */
export function readTransfer(message: Uint8Array, options: { maxPriorityFee?: bigint } = {}): Transfer {
  const { recipientIndex: _, ...transfer } = parseTransfer(message, options);
  return transfer;
}

/** @internal Also returns where the recipient sits in the account list. */
export function parseTransfer(
  message: Uint8Array,
  { maxPriorityFee = 100_000n }: { maxPriorityFee?: bigint } = {},
): Transfer & { recipientIndex: number } {
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  let at = 0;
  const take = (n: number): Uint8Array => {
    if (at + n > message.length) throw new Error("The transaction message is cut short.");
    return message.subarray(at, (at += n));
  };
  const byte = (): number => take(1)[0]!;
  // Up to 65,535, and only in its shortest form, as Solana reads it. A longer form would be a second way to write the same payment.
  const length = (): number => {
    let value = 0;
    for (let shift = 0; shift < 21; shift += 7) {
      const b = byte();
      value |= (b & 127) << shift;
      if (b < 128) {
        if ((b === 0 && shift > 0) || value > 65_535) break;
        return value;
      }
    }
    throw new Error("The transaction message has an invalid length.");
  };

  const versioned = message.length > 0 && message[0]! >= 128;
  if (versioned && byte() !== 128) throw new Error("Only legacy and version 0 messages are supported.");

  const signers = byte();
  const readonlySigners = byte();
  const readonlyOthers = byte();
  if (signers !== 1) throw new Error("Expected exactly one signer.");
  const keys = Array.from({ length: length() }, () => toBase58(take(32)));
  if (readonlySigners !== 0 || 1 + readonlyOthers > keys.length) throw new Error("The transaction message has an invalid header.");
  if (new Set(keys).size !== keys.length) throw new Error("The transaction message lists an account twice.");
  take(32); // recent blockhash

  let transfer: { sender: string; recipient: string; recipientIndex: number; amount: bigint } | undefined;
  let unitPrice: bigint | undefined;
  let unitLimit: bigint | undefined;

  for (let left = length(); left > 0; left--) {
    const programIndex = byte();
    const program = keys[programIndex];
    const accounts = [...take(length())];
    if (programIndex === 0 || !program || accounts.some((a) => a >= keys.length))
      throw new Error("The transaction names an account that it doesn't list.");
    const size = length();
    const start = at;
    const data = take(size);

    if (program === SYSTEM_PROGRAM) {
      if (size !== 12 || view.getUint32(start, true) !== 2 || accounts.length !== 2)
        throw new Error("The transaction calls the System Program for something other than a transfer.");
      if (transfer) throw new Error("The transaction holds more than one transfer.");
      const sender = keys[accounts[0]!];
      const recipient = keys[accounts[1]!];
      if (!recipient || accounts[0] !== 0 || !sender) throw new Error("The transfer names an unexpected account.");
      if (accounts[1]! + readonlyOthers >= keys.length) throw new Error("The transfer pays an account that the transaction can't change.");
      transfer = { sender, recipient, recipientIndex: accounts[1]!, amount: view.getBigUint64(start + 4, true) };
    } else if (program === COMPUTE_BUDGET && data[0] === 2 && size === 5) {
      if (unitLimit !== undefined) throw new Error("The transaction sets its fee twice.");
      unitLimit = BigInt(view.getUint32(start + 1, true));
    } else if (program === COMPUTE_BUDGET && data[0] === 3 && size === 9) {
      if (unitPrice !== undefined) throw new Error("The transaction sets its fee twice.");
      unitPrice = view.getBigUint64(start + 1, true);
    } else {
      throw new Error(`The transaction calls a program Elva can't read: ${program}.`);
    }
  }

  if (versioned && length() !== 0) throw new Error("Address lookup tables are not supported.");
  if (at !== message.length) throw new Error("The transaction message has extra bytes at the end.");
  if (!transfer) throw new Error("The transaction holds no SOL transfer.");

  const priorityFee = ((unitPrice ?? 0n) * (unitLimit ?? MAX_COMPUTE_UNITS) + 999_999n) / 1_000_000n;
  if (priorityFee > maxPriorityFee)
    throw new Error(`The priority fee can reach ${priorityFee} lamports, above the limit of ${maxPriorityFee}.`);

  return {
    sender: transfer.sender,
    recipient: transfer.recipient,
    asset: "SOL",
    amount: transfer.amount.toString(),
    priorityFee: priorityFee.toString(),
    transaction: hashTransaction(message),
    recipientIndex: transfer.recipientIndex,
  };
}

/** Builds the legacy message for a plain SOL transfer. The sender pays the network fee. */
export function buildTransferMessage(input: {
  sender: string;
  recipient: string;
  /** Lamports. */
  amount: bigint | string;
  recentBlockhash: string;
}): Uint8Array {
  const sender = address(input.sender);
  const recipient = address(input.recipient);
  if (input.sender === input.recipient) throw new Error("Sender and recipient are the same wallet.");
  const amount = BigInt(input.amount);
  if (amount <= 0n || amount >= 1n << 64n) throw new Error("Amount must fit in 64 bits and be above zero.");
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true);
  view.setBigUint64(4, amount, true);
  return Uint8Array.from([
    1, 0, 1, // one signer, one read-only account (the System Program)
    3, ...sender, ...recipient, ...address(SYSTEM_PROGRAM),
    ...address(input.recentBlockhash),
    1, 2, 2, 0, 1, 12, ...data,
  ]);
}

function address(value: string): Uint8Array {
  const bytes = fromBase58(value);
  if (bytes.length !== 32) throw new Error(`Not a 32-byte Solana address: ${value}`);
  return bytes;
}
