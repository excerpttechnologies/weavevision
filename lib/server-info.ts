import { authConfigured } from "./auth";
import { databaseMode } from "./db";
import { hasOpenAIKey, imageModel, visionModel } from "./openai";
import { getImageModelPricing } from "./pricing";
import { storageMode } from "./storage";

export function getServerInfo() {
  return {
    openaiConfigured: hasOpenAIKey(),
    imageModel: imageModel(),
    visionModel: visionModel(),
    pricing: getImageModelPricing(imageModel()),
    storage: storageMode(),
    database: databaseMode(),
    authConfigured: authConfigured(),
    r2Configured: storageMode() === "r2",
  };
}
