export type ProviderPricing = {
  provider: "openai" | "gemini";
  label: string;
  textInputPerMillion: number;
  imageInputPerMillion: number;
  imageOutputPerMillion: number;
  textOutputPerMillion?: number;
  imageOutputTokens?: Record<string, Record<string, number>>;
};

export const USD_TO_INR = 88;

export const PROVIDER_PRICING: Record<string, ProviderPricing> = {
  "gpt-image-2.6-sunburst": {
    provider: "openai",
    label: "GPT Image 2.6 Sunburst",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
    imageOutputTokens: {
      low: {
        "1024x1024": 272,
        "1024x1536": 408,
        "1536x1024": 400,
      },
      medium: {
        "1024x1024": 1056,
        "1024x1536": 1584,
        "1536x1024": 1568,
      },
      high: {
        "1024x1024": 4160,
        "1024x1536": 6240,
        "1536x1024": 6208,
      },
    },
  },
  "gpt-image-2.6-flare": {
    provider: "openai",
    label: "GPT Image 2.6 Flare",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
    imageOutputTokens: {
      low: {
        "1024x1024": 272,
        "1024x1536": 408,
        "1536x1024": 400,
      },
      medium: {
        "1024x1024": 1056,
        "1024x1536": 1584,
        "1536x1024": 1568,
      },
      high: {
        "1024x1024": 4160,
        "1024x1536": 6240,
        "1536x1024": 6208,
      },
    },
  },
  "gpt-image-2.5-sunburst": {
    provider: "openai",
    label: "GPT Image 2.5 Sunburst",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
    imageOutputTokens: {
      low: {
        "1024x1024": 272,
        "1024x1536": 408,
        "1536x1024": 400,
      },
      medium: {
        "1024x1024": 1056,
        "1024x1536": 1584,
        "1536x1024": 1568,
      },
      high: {
        "1024x1024": 4160,
        "1024x1536": 6240,
        "1536x1024": 6208,
      },
    },
  },
  "gpt-image-2.5-flare": {
    provider: "openai",
    label: "GPT Image 2.5 Flare",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
    imageOutputTokens: {
      low: {
        "1024x1024": 272,
        "1024x1536": 408,
        "1536x1024": 400,
      },
      medium: {
        "1024x1024": 1056,
        "1024x1536": 1584,
        "1536x1024": 1568,
      },
      high: {
        "1024x1024": 4160,
        "1024x1536": 6240,
        "1536x1024": 6208,
      },
    },
  },
  "gpt-image-2": {
    provider: "openai",
    label: "GPT Image 2",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
    imageOutputTokens: {
      low: {
        "1024x1024": 272,
        "1024x1536": 408,
        "1536x1024": 400,
      },
      medium: {
        "1024x1024": 1056,
        "1024x1536": 1584,
        "1536x1024": 1568,
      },
      high: {
        "1024x1024": 4160,
        "1024x1536": 6240,
        "1536x1024": 6208,
      },
    },
  },
  "gpt-image-1": {
    provider: "openai",
    label: "GPT Image 1",
    textInputPerMillion: 5,
    imageInputPerMillion: 10,
    imageOutputPerMillion: 40,
  },
  "gemini-nano-banana-2.1": {
    provider: "gemini",
    label: "Gemini Nano Banana 2.1",
    textInputPerMillion: 1.5,
    imageInputPerMillion: 1.5,
    imageOutputPerMillion: 30,
    textOutputPerMillion: 7.5,
    imageOutputTokens: {
      medium: {
        "1024x1024": 1120,
        "1024x1536": 1680,
        "1536x1024": 1680,
      },
    },
  },
  "imagen-3.0-generate-002": {
    provider: "gemini",
    label: "Imagen 3",
    textInputPerMillion: 0,
    imageInputPerMillion: 0,
    imageOutputPerMillion: 0,
  },
};

export const VISION_PRICING: Record<
  string,
  { provider: "openai" | "gemini"; inputPerMillion: number; outputPerMillion: number }
> = {
  "gpt-6.2-sol": { provider: "openai", inputPerMillion: 2, outputPerMillion: 10 },
  "gpt-6.2-astra": { provider: "openai", inputPerMillion: 8, outputPerMillion: 40 },
  "gpt-6.1-terra": { provider: "openai", inputPerMillion: 1, outputPerMillion: 5 },
  "gpt-6-luna": { provider: "openai", inputPerMillion: 0.1, outputPerMillion: 0.5 },
  "gpt-5.5": { provider: "openai", inputPerMillion: 5, outputPerMillion: 30 },
  "gpt-5.4": { provider: "openai", inputPerMillion: 2.5, outputPerMillion: 15 },
  "gpt-5.4-mini": { provider: "openai", inputPerMillion: 0.75, outputPerMillion: 4.5 },
  "gpt-5.2": { provider: "openai", inputPerMillion: 1.75, outputPerMillion: 14 },
  "gpt-5.1": { provider: "openai", inputPerMillion: 1.25, outputPerMillion: 10 },
  "gpt-4.1": { provider: "openai", inputPerMillion: 2, outputPerMillion: 8 },
  "gpt-4.1-mini": { provider: "openai", inputPerMillion: 0.4, outputPerMillion: 1.6 },
  "gpt-4o": { provider: "openai", inputPerMillion: 2.5, outputPerMillion: 10 },
  "gpt-4o-mini": { provider: "openai", inputPerMillion: 0.15, outputPerMillion: 0.6 },
  "gemini-3.7-flash": { provider: "gemini", inputPerMillion: 1.5, outputPerMillion: 7.5 },
  "gemini-3.8-flash": { provider: "gemini", inputPerMillion: 1.5, outputPerMillion: 7.5 },
  "gemini-2.5-flash": { provider: "gemini", inputPerMillion: 0.15, outputPerMillion: 0.6 },
  "gemini-2.5-pro": { provider: "gemini", inputPerMillion: 1.25, outputPerMillion: 10 },
  "gemini-1.5-flash": { provider: "gemini", inputPerMillion: 0.075, outputPerMillion: 0.3 },
  "gemini-1.5-pro": { provider: "gemini", inputPerMillion: 1.25, outputPerMillion: 5 },
};
