# Elva SDK

Post-quantum payment receipts for Solana apps, in TypeScript. Works in Node.js 20.19 or newer and in browsers.

Your server reads the SOL transfer out of the transaction bytes, compares it with the order and signs a receipt with two signatures: Ed25519 and ML-DSA-65 (FIPS 204). Your app verifies the receipt before the customer's wallet opens.

> **Developer preview.** This code hasn't been audited. Don't rely on it alone for real money. Solana transactions themselves are still signed with Ed25519, so Elva doesn't make a wallet quantum-safe.

## Install

The package isn't on npm. Install it from this repository:

```
npm install github:ELVAFINANCE/elva-sdk
```

To work on it:

```
git clone https://github.com/ELVAFINANCE/elva-sdk.git
cd elva-sdk
npm ci
npm test
```

## Use it

On your server. The price and the wallet come from your own order, never from the customer:

```js
import { createSigner, fromBase64, reviewOrder } from "elva-sdk";

const signer = createSigner(fromBase64(process.env.ELVA_SEED));
const receipt = reviewOrder(messageBytes, {
  network: "solana:devnet",
  recipient: SHOP_WALLET,
  amount: "10000000", // lamports, as text
}, signer);
```

In your app, before the wallet opens:

```js
import { intentFromMessage, verifyReceipt } from "elva-sdk";

const intent = intentFromMessage(messageBytes, "solana:devnet", receipt.intent.expiresAt);
const { valid, checks } = verifyReceipt(receipt, intent, ELVA_PUBLIC_KEY);
if (!valid) throw new Error("Don't pay.");
```

Put the public key into your app's code. Never accept a key that arrives together with a receipt.

Create a seed once and keep it on the server:

```
node -e "import('elva-sdk').then((e) => console.log(e.toBase64(e.generateSeed())))"
```

## What it can do

| Task | Functions |
| --- | --- |
| Read a transfer from transaction bytes | `readTransfer`, `buildTransferMessage`, `hashTransaction` |
| Issue and verify receipts | `reviewOrder`, `issueReceipt`, `intentFromMessage`, `verifyReceipt`, `hashPolicy`, `reviewIntent` |
| Tie a receipt to a shop's order | `signOrder`, `verifyOrder` |
| Check a finalized payment | `checkSettlement`, `checkSignature`, `splitTransaction` |
| Count approvals of a team | `countApprovals` |
| Encrypt for one reader, with ML-KEM-768 and X25519 | `createSealingKeys`, `seal`, `open` |
| Keys and encodings | `createSigner`, `generateSeed`, `toBase58`, `fromBase58`, `toBase64`, `fromBase64` |
| React | `useReceipt` from `elva-sdk/react` |

## Limits

- One SOL transfer per transaction, in legacy or version 0 format. Tokens such as USDC, address lookup tables and Solana's version 1 format are refused.
- A receipt shows that a payment fits the rules. It doesn't show who the recipient is, or that the payment was made.
- The checks run in your code. Software that skips them isn't protected.
- `checkSettlement` relies on your RPC provider for finality.

## Examples

Both run after `npm ci`:

```
node examples/quickstart.mjs
node examples/review-server.mjs
```

## Related

- [elva-docs](https://github.com/ELVAFINANCE/elva-docs): guides and the threat model
- [elva-lean](https://github.com/ELVAFINANCE/elva-lean): a Lean model of the payment rules

MIT license. Report security problems as described in [SECURITY.md](SECURITY.md).
