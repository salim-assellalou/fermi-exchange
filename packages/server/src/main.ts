// Starts the server. Configuration comes from the environment:
//   PORT           port to listen on (default 8787)
//   DATA_DIR       where players and matches are stored (default ./data)
//   QUESTION_BANK  JSON file with the question bank (default data/bank.json, which
//                  `npm run build` makes)
//   CLIENT_DIR     built client to serve (default packages/client/dist, if it exists)
//   SECONDS        time controls offered, comma separated (default 45,60,90)
//   TRUST_PROXY    set to 1 behind a reverse proxy that sets X-Forwarded-For
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";
import { Store } from "./store.ts";
import { Vault } from "./vault.ts";

const port = Number(process.env.PORT ?? 8787);
const defaultClient = fileURLToPath(new URL("../../client/dist", import.meta.url));
const clientDir = process.env.CLIENT_DIR ?? (existsSync(defaultClient) ? defaultClient : null);
const bankPath = process.env.QUESTION_BANK ?? "data/bank.json";
if (!existsSync(bankPath)) {
  console.error(`no question bank at ${bankPath}, run \`npm run build\` first`);
  process.exit(1);
}
const vault = new Vault(bankPath);
const allowedSeconds = process.env.SECONDS?.split(",")
  .map(Number)
  .filter((n) => n > 0);
const app = createApp({
  store: new Store(process.env.DATA_DIR ?? "data"),
  vault,
  clientDir,
  allowedSeconds: allowedSeconds?.length ? allowedSeconds : undefined,
  trustProxy: process.env.TRUST_PROXY === "1",
});

app.server.listen(port, () => {
  console.log(`fermi-exchange server on http://localhost:${port} (${vault.size} questions)`);
  if (!clientDir) console.log("no built client found, run `npm run build` to serve the web app");
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    app.close().then(() => process.exit(0));
  });
}
