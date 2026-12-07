import { defineAgent } from "eve";
import { model } from "./lib/model";

export default defineAgent({
  model,
  modelContextWindowTokens: 128_000,
  // The assistant acts only through the desk's and kyc's actions: no shell, file or web tools.
  defaultTools: false,
  // One session per customer message (see channels/run.ts), so the window is one run's spend.
  limits: {
    sessionUsage: ({ window }) => window.inputTokens - window.cacheReadTokens >= 80_000 || window.outputTokens >= 4_000,
  },
});
