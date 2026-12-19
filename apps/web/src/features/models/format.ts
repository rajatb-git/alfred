import type { ModelInfo } from "@alfred/shared";

/** "gemma3:latest" reads as "gemma3"; other tags stay, since they tell sizes apart. */
export function modelLabel(model: Pick<ModelInfo, "name">): string {
  return model.name.replace(/:latest$/, "");
}

/** 131072 becomes "128K context"; nothing when Ollama didn't say. */
export function contextLabel(tokens: number | undefined): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Math.round(tokens / 104_857.6) / 10}M context`;
  if (tokens >= 1024) return `${Math.round(tokens / 1024)}K context`;
  return `${tokens} context`;
}

/** The size facts worth showing beside a model's name, in reading order. */
export function modelFacts(model: Pick<ModelInfo, "parameterSize" | "contextLength">): string {
  // Ollama reports "0B" when it doesn't know the size.
  const size =
    model.parameterSize && !/^0(\.0+)?[KMB]?$/i.test(model.parameterSize)
      ? model.parameterSize
      : null;
  return [size, contextLabel(model.contextLength)].filter(Boolean).join(", ");
}
