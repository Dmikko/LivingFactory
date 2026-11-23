import { createServer } from "vite";
import { api } from "../apps/api/src/server.ts";

const port = Number(process.env.PORT ?? 5173),
  apiPort = Number(process.env.API_PORT ?? 4310);
const backend = api(undefined, Number(process.env.DEMO_TICK_MS ?? 6500));
await backend.listen({ host: "127.0.0.1", port: apiPort });
const web = await createServer({
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:" + apiPort, changeOrigin: false } },
  },
});
try {
  await web.listen();
} catch (error) {
  await backend.close();
  throw error;
}
web.printUrls();
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await Promise.all([web.close(), backend.close()]);
  process.exit(0);
}
process.once("SIGTERM", close);
process.once("SIGINT", close);
