import test from "node:test";
import assert from "node:assert/strict";
import { ed25519 } from "@noble/curves/ed25519.js";
import {
  ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage,
} from "@solana/web3.js";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import * as elva from "../dist/index.js";
import { useReceipt } from "../dist/react.js";

const now = 1_800_000_000;
const sender = Keypair.generate().publicKey;
const shop = Keypair.generate().publicKey;
const blockhash = Keypair.generate().publicKey.toBase58();
const pay = (lamports = 2_500_000_000, to = shop) =>
  SystemProgram.transfer({ fromPubkey: sender, toPubkey: to, lamports });
const legacy = (...ix) => {
  const tx = new Transaction({ feePayer: sender, blockhash, lastValidBlockHeight: 1 }).add(...ix);
  return new Uint8Array(tx.serializeMessage());
};

const policy = { networks: ["solana:mainnet"], maxAmount: { SOL: "5000000000" }, recipients: [shop.toBase58()] };
const signer = elva.createSigner(elva.generateSeed());
const intentFor = (bytes) => {
  const { recipient, asset, amount, transaction } = elva.readTransfer(bytes);
  return { network: "solana:mainnet", recipient, asset, amount, transaction, expiresAt: now + 300 };
};
const intent = intentFor(legacy(pay()));
const failed = (r) => Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k);

test("builds the same message bytes as @solana/web3.js", () => {
  const mine = elva.buildTransferMessage({
    sender: sender.toBase58(), recipient: shop.toBase58(), amount: 2_500_000_000n, recentBlockhash: blockhash,
  });
  assert.deepEqual(mine, legacy(pay()));
});

test("reads legacy and version 0 transfers", () => {
  const v0 = new TransactionMessage({ payerKey: sender, recentBlockhash: blockhash, instructions: [pay()] })
    .compileToV0Message().serialize();
  for (const bytes of [legacy(pay()), v0]) {
    const t = elva.readTransfer(bytes);
    assert.equal(t.sender, sender.toBase58());
    assert.equal(t.recipient, shop.toBase58());
    assert.equal(t.amount, "2500000000");
  }
});

test("reads the priority fee and refuses a high one", () => {
  const fee = (microLamports) => legacy(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports }), pay());
  assert.equal(elva.readTransfer(fee(5_000_000)).priorityFee, "5000");
  assert.throws(() => elva.readTransfer(fee(5_000_000_000)), /priority fee/);
});

test("refuses hidden instructions and damaged messages", () => {
  const good = legacy(pay());
  assert.throws(() => elva.readTransfer(legacy(pay(), pay(1, Keypair.generate().publicKey))), /more than one/);
  assert.throws(() => elva.readTransfer(legacy(pay(), SystemProgram.assign({ accountPubkey: sender, programId: shop }))), /other than a transfer/);
  assert.throws(() => elva.readTransfer(legacy(pay(), {
    programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [], data: Buffer.from("hi"),
  })), /can't read/);
  assert.throws(() => elva.readTransfer(good.slice(0, -1)));
  assert.throws(() => elva.readTransfer(Uint8Array.from([...good, 0])), /extra bytes/);
  assert.throws(() => elva.readTransfer(new Uint8Array()));
});

test("a receipt passes all eight checks, also after JSON", () => {
  const receipt = JSON.parse(JSON.stringify(elva.issueReceipt(intent, policy, signer, now)));
  const r = elva.verifyReceipt(receipt, intent, signer.publicKey, now);
  assert.equal(r.valid, true);
  assert.equal(Object.keys(r.checks).length, 8);
});

test("each changed field fails its own check", () => {
  const receipt = elva.issueReceipt(intent, policy, signer, now);
  const changes = {
    network: "solana:devnet", recipient: sender.toBase58(), asset: "USDC", amount: "1",
    transaction: "0".repeat(64), expiresAt: now + 301,
  };
  for (const [k, v] of Object.entries(changes)) {
    const r = elva.verifyReceipt(receipt, { ...intent, [k]: v }, signer.publicKey, now);
    assert.equal(r.valid, false);
    assert.deepEqual(failed(r), [k === "expiresAt" ? "expiry" : k]);
  }
  assert.deepEqual(failed(elva.verifyReceipt(receipt, intent, signer.publicKey, now + 300)), ["expiry"]);
});

test("editing the receipt breaks both signatures", () => {
  const receipt = elva.issueReceipt(intent, policy, signer, now);
  for (const edit of [{ issuedAt: now + 1 }, { policy: "0".repeat(64) }])
    assert.deepEqual(failed(elva.verifyReceipt({ ...receipt, ...edit }, intent, signer.publicKey, now)), ["ed25519", "mldsa65"]);
  const other = { ...intent, amount: "1" };
  assert.deepEqual(failed(elva.verifyReceipt({ ...receipt, intent: other }, other, signer.publicKey, now)), ["ed25519", "mldsa65"]);
});

test("ML-DSA-65 stops a forger who holds a broken Ed25519 key", () => {
  const secret = ed25519.utils.randomSecretKey();
  const publicKey = { ...signer.publicKey, ed25519: elva.toBase64(ed25519.getPublicKey(secret)) };
  const real = elva.issueReceipt(intent, policy, signer, now);
  const stolen = { ...intent, recipient: sender.toBase58() };
  const forged = { ...real, intent: stolen };
  forged.signatures = { ...real.signatures, ed25519: elva.toBase64(ed25519.sign(elva.receiptBytes(forged), secret)) };
  assert.deepEqual(failed(elva.verifyReceipt(forged, stolen, publicKey, now)), ["mldsa65"]);
});

test("malformed receipts fail instead of throwing", () => {
  for (const bad of [null, {}, { version: 1, intent }, { version: 1, intent, signatures: { ed25519: "?", mldsa65: "" } }])
    assert.equal(elva.verifyReceipt(bad, intent, signer.publicKey, now).valid, false);
});

test("the policy refuses what it doesn't allow", () => {
  const fields = (change) => elva.reviewIntent({ ...intent, ...change }, policy, now).map((p) => p.field);
  assert.deepEqual(fields({}), []);
  assert.deepEqual(fields({ network: "solana:devnet" }), ["network"]);
  assert.deepEqual(fields({ recipient: sender.toBase58() }), ["recipient"]);
  assert.deepEqual(fields({ asset: "toString" }), ["asset"]);
  for (const amount of ["5000000001", "0", "-1", "1.5", "1e3"]) assert.deepEqual(fields({ amount }), ["amount"]);
  assert.deepEqual(fields({ expiresAt: now }), ["expiresAt"]);
  assert.deepEqual(fields({ expiresAt: now + 601 }), ["expiresAt"]);
  assert.throws(() => elva.issueReceipt({ ...intent, amount: "9000000000" }, policy, signer, now), elva.PolicyError);
});

test("the same seed gives the same signer", () => {
  const seed = elva.generateSeed();
  assert.deepEqual(elva.createSigner(seed).publicKey, elva.createSigner(seed).publicKey);
  assert.throws(() => elva.createSigner(new Uint8Array(31)));
});

test("sealed messages open only with the right key and unchanged", () => {
  const keys = elva.createSealingKeys();
  const text = new TextEncoder().encode("Invoice 1042");
  const env = elva.seal(text, keys.publicKey);
  assert.deepEqual(elva.open(env, keys.secretKey), text);
  assert.throws(() => elva.open(env, elva.createSealingKeys().secretKey), /can't be opened/);
  const bytes = elva.fromBase64(env.ciphertext);
  bytes[0] ^= 1;
  assert.throws(() => elva.open({ ...env, ciphertext: elva.toBase64(bytes) }, keys.secretKey), /can't be opened/);
});

const payer = Keypair.generate();
const order = { network: "solana:devnet", recipient: shop.toBase58(), amount: "1000" };
const orderMessage = (amount = 1000) => elva.buildTransferMessage({
  sender: payer.publicKey.toBase58(), recipient: shop.toBase58(), amount: String(amount), recentBlockhash: blockhash,
});
const landed = (message, meta = {}) => ({
  slot: 1, meta: { err: null, fee: 5000, preBalances: [9000, 50, 1], postBalances: [3000, 1050, 1], ...meta },
  transaction: [elva.toBase64(Uint8Array.from([1, ...ed25519.sign(message, payer.secretKey.slice(0, 32)), ...message])), "base64"],
});

test("reviewOrder signs only the exact order", () => {
  const receipt = elva.reviewOrder(orderMessage(), order, signer, { now });
  const intent = elva.intentFromMessage(orderMessage(), "solana:devnet", receipt.intent.expiresAt);
  assert.equal(elva.verifyReceipt(receipt, intent, signer.publicKey, now).valid, true);
  assert.throws(() => elva.reviewOrder(orderMessage(999), order, signer, { now }), elva.PolicyError);
  assert.throws(() => elva.reviewOrder(orderMessage(), { ...order, recipient: sender.toBase58() }, signer, { now }), elva.PolicyError);
});

test("checkSettlement matches a landed transaction to its receipt", () => {
  const receipt = elva.reviewOrder(orderMessage(), order, signer, { now });
  assert.equal(elva.checkSettlement(landed(orderMessage()), receipt).settled, true);
  assert.equal(elva.checkSettlement(landed(orderMessage(), { err: "x" }), receipt).checks.succeeded, false);
  assert.equal(elva.checkSettlement(landed(orderMessage(), { postBalances: [3000, 1049, 1] })).checks.balance, false);
  assert.equal(elva.checkSettlement(landed(orderMessage(1001)), receipt).checks.receipt, false);
  const forged = landed(orderMessage());
  const bytes = elva.fromBase64(forged.transaction[0]);
  bytes[5] ^= 1;
  forged.transaction[0] = elva.toBase64(bytes);
  assert.equal(elva.checkSettlement(forged).checks.walletSignature, false);
});

test("countApprovals counts each member once", () => {
  const team = [1, 2, 3].map(() => elva.createSigner(elva.generateSeed()));
  const keys = team.map((t) => t.publicKey);
  const sign = (t) => elva.issueReceipt(intent, policy, t, now);
  assert.equal(elva.countApprovals([sign(team[0]), sign(team[0]), sign(signer)], intent, keys, now), 1);
  assert.equal(elva.countApprovals([sign(team[0]), sign(team[2])], intent, [...keys, keys[0]], now), 2);
  assert.equal(elva.countApprovals([sign(team[0])], { ...intent, amount: "1" }, keys, now), 0);
});

test("checkSignature accepts only the payer's own signature", () => {
  const secret = elva.generateSeed(), sender = elva.toBase58(ed25519.getPublicKey(secret));
  const message = elva.buildTransferMessage({ sender, recipient: elva.toBase58(elva.generateSeed()), amount: "5", recentBlockhash: elva.toBase58(elva.generateSeed()) });
  const parts = (key, m = message) => ({ signatures: [ed25519.sign(m, key)], message });
  assert.equal(elva.checkSignature(parts(secret)), true);
  assert.equal(elva.checkSignature(parts(elva.generateSeed())), false);
  assert.equal(elva.checkSignature(parts(secret, message.map((b, i) => (i === 50 ? b ^ 1 : b)))), false);
  assert.equal(elva.checkSignature({ signatures: [], message }), false);
});

test("VERSION matches the package", async () => {
  const { default: { version } } = await import("elva-sdk/package.json", { with: { type: "json" } });
  assert.equal(elva.VERSION, version);
});

test("useReceipt approves a matching payment and refuses a changed one", () => {
  const signer = elva.createSigner(elva.generateSeed()), recipient = elva.toBase58(elva.generateSeed());
  const make = (amount) => elva.buildTransferMessage({ sender: elva.toBase58(elva.generateSeed()), recipient, amount, recentBlockhash: elva.toBase58(elva.generateSeed()) });
  const message = make("5"), receipt = elva.reviewOrder(message, { network: "solana:devnet", recipient, amount: "5" }, signer);
  const state = (input) => { let seen; renderToString(createElement(() => { seen = useReceipt({ network: "solana:devnet", publicKey: signer.publicKey, ...input }); return null; })); return seen; };
  assert.equal(state({}).status, "waiting");
  assert.equal(state({ message, receipt }).status, "approved");
  assert.equal(state({ message: make("6"), receipt }).status, "refused");
  assert.match(state({ message: new Uint8Array(3), receipt }).error, /./);
});

test("an order proof ties one receipt to one merchant order", () => {
  const signer = elva.createSigner(elva.generateSeed()), other = elva.createSigner(elva.generateSeed()), recipient = elva.toBase58(elva.generateSeed()), now = 1_800_000_000;
  const order = { id: "ord_1", merchant: { id: "shop", name: "Shop" }, network: "solana:devnet", recipient, amount: "5", createdAt: now, expiresAt: now + 900, state: "created" };
  const review = () => elva.reviewOrder(elva.buildTransferMessage({ sender: elva.toBase58(elva.generateSeed()), recipient, amount: "5", recentBlockhash: elva.toBase58(elva.generateSeed()) }), order, signer, { now });
  const receipt = review(), proof = elva.signOrder(order, receipt, signer);
  assert.deepEqual(elva.verifyOrder(proof, receipt, signer.publicKey), { valid: true, checks: { order: true, receipt: true, ed25519: true, mldsa65: true } });
  assert.ok(!("state" in proof.order), "only signed fields are in the proof");
  assert.equal(elva.verifyOrder(proof, review(), signer.publicKey).checks.receipt, false);
  assert.equal(elva.verifyOrder(proof, receipt, other.publicKey).valid, false);
  for (const change of [{ id: "ord_2" }, { merchant: { id: "shop", name: "Other" } }, { amount: "6" }, { createdAt: 1 }, { expiresAt: now + 901 }])
    assert.equal(elva.verifyOrder({ ...proof, order: { ...proof.order, ...change } }, receipt, signer.publicKey).valid, false, JSON.stringify(change));
  for (const bad of [null, {}, { ...proof, version: 2 }, { ...proof, signatures: {} }]) assert.equal(elva.verifyOrder(bad, receipt, signer.publicKey).valid, false);
  assert.throws(() => elva.signOrder({ ...order, amount: "6" }, receipt, signer), elva.PolicyError);
  assert.throws(() => elva.signOrder({ ...order, expiresAt: now + 10 }, receipt, signer), elva.PolicyError);
  // The two kinds of signature can't stand in for each other.
  assert.equal(elva.verifyReceipt({ ...receipt, signatures: proof.signatures }, receipt.intent, signer.publicKey, now).valid, false);
});

test("receipts made with 0.3.0 still verify", async () => {
  const { readFileSync } = await import("node:fs");
  const { receipt, publicKey } = JSON.parse(readFileSync(new URL("./receipt-0.3.0.json", import.meta.url)));
  assert.equal(elva.verifyReceipt(receipt, receipt.intent, publicKey, receipt.issuedAt).valid, true);
});
