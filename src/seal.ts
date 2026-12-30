import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { fromBase64, toBase64 } from "./encoding.js";

const DOMAIN = utf8ToBytes("elva/seal/v1");

export interface SealingKeys {
  /** Share this. Base64. */
  publicKey: string;
  /** Keep this on the recipient's device. Base64. */
  secretKey: string;
}

export interface Envelope {
  version: 1;
  /** Hybrid ML-KEM-768 + X25519 ciphertext, base64. */
  key: string;
  nonce: string;
  ciphertext: string;
}

/** Creates a key pair for receiving sealed messages. Pass a 32-byte seed to get the same pair again. */
export function createSealingKeys(seed: Uint8Array = randomBytes(32)): SealingKeys {
  if (seed.length !== 32) throw new Error("The seed must be 32 bytes.");
  const k = ml_kem768_x25519.keygen(hkdf(sha256, seed, undefined, utf8ToBytes("elva/seal-key/v1"), 32));
  return { publicKey: toBase64(k.publicKey), secretKey: toBase64(k.secretKey) };
}

/** Encrypts bytes so that only the holder of the matching secret key can read them. */
export function seal(plaintext: Uint8Array, recipientPublicKey: string): Envelope {
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(fromBase64(recipientPublicKey));
  const nonce = randomBytes(24);
  const box = xchacha20poly1305(messageKey(sharedSecret, cipherText), nonce, DOMAIN).encrypt(plaintext);
  return { version: 1, key: toBase64(cipherText), nonce: toBase64(nonce), ciphertext: toBase64(box) };
}

/** Decrypts an envelope. Throws if it was changed or meant for another key. */
export function open(envelope: Envelope, secretKey: string): Uint8Array {
  if (envelope.version !== 1) throw new Error("Unknown envelope version.");
  try {
    const kem = fromBase64(envelope.key);
    const shared = ml_kem768_x25519.decapsulate(kem, fromBase64(secretKey));
    return xchacha20poly1305(messageKey(shared, kem), fromBase64(envelope.nonce), DOMAIN)
      .decrypt(fromBase64(envelope.ciphertext));
  } catch {
    throw new Error("This envelope can't be opened: it was changed, or it was sealed for another key.");
  }
}

const messageKey = (shared: Uint8Array, kem: Uint8Array): Uint8Array =>
  hkdf(sha256, shared, undefined, concatBytes(DOMAIN, sha256(kem)), 32);
