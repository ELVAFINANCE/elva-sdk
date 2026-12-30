import {
  buildTransferMessage, createSigner, generateSeed,
  issueReceipt, readTransfer, verifyReceipt,
} from "elva-sdk";

const SHOP = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const signer = createSigner(generateSeed());

// The transaction your checkout would normally build
const messageBytes = buildTransferMessage({
  sender: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
  recipient: SHOP,
  amount: 2_500_000_000n, // lamports, so 2.5 SOL
  recentBlockhash: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
});

const { recipient, asset, amount, transaction } = readTransfer(messageBytes);
const intent = {
  network: "solana:mainnet",
  recipient, asset, amount, transaction,
  expiresAt: Math.floor(Date.now() / 1000) + 300,
};
const policy = {
  networks: ["solana:mainnet"],
  maxAmount: { SOL: "5000000000" },
  recipients: [SHOP],
};

const receipt = issueReceipt(intent, policy, signer);
console.log(verifyReceipt(receipt, intent, signer.publicKey));
