// Manual smoke check against a real Ollama: `pnpm tsx src/testing/real-ollama.smoke.ts <model>`
import { createAlfredAgent } from "../agent/alfred";
import { chatRoutes } from "../chat/route";
import { modelRoutes } from "../models/routes";
import { createHarness, json } from "./harness";
import { readChunks, toAssistantMessage, userMessage } from "./stream";
import "../tools";

const modelId = process.argv[2] ?? "qwen3:0.6b";
const prompt =
  process.argv[3] ?? "Remember that my name is Rajat. Then say hello in one short sentence.";
const h = await createHarness({
  agents: { alfred: createAlfredAgent() },
  routes: [modelRoutes, chatRoutes],
  env: { OLLAMA_URL: process.env.OLLAMA_URL ?? "http://127.0.0.1:11434" },
});
console.log(JSON.stringify(await (await h.request("/api/models")).json(), null, 1).slice(0, 800));
const started = Date.now();
const res = await h.request(
  "/api/chat",
  json({
    id: "t1",
    messages: [userMessage(prompt)],
    modelId,
    toolsets: ["memory"],
    timezone: "America/New_York",
  }),
);
const chunks = await readChunks(res);
const message = await toAssistantMessage(chunks);
console.log("status", res.status, "ms", Date.now() - started);
console.log(JSON.stringify(message.parts, null, 1).slice(0, 2500));
console.log("metadata", message.metadata);
const facts = await h.services.db.execute("SELECT * FROM memory_facts");
console.log("facts", facts.rows);
