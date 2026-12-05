import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

// OpenRouter speaks the OpenAI Chat Completions API.
const openrouter = createOpenAICompatible({
  name: "openrouter",
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY,
  includeUsage: true,
});

export const model = openrouter(process.env.OPENROUTER_MODEL ?? "openai/gpt-6-luna");
