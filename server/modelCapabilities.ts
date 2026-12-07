/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  ModelCapabilities,
  ModelRegistryEntry,
  RequiredCapabilities,
  UnifiedGenerateParams,
} from "./providers/types.js";

export function computeRequiredCapabilities(params: UnifiedGenerateParams): RequiredCapabilities {
  const hasImage =
    Boolean(params.hasImage) ||
    params.contents.some((c) =>
      c.parts?.some((p) => p.inlineData?.mimeType?.startsWith("image/"))
    );

  const hasPdf =
    Boolean(params.hasPdf) ||
    params.contents.some((c) =>
      c.parts?.some((p) => p.inlineData?.mimeType === "application/pdf")
    );

  return {
    text: true,
    imageInput: hasImage,
    pdfInput: hasPdf,
    thinking:
      params.mode === "research" ||
      params.mode === "factcheck" ||
      params.engineId === "reasoning" ||
      params.thinkingDepth === "high",
    structuredOutput:
      Boolean(params.responseSchema) ||
      params.mode === "quiz" ||
      params.mode === "factcheck" ||
      params.mode === "research",
    toolCalling: Boolean(params.useSearch),
    searchGrounding: Boolean(params.useSearch),
    streaming: false,
  };
}

export function findUnsupportedCapabilities(
  model: ModelRegistryEntry,
  required: Partial<RequiredCapabilities>,
  options?: { requireVerified?: boolean }
): Array<keyof ModelCapabilities> {
  const missing: Array<keyof ModelCapabilities> = [];
  const caps = model.capabilities;

  if (required.text && !caps.text) missing.push("text");
  if (required.imageInput && !caps.imageInput) missing.push("imageInput");
  if (required.pdfInput && !caps.pdfInput) missing.push("pdfInput");
  if (required.structuredOutput && !caps.structuredOutput) missing.push("structuredOutput");
  if (required.searchGrounding && !caps.searchGrounding) missing.push("searchGrounding");
  if (required.streaming && !caps.streaming) missing.push("streaming");
  if (required.thinking && !caps.thinking) missing.push("thinking");
  if (required.toolCalling && !caps.toolCalling) missing.push("toolCalling");

  if (options?.requireVerified && !model.verified) {
    // Signal unverified model separately via caller if strict verification is required
  }

  return missing;
}

export function supportsRequiredCapabilities(
  model: ModelRegistryEntry,
  required: Partial<RequiredCapabilities>
): boolean {
  return findUnsupportedCapabilities(model, required).length === 0;
}
