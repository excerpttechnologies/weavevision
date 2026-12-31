import assert from "node:assert/strict";
import { estimateGenerationCost, tokensToUsd } from "./pricing";

const gemini = estimateGenerationCost({
  model: "gemini-nano-banana-2.1",
  quality: "medium",
  size: "1024x1536",
  promptChars: 2500,
  inputImageCount: 4,
  outputCount: 1,
  usdToInr: 88,
});

assert.equal(gemini.outputTokens, 1680);
assert.ok(Math.abs(gemini.breakdown.imageOutputUsd - 0.0504) < 1e-9);
assert.ok(gemini.breakdown.totalUsd < 0.1);
assert.ok(gemini.inr < 10);

const openai = estimateGenerationCost({
  model: "gpt-image-2.6-sunburst",
  quality: "medium",
  size: "1024x1024",
  promptChars: 2500,
  inputImageCount: 4,
  outputCount: 1,
  usdToInr: 88,
});
assert.equal(openai.outputTokens, 1056);
assert.ok(Math.abs(openai.breakdown.imageOutputUsd - 0.03168) < 1e-9);

const geminiUsage = tokensToUsd(
  {
    inputTokens: 20000,
    textInputTokens: 1000,
    imageInputTokens: 19000,
    outputTokens: 1200,
    imageOutputTokens: 1120,
    textOutputTokens: 80,
  },
  "gemini-nano-banana-2.1",
);
assert.ok(Math.abs(geminiUsage.imageOutputUsd - 0.0336) < 1e-9);
assert.ok(Math.abs((geminiUsage.textOutputUsd ?? 0) - 0.0006) < 1e-9);

const openaiUsage = tokensToUsd(
  {
    inputTokens: 2000,
    textInputTokens: 1000,
    imageInputTokens: 1000,
    outputTokens: 1056,
    imageOutputTokens: 1056,
  },
  "gpt-image-2.6-sunburst",
);
assert.ok(Math.abs(openaiUsage.imageOutputUsd - 0.03168) < 1e-9);
assert.equal(openaiUsage.textOutputUsd, 0);

console.log("pricing tests passed");
