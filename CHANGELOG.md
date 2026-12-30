# Changelog

Until 1.0.0, a new minor version may change the API.

## 0.6.1, December 2026

No change to the functions. The version follows Elva's website.

## 0.6.0, December 2026

No change to the functions. The version follows Elva's website.

## 0.5.0, December 2026

- No changes to the SDK. The number follows the website and the server.

## 0.4.0, December 2026

- Added `signOrder`, `verifyOrder` and `hashReceipt`, and the types `MerchantOrder` and `OrderProof`. They tie a receipt to an order that an authenticated merchant created.
- Nothing was removed or changed. Receipts from 0.3.0 still verify.

## 0.3.0, December 2026

- Added `checkSignature`, which checks the payer's Ed25519 signature on a transaction.
- Added `VERSION`.
- Exported `elva-sdk/package.json`.

## 0.2.0, December 2026

- Added `reviewOrder`, `intentFromMessage`, `checkSettlement`, `countApprovals` and the React hook `useReceipt`.

## 0.1.0, December 2026

- Policies, receipts signed with Ed25519 and ML-DSA-65, `readTransfer`, and sealed messages with ML-KEM-768 and X25519.
