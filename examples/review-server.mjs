// A small review server. It needs Node.js 20.19 or newer and elva-sdk, nothing else.
import { createServer } from "node:http";
import { createSigner, fromBase64, generateSeed, reviewOrder } from "elva-sdk";

const seed = process.env.ELVA_SEED ? fromBase64(process.env.ELVA_SEED) : generateSeed();
if (!process.env.ELVA_SEED) console.log("No ELVA_SEED is set, so this key lasts only until you stop the server.");
const signer = createSigner(seed);

// Replace this with your database. The server decides the price and the wallet, never the customer.
const orders = new Map([
  ["1042", { network: "solana:devnet", recipient: "So11111111111111111111111111111111111111112", amount: "10000000" }],
]);

async function readJson(request) {
  let text = "";
  for await (const chunk of request) if ((text += chunk).length > 10_000) throw new Error("The request is too large.");
  return JSON.parse(text);
}

const server = createServer(async (request, response) => {
  const answer = (status, data) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
  try {
    if (request.method === "GET" && request.url === "/key") return answer(200, signer.publicKey);
    if (request.method !== "POST" || request.url !== "/review") return answer(404, { error: "Not found." });
    const { orderId, message } = await readJson(request);
    const order = orders.get(orderId);
    if (!order) return answer(404, { error: "There is no such order." });
    answer(200, { receipt: reviewOrder(fromBase64(message), order, signer) });
  } catch (error) {
    answer(error.name === "PolicyError" ? 422 : 400, { error: error.message });
  }
});
server.listen(Number(process.env.PORT ?? 8787), "127.0.0.1", () => console.log(`Listening on http://localhost:${server.address().port}`));
