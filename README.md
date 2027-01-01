# Elva SDK

<p><img src="img/hero.png" alt="Know what you’re signing. Post-quantum payment receipts for Solana apps, in TypeScript." width="100%"></p>

[Website](https://www.elva.finance) · [Try it on devnet](https://www.elva.finance/wallet.html) · [Guides](https://github.com/ELVAFINANCE/elva-docs) · [Proofs](https://github.com/ELVAFINANCE/elva-lean) · [X](https://x.com/elvafinancefi)

Works in Node.js 20.19 or newer and in browsers. Your server reads the SOL transfer out of the transaction bytes, compares it with the order and signs a receipt with two signatures: Ed25519 and ML-DSA-65 (FIPS 204). Your app verifies the receipt before the customer's wallet opens.

> **Developer preview.** This code hasn't been audited. Don't rely on it alone for real money. Solana transactions themselves are still signed with Ed25519, so Elva doesn't make a wallet quantum-safe.

## The problem

A customer orders a coffee for 0.01 SOL. On the way to the wallet, something changes the amount. The two transactions look almost the same:

<p><img src="img/change.png" alt="Two transactions of 150 bytes. Four bytes differ, and the second one pays 0.10 SOL instead of 0.01." width="100%"></p>

## The check

The shop's server signed a receipt for the first transaction. Your app compares it with whatever is about to go to the wallet, down to the last byte:

<p><img src="img/check.png" alt="For 0.01 SOL all eight checks pass. For 0.10 SOL the amount and the transaction don’t match, so the app doesn’t open the wallet." width="100%"></p>

<details>
<summary>See it as a short film</summary>
<br>

<p><img src="img/film.webp" alt="Two paper receipts are compared. The one for 0.10 SOL is marked and rejected." width="100%"></p>

</details>

## The receipt

<p><img src="img/signatures.png" alt="One receipt with an Ed25519 signature of 64 bytes and an ML-DSA-65 signature of 3,309 bytes. The largest classic Solana transaction has 1,232 bytes." width="100%"></p>

## How the parts work together

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant A as Your app
    participant S as Your server
    participant W as Wallet
    participant N as Solana
    A->>S: transaction bytes
    S->>S: read the transfer, compare it with the order
    S-->>A: receipt with two signatures
    A->>A: verify all eight checks
    alt every check passes
        A->>W: ask to sign
        C->>W: approve
        W->>N: signed transaction
        S->>N: is it final?
        N-->>S: finalized transaction
        S->>S: checkSettlement, then deliver
    else one check fails
        A-->>C: the wallet stays closed
    end
```

The receipt comes first and the payment second. A receipt alone never means that somebody paid.

## See what you sign

[Transaction check](https://www.elva.finance/inspect.html) explains every step of a transaction before you sign it. This made-up airdrop promises 5,000 USDC and takes the token account:

<p><a href="https://www.elva.finance/inspect.html"><img src="img/airdrop.webp" alt="Three steps on paper receipts. The first writes a note, the second gives away your token account with everything in it, the third sends 0.002 SOL." width="100%"></a></p>

It reads the transaction in your browser and never signs. Elva's server is asked only for lookups, such as a token's decimals. Elva issues receipts only for plain SOL transfers.

## Try it

[Change the amount yourself](https://www.elva.finance/).

<p><a href="https://www.elva.finance/"><img src="img/demo.webp" alt="The demo on Elva’s website. The amount was changed, and two of eight checks fail." width="100%"></a></p>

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
