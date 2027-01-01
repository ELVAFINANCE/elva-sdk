/** The same damage as in ReaderVectors.lean in elva-lean. */
export function damage(base, change, at) {
  const [op, value] = change.split(" "), n = Number(value), m = [...base];
  if (op === "set") m[at] = n;
  else if (op === "insert") m.splice(at, 0, n);
  else if (op === "delete") m.splice(at, 1);
  else if (op === "cut") m.length = at;
  else if (op === "longer") m.splice(at, 1, (m[at] % 128) + 128, ...(n === 2 ? [128, 0] : [0]));
  else if (op === "repeat") m.splice(at + n, n, ...m.slice(at, at + n));
  else throw new Error(`Unknown change: ${change}`);
  return m;
}
