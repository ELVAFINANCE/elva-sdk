// Compares Reader.lean in elva-lean with the SDK's `readTransfer`. Lean decided what each message says. Nothing here repeats the model.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fromBase58, readTransfer } from "elva-sdk";
import { damage } from "./support/damage.mjs";

const hex = (bytes) => Buffer.from(bytes).toString("hex");
const read = (message) => { try { const t = readTransfer(Uint8Array.from(message)); return [hex(fromBase58(t.sender)), hex(fromBase58(t.recipient)), t.amount, t.priorityFee]; } catch { return null; } };
const rows = JSON.parse(readFileSync(new URL("reader.json", import.meta.url), "utf8")), bases = new Map(rows.filter((r) => r.length === 3).map(([i, bytes]) => [i, [...Buffer.from(bytes, "hex")]]));

test("the SDK reads every message as the model does", () => {
  let accepted = 0;
  for (const row of rows) {
    const want = row.at(-1), got = read(row.length === 3 ? bases.get(row[0]) : damage(bases.get(row[0]), row[1], row[2]));
    assert.deepEqual(got, want, JSON.stringify(row)); if (got) accepted++;
  }
  assert.equal(rows.length, 6994); assert.equal(accepted, 1186, "the messages the model accepts");
  assert.equal(rows.filter((r) => r.length === 3 && r.at(-1)).length, 4, "the undamaged messages it accepts");
});
test("a longer form of a length is refused, wherever it is", () => {
  const longer = rows.filter((r) => /^longer/.test(r[1])); assert.ok(longer.length > 400);
  const base = bases.get(0), places = [3, 132, 134, 137]; // accounts, steps, accounts of the step, data
  for (const at of places) for (const op of ["longer 1", "longer 2"]) assert.throws(() => readTransfer(Uint8Array.from(damage(base, op, at))), /invalid length/);
});
