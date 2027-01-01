/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import { validateSelectedEngineId } from "./modelConfig.js";
import { ACTIVE_GEMINI_MODELS, validateRequestedModelId } from "./modelRegistry.js";
import { parseProviderPreference } from "./providerConfig.js";
import { buildImbrisSystemInstruction } from "./promptConfig.js";
import { selectWebDesignSkills } from "./webSkillsRouter.js";
import {
  buildInteractiveBriefResponse,
  shouldAskBuildBrief,
} from "./buildBriefGenerator.js";
import {
  buildScenePhotoPlan,
  formatSceneTokenPromptBlock,
  generateScenePhotoSet,
  injectScenePhotosIntoContent,
  shouldGenerateScenePhotos,
} from "./scenePhotoPipeline.js";
import {
  generateArenaConsensus,
  generateUnifiedContent,
  generateUnifiedStream,
  getProviderAvailability,
  isSearchGroundingAvailable,
  extractJsonFromText,
  GroundingSource,
} from "./aiProvider.js";
import { generateFastJsonWithGemini } from "./providers/gemini/geminiProvider.js";
import {
  isStaticPublicUrlSyntaxValid,
  redactSensitiveText,
  safePublicFetch,
} from "./security.js";
import {
  annotateContentWithInlineCitations,
  classifySourceIntent,
  enrichSourcesWithIndexMap,
} from "./sourceEnricher.js";
import {
  detectVideoGenerationIntent,
} from "./videoSceneBuilder.js";
import {
  generateImageToVideoPlanWithAI,
  generateVideoStoryboardWithAI,
} from "./videoStoryboardBuilder.js";
import {
  detectImageGenerationIntent,
  generateCodeToImageWithAI,
} from "./imageCodeBuilder.js";
import {
  generateImbrisNeuralImage,
  shouldUseNeuralImageEngine,
} from "./imbrisImageEngine.js";
import {
  generateImbrisCinematicVideo,
  shouldUseCinematicVideoEngine,
} from "./imbrisVideoEngine.js";
import {
  classifyVideoSubMode,
  generateCodeWalkthroughVideoWithAI,
  generateTemplateVideoWithAI,
} from "./programmaticVideoBuilder.js";
import { generateImbrisStudyPack } from "./imbrisCoachEngine.js";
import { generateImbrisReelProject } from "./imbrisReelsEngine.js";
import { runImbrisAutonomousAgent } from "./agentEngine.js";
import { generateImbrisPdfDocument } from "./pdfEngine.js";
import { formatLiveWebContextForPrompt, runLiveWebSearch } from "./webSearch.js";
import {
  formatRagContextForPrompt,
  getRagDocumentContent,
  searchRagChunks,
} from "./ragEngine.js";
import { formatPersonaSystemBlock, getPersona } from "./personaStore.js";

export interface ChatStreamEvent {
  event: "meta" | "delta" | "progress" | "done" | "error";
  data: Record<string, any>;
}

export interface HandleChatOptions {
  signal?: AbortSignal;
  stream?: boolean;
  onStreamEvent?: (evt: ChatStreamEvent) => void;
  workspaceOwner?: string;
}

async function generateFollowUpQuestions(params: {
  userPrompt: string;
  assistantText: string;
  mode: string;
  signal?: AbortSignal;
}): Promise<string[] | undefined> {
  const prompt = (params.userPrompt || "").trim();
  const answer = (params.assistantText || "").trim();
  const isTrivial =
    /^(hi|hii+|hello|hey|yo|sup|namaste|salam|good\s+(morning|afternoon|evening|night)|gm|gn|thanks|thank\s*you|thx|ty|ok|okay|k|cool|nice|great|bye|goodbye|shukriya|dhanyawad|haan|ha|nahi|no|yes|kaise ho|kya haal hai)[\s!.?]*$/i.test(
      prompt
    );
  const isEmotional =
    /\b(tired|exhausted|anxious|stressed|overwhelmed|lonely|sad|depressed|burnout|burnt out|scared|worried|heartbreak|grief|thak gaya|pareshan|tension|udas|akela|dar lag|mann nahi)\b/i.test(
      prompt
    );
  const isWebBuild = selectWebDesignSkills(prompt, params.mode).shouldActivate;
  if (
    params.signal?.aborted ||
    params.mode === "quiz" ||
    isWebBuild ||
    prompt.length < 4 ||
    isTrivial ||
    isEmotional ||
    answer.length < 90
  ) {
    return undefined;
  }

  try {
    const schema = {
      type: Type.OBJECT,
      properties: {
        followUpQuestions: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ["followUpQuestions"],
    };

    const rawJson = await generateFastJsonWithGemini({
      model: ACTIVE_GEMINI_MODELS.titlePrimary,
      systemInstruction:
        "Generate exactly 3 concise, high-value follow-up questions a curious user would click next after reading this answer. " +
        "RULES:\n" +
        "- Match the user's language/script (if user wrote Hinglish, write natural Hinglish; if Hindi, Hindi; otherwise English).\n" +
        "- Keep each question under 12 words, natural, specific to the topic, and non-repetitive.\n" +
        "- Do NOT include numbering, bullet symbols, or quotes.",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `User question: ${prompt.slice(0, 600)}\n\nAnswer excerpt: ${answer.slice(
                0,
                1400
              )}\n\nReturn JSON with 3 followUpQuestions.`,
            },
          ],
        },
      ],
      responseSchema: schema,
      timeoutMs: 4500,
      signal: params.signal,
    });

    if (!rawJson) return undefined;
    const parsed = extractJsonFromText<{ followUpQuestions?: unknown[] }>(rawJson, {});
    const list = Array.isArray(parsed?.followUpQuestions)
      ? parsed.followUpQuestions
      : [];

    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const item of list) {
      if (typeof item !== "string") continue;
      const text = item
        .replace(/^\s*(?:[-*]|\d+[.)])\s*/, "")
        .replace(/^["']|["']$/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 110);
      if (text.length < 6) continue;
      const key = text.toLowerCase();
      if (seen.has(key) || key === prompt.toLowerCase()) continue;
      seen.add(key);
      cleaned.push(text);
      if (cleaned.length >= 3) break;
    }

    return cleaned.length > 0 ? cleaned : undefined;
  } catch {
    return undefined;
  }
}

export function routeTask(
  prompt: string,
  mode: string,
  hasImage: boolean
): "core" | "reasoning" | "vision" | "language" | "learning" {
  const lowercasePrompt = prompt.toLowerCase();

  // 1. Vision Engine routing
  if (
    hasImage ||
    lowercasePrompt.includes("image") ||
    lowercasePrompt.includes("picture") ||
    lowercasePrompt.includes("screenshot") ||
    lowercasePrompt.includes("ocr") ||
    lowercasePrompt.includes("visual")
  ) {
    return "vision";
  }

  // 2. Reasoning Engine routing (math, logic, equations, code)
  const mathRegex = /[\d+\-*/=√π▲λ∫∬]|[0-9]+[xXyYx]/;
  const codingKeywords = [
    "code",
    "typescript",
    "python",
    "javascript",
    "react",
    "sql",
    "api",
    "debug",
    "error",
    "program",
    "function",
    "compile",
    "bug",
    "algorithm",
    "recursive",
  ];
  const mathKeywords = [
    "solve",
    "calculate",
    "math",
    "calculus",
    "geometry",
    "equations",
    "algebra",
    "integral",
    "logic",
    "reasoning",
    "prove",
  ];

  if (
    mathRegex.test(prompt) ||
    codingKeywords.some((kw) => lowercasePrompt.includes(kw)) ||
    mathKeywords.some((kw) => lowercasePrompt.includes(kw))
  ) {
    return "reasoning";
  }

  // 3. Language Engine routing (translate, grammar, detection)
  const langKeywords = [
    "translate",
    "translation",
    "pronounce",
    "pronunciation",
    "spelling",
    "grammar correction",
    "multilingual assist",
    "detect language",
    "how to say",
    "meaning of",
  ];
  if (langKeywords.some((kw) => lowercasePrompt.includes(kw))) {
    return "language";
  }

  // 4. Learning Engine routing (homework, tutor, study, explain like I'm 10)
  const learnKeywords = [
    "homework",
    "study",
    "exam",
    "quiz",
    "student",
    "explain to a",
    "class",
    "syllabus",
    "formula",
    "revision",
    "learn",
    "assignment",
  ];
  if (
    mode === "study" ||
    mode === "quiz" ||
    learnKeywords.some((kw) => lowercasePrompt.includes(kw))
  ) {
    return "learning";
  }

  // 5. Default to Nexa Core
  return "core";
}

export function determineShouldUseSearch(
  prompt: string,
  mode: string,
  hasUrls: boolean
): boolean {
  return classifySourceIntent(prompt, mode, "core", hasUrls).shouldUseSearch;
}

export function determineThinkingDepth(
  prompt: string,
  mode: string,
  engineId: string,
  hasUrls: boolean,
  hasAttachments: boolean,
  turboMode: boolean,
  overrideEngine?: string
): "low" | "medium" | "high" {
  const trimmed = prompt.trim();
  if (overrideEngine === "reasoning") {
    return "high";
  }
  const isTrivialGreeting =
    trimmed.length > 0 &&
    trimmed.length <= 45 &&
    /^(hi|hii+|hello|hey|yo|sup|namaste|salam|good\s+(morning|afternoon|evening|night)|gm|gn|thanks|thank\s*you|thx|ty|ok|okay|k|cool|nice|great|bye|goodbye|shukriya|dhanyawad|haan|ha|nahi|no|yes|kaise ho|kya haal hai)[\s!.?]*$/i.test(
      trimmed
    );
  if (isTrivialGreeting && mode === "general" && !hasUrls && !hasAttachments) {
    return "low";
  }
  const isNuancedOrCritical =
    /\b(why|should i|should we|compare|versus|vs\.?|trade[- ]?off|pros and cons|pros\/cons|critique|review|evaluate|audit|debug|stack trace|root cause|optimize|refactor|edge case|security|architect|architecture|system design|strategy|roadmap|decision|dilemma|advice|opinion|honest|honestly|stuck|confused|burnout|career|job|quit|switch|salary|negotiate|conflict|startup|business|worth it|recommend|suggest|feedback|difference|explain why|prove|algorithm|complexity|concurrency|race condition|kyun|kaise handle|fayda|nuksan|kya better|kaunsa|kya karun|kya sahi|sahi rahega|chhod|faisla|salah|samjhao)\b/i.test(
      trimmed
    );
  const isWebBuild = selectWebDesignSkills(trimmed, mode).shouldActivate;
  if (
    mode === "research" ||
    mode === "factcheck" ||
    mode === "agent" ||
    engineId === "reasoning" ||
    !turboMode ||
    isNuancedOrCritical ||
    trimmed.length > 220
  ) {
    return "high";
  }
  if (
    mode === "builder" ||
    isWebBuild ||
    mode === "study" ||
    mode === "writing" ||
    mode === "quiz" ||
    engineId === "vision" ||
    engineId === "language" ||
    hasUrls ||
    hasAttachments ||
    trimmed.length > 35 ||
    /[?]/.test(trimmed)
  ) {
    return "medium";
  }
  return "low";
}

export function shouldTriggerSmartAutoConsensus(params: {
  prompt: string;
  mode: string;
  engineId: string;
  hasUrls: boolean;
  requestedProviderPreference: string;
  hasModelOverride: boolean;
  isQuizRequest: boolean;
  isFactCheckRequest: boolean;
}): boolean {
  if (params.isQuizRequest || params.isFactCheckRequest) return false;
  if (params.mode !== "general" && params.mode !== "arena") return false;
  if (params.requestedProviderPreference !== "auto" || params.hasModelOverride) return false;
  if (
    params.prompt.includes("[BUILD BRIEF CONFIRMED]") ||
    (params.mode !== "arena" && selectWebDesignSkills(params.prompt, params.mode).shouldActivate)
  ) {
    return false;
  }

  const availability = getProviderAvailability();
  const usableCount = [
    availability.gemini,
    availability.anthropic,
    availability.groq,
    availability.openrouter,
  ].filter(Boolean).length;
  if (usableCount < 2) return false;

  if (params.mode === "arena") return true;

  const trimmed = params.prompt.trim();
  if (!trimmed) return false;
  if (trimmed.length < 28) return false;

  if (trimmed.length >= 140 || params.hasUrls) return true;
  if (params.engineId === "reasoning" && trimmed.length >= 45) return true;

  const complexIntentRegex =
    /\b(compare|comparison|vs\.?|versus|difference|better|best|recommend|pros and cons|trade-?off|architecture|strategy|analyze|analyse|evaluate|should i|which one|explain why|kya better|kaunsa best|farak|banane ke liye|design a|build a|plan a|debug|optimize)\b/i;
  return complexIntentRegex.test(trimmed);
}

const ALLOWED_INLINE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
]);

export function isSafePublicUrl(rawUrl: string): boolean {
  return isStaticPublicUrlSyntaxValid(rawUrl);
}

function looksLikeBinaryGibberish(text: string): boolean {
  if (!text) return false;
  if (text.includes("\u0000")) return true;
  const trimmedStart = text.trimStart();
  if (trimmedStart.startsWith("PK\x03\x04") || trimmedStart.startsWith("%PDF-")) {
    return true;
  }
  const sample = text.slice(0, 1200);
  let controlChars = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if ((code >= 0 && code <= 8) || (code >= 14 && code <= 31)) {
      controlChars++;
    }
  }
  return sample.length > 20 && controlChars / sample.length > 0.05;
}

function resolveAttachmentInlineData(attachment: any): {
  mimeType: string;
  data: string;
} | null {
  if (!attachment?.dataUrl || typeof attachment.dataUrl !== "string") {
    return null;
  }
  const raw = attachment.dataUrl.trim();
  let headerMime = "";
  let base64Candidate = raw;

  const dataUrlMatch = raw.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    headerMime = dataUrlMatch[1].toLowerCase().trim();
    base64Candidate = dataUrlMatch[2];
  } else if (raw.includes(",")) {
    base64Candidate = raw.split(",")[1] || "";
  }

  const cleanedBase64 = base64Candidate.replace(/\s+/g, "");
  if (!cleanedBase64 || cleanedBase64.length > 20 * 1024 * 1024) {
    return null;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64)) {
    return null;
  }

  let mimeType = headerMime;
  if (!ALLOWED_INLINE_MIME_TYPES.has(mimeType)) {
    const fileNameLower = (attachment.name || "").toLowerCase();
    if (attachment.type === "pdf" || fileNameLower.endsWith(".pdf")) {
      mimeType = "application/pdf";
    } else if (attachment.type === "txt" || fileNameLower.endsWith(".txt")) {
      mimeType = "text/plain";
    } else if (fileNameLower.endsWith(".png")) {
      mimeType = "image/png";
    } else if (fileNameLower.endsWith(".webp")) {
      mimeType = "image/webp";
    } else if (fileNameLower.endsWith(".gif")) {
      mimeType = "image/gif";
    } else if (
      attachment.type === "image" ||
      fileNameLower.endsWith(".jpg") ||
      fileNameLower.endsWith(".jpeg")
    ) {
      mimeType = "image/jpeg";
    }
  }

  if (!ALLOWED_INLINE_MIME_TYPES.has(mimeType)) {
    return null;
  }

  return { mimeType, data: cleanedBase64 };
}

function sanitizeQuizQuestions(rawQuestions: unknown): Array<{
  id: string;
  question: string;
  options: string[];
  correctOptionIndex: number;
  explanation: string;
}> {
  if (!Array.isArray(rawQuestions)) return [];
  const valid: Array<{
    id: string;
    question: string;
    options: string[];
    correctOptionIndex: number;
    explanation: string;
  }> = [];

  for (let i = 0; i < rawQuestions.length; i++) {
    const item = rawQuestions[i];
    if (!item || typeof item !== "object") continue;
    const question = typeof item.question === "string" ? item.question.trim() : "";
    const options = Array.isArray(item.options)
      ? item.options
          .map((opt: any) => (typeof opt === "string" ? opt.trim() : ""))
          .filter(Boolean)
      : [];
    const correctIdx = Number(item.correctOptionIndex);
    const explanation =
      typeof item.explanation === "string" && item.explanation.trim()
        ? item.explanation.trim()
        : "Review the underlying concept for this answer.";

    if (
      !question ||
      options.length < 2 ||
      !Number.isInteger(correctIdx) ||
      correctIdx < 0 ||
      correctIdx >= options.length
    ) {
      continue;
    }

    valid.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `q-${valid.length + 1}`,
      question,
      options,
      correctOptionIndex: correctIdx,
      explanation,
    });
  }

  return valid;
}

export async function fetchUrlMetadataAndContent(url: string): Promise<{
  url: string;
  type: string;
  title?: string;
  description?: string;
  bodyText?: string;
  isPrivateOrError?: boolean;
  errorMessage?: string;
  pdfData?: { mimeType: string; data: string };
  gitHubData?: any;
}> {
  if (!isSafePublicUrl(url)) {
    return {
      url,
      type: "url-blocked",
      isPrivateOrError: true,
      errorMessage: "Private, loopback, or unsupported URL targets cannot be fetched.",
    };
  }

  let safeHostname = "unknown";
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.toLowerCase();
    safeHostname = hostname;
    const pathname = urlObj.pathname;
    console.info(`[Nexa Link Analyzer] Analyzing host: ${hostname}`);

    // 1. Google Docs, Sheets, Slides
    if (hostname.includes("docs.google.com")) {
      if (pathname.includes("/document/d/")) {
        const docIdMatch = pathname.match(/\/document\/d\/([a-zA-Z0-9-_]+)/);
        if (docIdMatch) {
          const docId = docIdMatch[1];
          const exportUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
          const { response: res, bodyBuffer } = await safePublicFetch(exportUrl, {
            timeoutMs: 4000,
            maxBytes: 2 * 1024 * 1024,
          });
          if (res.ok) {
            const text = bodyBuffer.toString("utf8");
            return {
              url,
              type: "google-doc",
              title: "Google Document",
              bodyText: text.substring(0, 15000),
            };
          }
        }
      } else if (pathname.includes("/spreadsheets/d/")) {
        const sheetIdMatch = pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
        if (sheetIdMatch) {
          const sheetId = sheetIdMatch[1];
          const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`;
          const { response: res, bodyBuffer } = await safePublicFetch(exportUrl, {
            timeoutMs: 4000,
            maxBytes: 2 * 1024 * 1024,
          });
          if (res.ok) {
            const csv = bodyBuffer.toString("utf8");
            return {
              url,
              type: "google-sheet",
              title: "Google Sheet",
              bodyText: csv.substring(0, 15000),
            };
          }
        }
      } else if (pathname.includes("/presentation/d/")) {
        const slideIdMatch = pathname.match(/\/presentation\/d\/([a-zA-Z0-9-_]+)/);
        if (slideIdMatch) {
          const slideId = slideIdMatch[1];
          const exportUrl = `https://docs.google.com/presentation/d/${slideId}/export/pdf`;
          const { response: res, bodyBuffer } = await safePublicFetch(exportUrl, {
            timeoutMs: 6000,
            maxBytes: 10 * 1024 * 1024,
          });
          if (res.ok) {
            const base64 = bodyBuffer.toString("base64");
            return {
              url,
              type: "google-slide",
              title: "Google Slide (PDF Export)",
              pdfData: { mimeType: "application/pdf", data: base64 },
            };
          }
        }
      }
    }

    // 2. GitHub Repositories
    if (hostname === "github.com" || hostname === "www.github.com") {
      const parts = pathname.split("/").filter(Boolean);
      if (parts.length >= 2) {
        const owner = parts[0].replace(/[^a-zA-Z0-9._-]/g, "");
        const repo = parts[1].replace(/[^a-zA-Z0-9._-]/g, "");
        if (owner && repo) {
          const gitHubApiUrl = `https://api.github.com/repos/${owner}/${repo}`;
          let repoData: any = null;
          let readmeText = "";

          try {
            const { response: apiRes, bodyBuffer } = await safePublicFetch(gitHubApiUrl, {
              headers: { "User-Agent": "Imbris-Link-Analyzer" },
              timeoutMs: 3000,
              maxBytes: 1024 * 1024,
            });
            if (apiRes.ok) {
              repoData = JSON.parse(bodyBuffer.toString("utf8"));
            }
          } catch (e: any) {
            console.error("[Nexa Link Analyzer] GitHub API error:", redactSensitiveText(e?.message || e));
          }

          try {
            const { response: readmeRes, bodyBuffer } = await safePublicFetch(
              `https://raw.githubusercontent.com/${owner}/${repo}/main/README.md`,
              { timeoutMs: 3000, maxBytes: 1024 * 1024 }
            );
            if (readmeRes.ok) {
              readmeText = bodyBuffer.toString("utf8");
            } else {
              const { response: readmeResMaster, bodyBuffer: masterBuf } = await safePublicFetch(
                `https://raw.githubusercontent.com/${owner}/${repo}/master/README.md`,
                { timeoutMs: 3000, maxBytes: 1024 * 1024 }
              );
              if (readmeResMaster.ok) {
                readmeText = masterBuf.toString("utf8");
              }
            }
          } catch (e: any) {
            console.error("[Nexa Link Analyzer] GitHub README error:", redactSensitiveText(e?.message || e));
          }

          return {
            url,
            type: "github-repo",
            title: repoData ? repoData.full_name : `${owner}/${repo}`,
            description: repoData ? repoData.description : "GitHub repository",
            gitHubData: repoData,
            bodyText: readmeText
              ? readmeText.substring(0, 15000)
              : "No README available or fetched.",
          };
        }
      }
    }

    // 3. YouTube videos
    if (hostname.includes("youtube.com") || hostname.includes("youtu.be")) {
      let videoId = "";
      if (hostname.includes("youtu.be")) {
        videoId = pathname.split("/").filter(Boolean)[0] || "";
      } else {
        videoId = urlObj.searchParams.get("v") || "";
      }
      return {
        url,
        type: "youtube-video",
        title: `YouTube Video (ID: ${videoId})`,
        bodyText: `This is a YouTube video with ID ${videoId}. Please search the web or grounding channels to get details, reviews, summary, or transcripts for this video if possible.`,
      };
    }

    // 4. PDF Files
    if (pathname.endsWith(".pdf") || url.toLowerCase().includes(".pdf")) {
      const { response: res, bodyBuffer } = await safePublicFetch(url, {
        timeoutMs: 8000,
        maxBytes: 10 * 1024 * 1024,
      });
      if (res.ok) {
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("pdf") || pathname.endsWith(".pdf")) {
          const base64 = bodyBuffer.toString("base64");
          return {
            url,
            type: "pdf-file",
            title: pathname.split("/").pop() || "PDF Document",
            pdfData: { mimeType: "application/pdf", data: base64 },
          };
        }
      }
    }

    // 5. Standard webpages, blogs, news, e-commerce, etc.
    const { response: res, bodyBuffer } = await safePublicFetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      },
      timeoutMs: 4500,
      maxBytes: 2 * 1024 * 1024,
    });

    if (!res.ok) {
      return {
        url,
        type: "webpage-inaccessible",
        isPrivateOrError: true,
        errorMessage: `HTTP response status ${res.status}`,
      };
    }

    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/pdf")) {
      const base64 = bodyBuffer.toString("base64");
      return {
        url,
        type: "pdf-file",
        title: "PDF Document",
        pdfData: { mimeType: "application/pdf", data: base64 },
      };
    }

    if (
      contentType.includes("html") ||
      contentType.includes("xml") ||
      contentType.includes("text")
    ) {
      const html = bodyBuffer.toString("utf8");
      let pageTitle = "";
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (titleMatch) {
        pageTitle = titleMatch[1].trim();
      }

      let pageDesc = "";
      const descMatch =
        html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["']/i) ||
        html.match(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*name=["']description["']/i) ||
        html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([\s\S]*?)["']/i);
      if (descMatch) {
        pageDesc = descMatch[1].trim();
      }

      const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      let bodyHtml = bodyMatch ? bodyMatch[1] : html;
      bodyHtml = bodyHtml.replace(/<script[^>]*>([\s\S]*?)<\/script>/gi, "");
      bodyHtml = bodyHtml.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, "");
      const textContent = bodyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

      return {
        url,
        type:
          hostname.includes("amazon") || hostname.includes("flipkart")
            ? "e-commerce"
            : "standard-webpage",
        title: pageTitle || hostname,
        description: pageDesc,
        bodyText: textContent.substring(0, 10000),
      };
    }

    return {
      url,
      type: "static-file",
      title: pathname.split("/").pop() || hostname,
      bodyText: `Static asset of type: ${contentType}`,
    };
  } catch (err: any) {
    const safeMsg = redactSensitiveText(err?.message || "Timeout or network unreachable");
    const isExpectedFetchSkip =
      /could not safely resolve|returned no addresses|private|loopback|reserved|timeout|abort|too many redirects|enotfound|eai_again|etimedout/i.test(
        safeMsg
      );
    if (isExpectedFetchSkip) {
      console.warn(
        `[Nexa Link Analyzer] Skipped unreachable host ${safeHostname}: ${safeMsg}`
      );
    } else {
      console.error(
        `[Nexa Link Analyzer] Fetch exception for ${safeHostname}:`,
        safeMsg
      );
    }
    return {
      url,
      type: "webpage-error",
      isPrivateOrError: true,
      errorMessage: safeMsg,
    };
  }
}

export async function handleChatRequest(
  body: any,
  options?: HandleChatOptions
): Promise<{ status: number; payload: Record<string, any> }> {
  try {
    const {
      messages,
      mode = "general",
      explainLikeIm10 = false,
      writingStyle = "thoughtful",
      quizTopic = "",
      quizDifficulty = "medium",
      personalizationContext = "",
      turboMode = true,
      otherSessions = [],
      selectedEngineId,
      requestedProvider,
      preferredProvider,
      requestedModel,
      allowFallback,
      spaceContext: rawSpaceContext,
      imageFormatHint,
      imageOptions,
      videoFormatHint,
      videoOptions,
      studyCoachOptions,
      reelOptions,
      memoryItems: rawMemoryItems,
      smartModes: rawSmartModes,
      enableThinking: rawEnableThinking,
      writingStylePreset: rawWritingStylePreset,
      customStyleName: rawCustomStyleName,
      customStyleSample: rawCustomStyleSample,
      planMode: rawPlanMode,
      buildMode: rawBuildMode,
      trendPulse: rawTrendPulse,
      privacyOptOutTraining: rawPrivacyOptOutTraining,
      routingProfile: rawRoutingProfile,
      pdfOptions: rawPdfOptions,
      personaId: rawPersonaId,
    } = body || {};

    const buildMode: "build" | "ask" | "plan" | "debug" =
      rawBuildMode === "ask" || rawBuildMode === "plan" || rawBuildMode === "debug"
        ? rawBuildMode
        : "build";
    const trendPulseEnabled = Boolean(rawTrendPulse);
    const _privacyOptOutTraining = rawPrivacyOptOutTraining !== false;
    void _privacyOptOutTraining;

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return { status: 400, payload: { error: "No messages provided" } };
    }
    const boundedMessages = messages.slice(-32);

    const engineCheck = validateSelectedEngineId(selectedEngineId);
    if (!engineCheck.isValid) {
      return {
        status: 400,
        payload: { error: engineCheck.error || "Invalid engine selection." },
      };
    }

    const rawProvider = requestedProvider !== undefined ? requestedProvider : preferredProvider;
    const providerCheck = parseProviderPreference(rawProvider);
    if (!providerCheck.valid) {
      return {
        status: 400,
        payload: { error: providerCheck.error || "Invalid provider selection.", errorCategory: "validation" },
      };
    }

    const modelCheck = validateRequestedModelId(requestedModel, providerCheck.preference);
    if (!modelCheck.valid) {
      return {
        status: 400,
        payload: { error: modelCheck.error || "Invalid model selection.", errorCategory: "validation" },
      };
    }

    const activeMessage = boundedMessages[boundedMessages.length - 1] || {};
    const userPrompt = typeof activeMessage.content === "string" ? activeMessage.content : "";
    const attachment = activeMessage.attachment;
    const hasImage = Boolean(attachment && attachment.type === "image");
    const hasPdfAttachment = Boolean(
      attachment &&
        (attachment.type === "pdf" || (attachment.name || "").toLowerCase().endsWith(".pdf")) &&
        !attachment.unreadableReason
    );
    const hasAttachments = Boolean(attachment || boundedMessages.some((m: any) => Boolean(m?.attachment)));

    const urlRegex = /(https?:\/\/[^\s<>()[\]`]+)/g;
    const rawMatchedUrls = userPrompt.match(urlRegex) || [];
    const detectedUrls = Array.from(
      new Set(
        rawMatchedUrls
          .map((u: string) => u.replace(/[.,;:!?)'"`\]*]+$/, ""))
          .filter(Boolean)
      )
    ).slice(0, 5) as string[];
    const hasUrls = detectedUrls.length > 0;

    let linkAnalyzerContext = "";
    const pdfParts: any[] = [];

    if (hasUrls) {
      console.info(
        `[Nexa Core Server] URL detected in user prompt. Starting Universal Link Analysis...`
      );
      const analysisResults = await Promise.all(
        detectedUrls.map((url) => fetchUrlMetadataAndContent(url))
      );

      const nonPdfResults = analysisResults.filter((r) => !r.pdfData);
      if (nonPdfResults.length > 0) {
        linkAnalyzerContext = `\n\n[IMBRIS UNIVERSAL LINK ANALYZER - RAW CONTENT & METADATA FEED]
The user is requesting an analysis of one or more URLs. Below is the parsed, server-side content & metadata for the requested link(s). Use these raw details, combined with Google Search grounding, to fulfill the request.

${nonPdfResults
  .map(
    (res, i) => `
---
LINK #${i + 1}: ${res.url}
TYPE: ${res.type}
TITLE: ${res.title || "Unknown Title"}
DESCRIPTION: ${res.description || "No description available."}
${
  res.gitHubData
    ? `GITHUB DETAILS:
Stars: ${res.gitHubData.stargazers_count} | Forks: ${res.gitHubData.forks_count} | Open Issues: ${res.gitHubData.open_issues_count}
Languages: ${res.gitHubData.language || "N/A"}
License: ${res.gitHubData.license?.name || "None"}`
    : ""
}
${
  res.bodyText
    ? `BODY TEXT CONTENT (Truncated):
${res.bodyText.substring(0, 8000)}`
    : ""
}
${
  res.isPrivateOrError
    ? `STATUS: Direct fetch blocked or failed (${res.errorMessage}). Rely strictly on Google Search Grounding to research and verify details of this URL.`
    : ""
}
---`
  )
  .join("\n")}
`;
      }

      const pdfResults = analysisResults.filter((r) => !!r.pdfData);
      pdfResults.forEach((r) => {
        pdfParts.push({
          inlineData: {
            mimeType: r.pdfData!.mimeType,
            data: r.pdfData!.data,
          },
        });
      });
    }

    const engineId =
      engineCheck.isOverride && engineCheck.engineId
        ? engineCheck.engineId
        : routeTask(
            userPrompt,
            mode,
            hasImage || (hasPdfAttachment && mode === "general")
          );

    const sourceIntent = classifySourceIntent(userPrompt, mode, engineId, hasUrls);
    const useSearch = trendPulseEnabled || sourceIntent.shouldUseSearch;
    const searchAvailable = useSearch ? isSearchGroundingAvailable() : true;
    const autoThinkingDepth = determineThinkingDepth(
      userPrompt,
      mode,
      engineId,
      hasUrls,
      hasAttachments,
      turboMode,
      engineCheck.isOverride ? engineId : undefined
    );
    const normalizedRoutingProfile =
      rawRoutingProfile === "fast" ||
      rawRoutingProfile === "balanced" ||
      rawRoutingProfile === "deep"
        ? rawRoutingProfile
        : "auto";
    const thinkingDepth: "low" | "medium" | "high" =
      normalizedRoutingProfile === "fast"
        ? "low"
        : normalizedRoutingProfile === "deep"
        ? "high"
        : normalizedRoutingProfile === "balanced"
        ? "medium"
        : autoThinkingDepth;
    const routingTierUsed: "fast" | "balanced" | "deep" =
      thinkingDepth === "low"
        ? "fast"
        : thinkingDepth === "high"
        ? "deep"
        : "balanced";

    const isQuizRequest =
      mode === "quiz" ||
      (mode !== "arena" &&
        (userPrompt.toLowerCase().includes("generate quiz") ||
          userPrompt.toLowerCase().includes("mcq")));

    const isFactCheckRequest =
      !isQuizRequest &&
      (mode === "factcheck" ||
        (mode !== "arena" &&
          (userPrompt.toLowerCase().includes("fact check") ||
            userPrompt.toLowerCase().includes("verify"))));

    const isConfirmedBuildBrief = userPrompt.includes("[BUILD BRIEF CONFIRMED]");

    const isVideoRequest =
      !isQuizRequest &&
      !isFactCheckRequest &&
      !isConfirmedBuildBrief &&
      mode !== "arena" &&
      mode !== "image" &&
      detectVideoGenerationIntent(userPrompt, mode, hasImage);

    // If user sends a bare follow-up like "website banao" after describing a venue/brand
    // in the previous turn, carry that topic forward for skill routing & photo selection.
    const ownSkillCheck = selectWebDesignSkills(userPrompt, mode);
    const isShortBuildFollowUp =
      !isConfirmedBuildBrief &&
      userPrompt.trim().length <= 48 &&
      (!ownSkillCheck.shouldActivate || ownSkillCheck.archetype === "marketing-site") &&
      /^(?:ab\s+|toh\s+|phir\s+|ok\s+|okay\s+|please\s+|plz\s+|iske\s+liye\s+|iski\s+|iska\s+)?(?:website|web\s*site|site|landing\s*page|page|banado|banao|bana\s*do|build\s+it|make\s+it|create\s+it)(?:\s+(?:banado|banao|bana\s*do|do|de|plz|please|now|abhi))?[\s!.?]*$/i.test(
        userPrompt.trim()
      );
    const priorSubstantiveUserMsg = isShortBuildFollowUp
      ? [...boundedMessages.slice(0, -1)]
          .reverse()
          .find(
            (m: any) =>
              m &&
              m.role === "user" &&
              typeof m.content === "string" &&
              m.content.trim().length > 48
          )?.content || ""
      : "";
    const effectiveWebPrompt = priorSubstantiveUserMsg
      ? `${priorSubstantiveUserMsg.trim()}\n\nFollow-up command: ${userPrompt.trim()}`
      : userPrompt;

    const isImageRequest =
      !isQuizRequest &&
      !isFactCheckRequest &&
      !isVideoRequest &&
      !isConfirmedBuildBrief &&
      mode !== "arena" &&
      detectImageGenerationIntent(userPrompt, mode);

    // Claude-style inline Build Brief discovery card on vague fresh build requests
    if (
      !isQuizRequest &&
      !isFactCheckRequest &&
      !isVideoRequest &&
      !isImageRequest &&
      !hasUrls &&
      !hasAttachments &&
      mode !== "arena" &&
      mode !== "research" &&
      mode !== "agent" &&
      shouldAskBuildBrief(userPrompt, mode, boundedMessages.slice(0, -1))
    ) {
      const briefRes = buildInteractiveBriefResponse(userPrompt, mode);
      const briefPayload = {
        content: briefRes.content,
        engineId,
        providerUsed: "gemini",
        modelUsed: "imbris-brief",
        fallbackUsed: false,
        durationMs: 2,
        grounded: false,
        routingTierUsed: "fast" as const,
      };
      if (options?.onStreamEvent) {
        options.onStreamEvent({ event: "delta", data: { text: briefRes.content } });
        options.onStreamEvent({ event: "done", data: briefPayload });
      }
      return { status: 200, payload: briefPayload };
    }

    let sanitizedSpaceContext:
      | {
          name: string;
          instructions?: string;
          knowledgeDocs?: Array<{ title: string; type?: string; content: string }>;
        }
      | undefined;

    if (
      rawSpaceContext &&
      typeof rawSpaceContext === "object" &&
      typeof rawSpaceContext.name === "string" &&
      rawSpaceContext.name.trim()
    ) {
      const cleanName = redactSensitiveText(rawSpaceContext.name.trim()).slice(0, 120);
      const cleanInstructions =
        typeof rawSpaceContext.instructions === "string"
          ? redactSensitiveText(rawSpaceContext.instructions.trim()).slice(0, 2000)
          : undefined;
      const rawDocs = Array.isArray(rawSpaceContext.knowledgeDocs)
        ? rawSpaceContext.knowledgeDocs.slice(0, 12)
        : [];
      const boundedDocs: Array<{ title: string; type?: string; content: string }> = [];
      let remainingBudget = 18000;

      for (const doc of rawDocs) {
        if (!doc || typeof doc !== "object" || typeof doc.content !== "string") continue;
        if (remainingBudget <= 0) break;
        const cleanTitle =
          typeof doc.title === "string" && doc.title.trim()
            ? redactSensitiveText(doc.title.trim()).slice(0, 140)
            : "Untitled Note";
        const cleanType =
          typeof doc.type === "string" && doc.type.trim()
            ? doc.type.trim().slice(0, 24)
            : "note";
        const cleanContent = redactSensitiveText(doc.content.trim()).slice(0, remainingBudget);
        if (!cleanContent) continue;
        remainingBudget -= cleanContent.length;
        boundedDocs.push({
          title: cleanTitle,
          type: cleanType,
          content: cleanContent,
        });
      }

      sanitizedSpaceContext = {
        name: cleanName,
        instructions: cleanInstructions,
        knowledgeDocs: boundedDocs.length > 0 ? boundedDocs : undefined,
      };
    }

    const sanitizedMemoryItems: Array<{ content: string; category?: string }> = [];
    if (Array.isArray(rawMemoryItems)) {
      let memBudget = 4000;
      for (const item of rawMemoryItems.slice(0, 40)) {
        if (!item || typeof item !== "object" || typeof item.content !== "string") continue;
        if (memBudget <= 0) break;
        const cleanMem = redactSensitiveText(item.content.trim()).slice(
          0,
          Math.min(320, memBudget)
        );
        if (!cleanMem) continue;
        memBudget -= cleanMem.length;
        const cleanCategory =
          typeof item.category === "string" && item.category.trim()
            ? item.category.trim().slice(0, 24)
            : "rule";
        sanitizedMemoryItems.push({
          content: cleanMem,
          category: cleanCategory,
        });
      }
    }

    const sanitizedSmartModes =
      rawSmartModes && typeof rawSmartModes === "object"
        ? {
            autoTldr: Boolean(rawSmartModes.autoTldr),
            compareTable: Boolean(rawSmartModes.compareTable),
            visualAnswer: Boolean(rawSmartModes.visualAnswer),
          }
        : undefined;

    // Zero-key live multi-source web search fallback & enrichment for Research, Fact Check, Trend Pulse, news, or 429 search cooldown
    const needsLiveWebFallback =
      useSearch &&
      !isQuizRequest &&
      (trendPulseEnabled ||
        mode === "research" ||
        mode === "factcheck" ||
        isFactCheckRequest ||
        !searchAvailable ||
        sourceIntent.intent === "news_factual");
    const liveWebResult = needsLiveWebFallback
      ? await runLiveWebSearch({
          query: sourceIntent.topicQuery || userPrompt,
          intent: trendPulseEnabled ? "news_factual" : sourceIntent.intent,
          limit: trendPulseEnabled || mode === "research" ? 8 : 6,
          trendPulse: trendPulseEnabled,
          signal: options?.signal,
        })
      : null;
    const liveWebSources: GroundingSource[] = liveWebResult?.sources || [];
    const effectiveSearchAvailable = searchAvailable || liveWebSources.length > 0;

    const baseSystemInstruction = buildImbrisSystemInstruction({
      mode,
      engineId,
      hasUrls,
      useSearch,
      searchAvailable: effectiveSearchAvailable,
      explainLikeIm10,
      writingStyle,
      userPrompt: effectiveWebPrompt,
      hasAttachments,
      quizTopic: quizTopic || userPrompt || "General Knowledge",
      quizDifficulty,
      personalizationContext,
      otherSessions,
      isQuizRequest,
      isFactCheckRequest,
      sourceIntent: sourceIntent.intent,
      spaceContext: sanitizedSpaceContext,
      memoryItems: sanitizedMemoryItems.length > 0 ? sanitizedMemoryItems : undefined,
      smartModes: sanitizedSmartModes,
      enableThinking: Boolean(rawEnableThinking),
      writingStylePreset:
        typeof rawWritingStylePreset === "string" ? rawWritingStylePreset.slice(0, 24) : undefined,
      customStyleName:
        typeof rawCustomStyleName === "string" ? rawCustomStyleName.slice(0, 48) : undefined,
      customStyleSample:
        typeof rawCustomStyleSample === "string" ? rawCustomStyleSample.slice(0, 1200) : undefined,
      planMode: Boolean(rawPlanMode),
      buildMode,
    });
    const activePersona =
      options?.workspaceOwner && typeof rawPersonaId === "string" && rawPersonaId.trim()
        ? getPersona(options.workspaceOwner, rawPersonaId.trim())
        : null;
    const personaContextBlock = activePersona
      ? formatPersonaSystemBlock(activePersona)
      : "";

    // Automatic local hybrid Semantic RAG retrieval (scoped to attached persona docs when present)
    const attachedDocIds =
      activePersona && activePersona.attachedDocIds.length > 0
        ? activePersona.attachedDocIds
        : undefined;
    const ragMatches =
      options?.workspaceOwner && userPrompt && !isQuizRequest
        ? searchRagChunks({
            owner: options.workspaceOwner,
            query: userPrompt,
            spaceId: attachedDocIds ? null : rawSpaceContext?.id || null,
            docIds: attachedDocIds,
            topK: attachedDocIds ? 6 : 5,
          })
        : [];
    let ragContextBlock = ragMatches.length > 0 ? formatRagContextForPrompt(ragMatches) : "";

    // For personas with attached docs, include sampled overview excerpts on broad questions
    if (
      options?.workspaceOwner &&
      attachedDocIds &&
      attachedDocIds.length > 0 &&
      ragMatches.length < 2
    ) {
      const perDocMax = Math.max(1200, Math.floor(5500 / attachedDocIds.length));
      const fallbackBlocks: string[] = [];
      for (const did of attachedDocIds.slice(0, 4)) {
        const docContent = getRagDocumentContent(options.workspaceOwner, did, perDocMax);
        if (docContent && docContent.text) {
          fallbackBlocks.push(
            `### Attached Knowledge: ${docContent.document.title}\n${docContent.text}`
          );
        }
      }
      if (fallbackBlocks.length > 0) {
        ragContextBlock += `\n\n<PERSONA_ATTACHED_KNOWLEDGE>\n${fallbackBlocks.join(
          "\n\n---\n\n"
        )}\n</PERSONA_ATTACHED_KNOWLEDGE>\n`;
      }
    }

    const webSkillsForPhotos =
      !isQuizRequest &&
      !isFactCheckRequest &&
      !isVideoRequest &&
      !isImageRequest &&
      buildMode !== "ask" &&
      buildMode !== "plan" &&
      mode !== "research" &&
      mode !== "arena"
        ? selectWebDesignSkills(effectiveWebPrompt, mode)
        : null;
    const scenePhotoPlan =
      webSkillsForPhotos?.shouldActivate &&
      webSkillsForPhotos.archetype &&
      shouldGenerateScenePhotos(webSkillsForPhotos.archetype, effectiveWebPrompt)
        ? buildScenePhotoPlan(webSkillsForPhotos.archetype, effectiveWebPrompt)
        : null;
    const scenePhotosPromise = scenePhotoPlan
      ? generateScenePhotoSet(scenePhotoPlan, options?.signal).catch((err: any) => {
          console.warn(
            "[Imbris Scene Photos] Parallel generation failed:",
            redactSensitiveText(err?.message || err)
          );
          return null;
        })
      : null;
    const finalizeWebBuildContent = async (rawContent: string): Promise<string> => {
      if (!scenePhotosPromise) return rawContent;
      const assets = await scenePhotosPromise;
      return injectScenePhotosIntoContent(
        rawContent,
        assets || { scenes: [], succeededCount: 0 }
      );
    };
    const sceneTokenPromptBlock = scenePhotoPlan
      ? `\n\n${formatSceneTokenPromptBlock(scenePhotoPlan)}`
      : "";

    const systemInstruction = `${baseSystemInstruction}${personaContextBlock}${
      liveWebResult && liveWebSources.length > 0
        ? formatLiveWebContextForPrompt(liveWebResult, { trendPulse: trendPulseEnabled })
        : ""
    }${ragContextBlock}${sceneTokenPromptBlock}`;

    const mergeWithLiveSources = (primary: GroundingSource[]): GroundingSource[] => {
      if (liveWebSources.length === 0) return primary;
      const seen = new Set<string>();
      const out: GroundingSource[] = [];
      for (const s of [...primary, ...liveWebSources]) {
        const uri = typeof s?.uri === "string" ? s.uri.trim() : "";
        if (!uri || !/^https?:\/\//i.test(uri)) continue;
        const norm = uri.split("#")[0].replace(/\/$/, "").toLowerCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        out.push(s);
      }
      return out;
    };

    const contents: Array<{ role: "user" | "model"; parts: any[] }> = [];
    let lastSeenId: string | null = null;

    const pushRoleParts = (role: "user" | "model", parts: any[]) => {
      if (parts.length === 0) return;
      const last = contents[contents.length - 1];
      if (last && last.role === role) {
        last.parts.push(...parts);
      } else {
        contents.push({ role, parts: [...parts] });
      }
    };

    boundedMessages.forEach((msg: any) => {
      if (!msg || typeof msg !== "object") return;
      if (typeof msg.id === "string" && msg.id && msg.id === lastSeenId) {
        return;
      }
      if (typeof msg.id === "string" && msg.id) {
        lastSeenId = msg.id;
      }

      const role: "user" | "model" = msg.role === "assistant" ? "model" : "user";
      const rawText = typeof msg.content === "string" ? msg.content.trim() : "";
      const textContent = rawText.slice(0, 24000);

      if (
        role === "model" &&
        (!textContent ||
          textContent === "⏳ *Regenerating response...*" ||
          textContent.startsWith("### 🔴 System Alert") ||
          textContent.startsWith("### 🔴 Connection Error"))
      ) {
        return;
      }

      if (role === "user" && msg.attachment) {
        const att = msg.attachment;
        const attName = typeof att.name === "string" ? att.name : "attachment";

        if (typeof att.unreadableReason === "string" && att.unreadableReason.trim()) {
          pushRoleParts("user", [
            {
              text: `[Attachment "${attName}" could not be read: ${att.unreadableReason.trim()}. Inform the user honestly without guessing or fabricating its contents.]${
                textContent ? `\n\n${textContent}` : ""
              }`,
            },
          ]);
          return;
        }

        const resolvedInline = resolveAttachmentInlineData(att);
        if (resolvedInline) {
          const parts: any[] = [{ inlineData: resolvedInline }];
          parts.push({
            text:
              textContent ||
              (resolvedInline.mimeType.startsWith("image/")
                ? "Analyze this image."
                : "Analyze this document."),
          });
          pushRoleParts("user", parts);
          return;
        }

        if (typeof att.textPreview === "string" && att.textPreview.trim()) {
          if (looksLikeBinaryGibberish(att.textPreview)) {
            pushRoleParts("user", [
              {
                text: `[Attachment "${attName}" appears to contain binary or unsupported formatting that could not be extracted cleanly as text. Inform the user honestly and ask them to upload a PDF or plain text/code file instead.]${
                  textContent ? `\n\n${textContent}` : ""
                }`,
              },
            ]);
          } else {
            pushRoleParts("user", [
              {
                text: `[Document Attachment "${attName}":\n${att.textPreview.slice(0, 15000)}]\n\n${
                  textContent || "Please analyze or summarize this document context."
                }`,
              },
            ]);
          }
          return;
        }

        if (att.name) {
          pushRoleParts("user", [
            {
              text: `[Earlier attached ${att.type || "file"}: "${attName}"${
                att.dataUrl ? " (attachment data invalid or omitted)" : ""
              }]${textContent ? `\n${textContent}` : ""}`,
            },
          ]);
          return;
        }
      }

      if (textContent) {
        pushRoleParts(role, [{ text: textContent }]);
      }
    });

    while (contents.length > 0 && contents[0].role === "model") {
      contents.shift();
    }

    if (contents.length === 0) {
      return {
        status: 400,
        payload: { error: "No valid user message or readable attachment provided." },
      };
    }

    if (hasUrls && contents.length > 0) {
      const lastContent = contents[contents.length - 1];
      if (lastContent.role === "user") {
        if (linkAnalyzerContext) {
          lastContent.parts.push({ text: linkAnalyzerContext });
        }
        if (pdfParts.length > 0) {
          lastContent.parts.push(...pdfParts);
        }
      }
    }

    const commonRoutingFields = {
      taskType: "chat" as const,
      mode,
      engineId,
      hasUrls,
      hasImage,
      hasPdf: hasPdfAttachment,
      requestedProvider: providerCheck.preference,
      requestedModel: modelCheck.isOverride && modelCheck.model ? modelCheck.model.id : undefined,
      allowFallback: typeof allowFallback === "boolean" ? allowFallback : undefined,
    };

    // CASE -3: PDF MAKER STUDIO MODE
    if (mode === "pdf") {
      const spaceContextLines: string[] = [];
      if (sanitizedSpaceContext?.name) {
        spaceContextLines.push(`Space: ${sanitizedSpaceContext.name}`);
      }
      if (sanitizedSpaceContext?.instructions) {
        spaceContextLines.push(`Instructions: ${sanitizedSpaceContext.instructions}`);
      }
      if (sanitizedSpaceContext?.knowledgeDocs?.length) {
        spaceContextLines.push(
          sanitizedSpaceContext.knowledgeDocs
            .map((d) => `${d.title}: ${d.content.slice(0, 1000)}`)
            .join("\n")
        );
      }
      const spaceCtx = spaceContextLines.length > 0 ? spaceContextLines.join("\n\n") : undefined;
      const historyLines = Array.isArray(messages)
        ? messages
            .slice(-6, -1)
            .map((m: any) => {
              const roleLabel = m?.role === "user" ? "User" : "Imbris";
              const text = String(m?.content || "").replace(/\s+/g, " ").trim().slice(0, 450);
              return text ? `${roleLabel}: ${text}` : "";
            })
            .filter(Boolean)
            .join("\n")
        : "";

      try {
        const pdfRes = await generateImbrisPdfDocument({
          prompt: userPrompt,
          layout: rawPdfOptions?.layout === "study" ? "study" : "executive",
          accent: rawPdfOptions?.accent,
          historyContext: historyLines || undefined,
          spaceContext: spaceCtx,
          personalizationContext,
          engineId,
          requestedProvider: providerCheck.preference,
          requestedModel: modelCheck.isOverride && modelCheck.model ? modelCheck.model.id : undefined,
          allowFallback: typeof allowFallback === "boolean" ? allowFallback : undefined,
          turboMode,
          signal: options?.signal,
          onProgress: (evt) => {
            options?.onStreamEvent?.({
              event: "progress",
              data: evt,
            });
          },
        });

        const pdfPayload = {
          content: pdfRes.content,
          engineId: engineCheck.isOverride ? engineId : "core",
          providerUsed: pdfRes.providerUsed,
          modelUsed: pdfRes.modelUsed,
          fallbackUsed: pdfRes.fallbackUsed,
          durationMs: pdfRes.durationMs,
          grounded: pdfRes.grounded,
          usage: pdfRes.usage,
          routingTierUsed: "deep" as const,
          sources: pdfRes.sources.length > 0 ? pdfRes.sources : undefined,
          pdfDocument: pdfRes.pdfDocument,
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: pdfPayload });
        }
        return { status: 200, payload: pdfPayload };
      } catch (err: any) {
        return {
          status: 502,
          payload: {
            error:
              err?.message || "Failed to generate PDF document. Please try again.",
          },
        };
      }
    }

    // CASE -2: AUTONOMOUS MULTI-STEP AGENT MODE
    if (mode === "agent") {
      const spaceContextLines: string[] = [];
      if (sanitizedSpaceContext?.name) {
        spaceContextLines.push(`Space: ${sanitizedSpaceContext.name}`);
      }
      if (sanitizedSpaceContext?.instructions) {
        spaceContextLines.push(`Instructions: ${sanitizedSpaceContext.instructions}`);
      }
      if (sanitizedSpaceContext?.knowledgeDocs?.length) {
        spaceContextLines.push(
          sanitizedSpaceContext.knowledgeDocs
            .map((d) => `${d.title}: ${d.content.slice(0, 1000)}`)
            .join("\n")
        );
      }
      const spaceCtx = spaceContextLines.length > 0 ? spaceContextLines.join("\n\n") : undefined;
      const memoryCtx =
        sanitizedMemoryItems.length > 0
          ? sanitizedMemoryItems.map((m) => `- ${m.content}`).join("\n")
          : undefined;
      const historyLines = Array.isArray(messages)
        ? messages
            .slice(-6, -1)
            .map((m: any) => {
              const roleLabel = m?.role === "user" ? "User" : "Imbris";
              const text = String(m?.content || "").replace(/\s+/g, " ").trim().slice(0, 500);
              return text ? `${roleLabel}: ${text}` : "";
            })
            .filter(Boolean)
            .join("\n")
        : "";

      try {
        const agentRes = await runImbrisAutonomousAgent({
          goal: userPrompt,
          historyContext: historyLines || undefined,
          spaceContext: spaceCtx,
          memoryContext: memoryCtx,
          personalizationContext,
          writingStyle,
          explainLikeIm10,
          turboMode,
          engineId,
          requestedProvider: providerCheck.preference,
          requestedModel: modelCheck.isOverride && modelCheck.model ? modelCheck.model.id : undefined,
          allowFallback: typeof allowFallback === "boolean" ? allowFallback : undefined,
          signal: options?.signal,
          onProgress: (evt) => {
            options?.onStreamEvent?.({
              event: "progress",
              data: evt,
            });
          },
          onDelta: (text) => {
            options?.onStreamEvent?.({
              event: "delta",
              data: { text },
            });
          },
        });

        const agentFollowUps =
          agentRes.agentRun.status === "completed"
            ? await generateFollowUpQuestions({
                userPrompt,
                assistantText: agentRes.content,
                mode: "agent",
                signal: options?.signal,
              })
            : undefined;

        const agentPayload = {
          content: agentRes.content,
          engineId: engineCheck.isOverride ? engineId : "core",
          providerUsed: agentRes.providerUsed,
          modelUsed: agentRes.modelUsed,
          fallbackUsed: agentRes.fallbackUsed,
          fallbackFrom: agentRes.fallbackFrom,
          durationMs: agentRes.durationMs,
          grounded: agentRes.grounded,
          groundingUnavailableReason: agentRes.groundingUnavailableReason,
          usage: agentRes.usage,
          routingTierUsed: "deep" as const,
          sources: agentRes.sources.length > 0 ? agentRes.sources : undefined,
          followUpQuestions: agentFollowUps,
          agentRun: agentRes.agentRun,
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: agentPayload });
        }
        return { status: 200, payload: agentPayload };
      } catch (err: any) {
        return {
          status: 502,
          payload: {
            error:
              err?.message ||
              "Autonomous Agent run encountered an unexpected error. Please try again.",
          },
        };
      }
    }

    // CASE -1: DAILY AI STUDY & EXAM COACH
    if (mode === "coach") {
      const spaceContextLines: string[] = [];
      if (sanitizedSpaceContext?.name) {
        spaceContextLines.push(`Space: ${sanitizedSpaceContext.name}`);
      }
      if (sanitizedSpaceContext?.instructions) {
        spaceContextLines.push(`Instructions: ${sanitizedSpaceContext.instructions}`);
      }
      if (sanitizedSpaceContext?.knowledgeDocs?.length) {
        spaceContextLines.push(
          sanitizedSpaceContext.knowledgeDocs
            .map((d) => `${d.title}: ${d.content.slice(0, 1000)}`)
            .join("\n")
        );
      }
      const spaceCtx =
        spaceContextLines.length > 0 ? spaceContextLines.join("\n\n") : undefined;

      try {
        const coachRes = await generateImbrisStudyPack({
          prompt: userPrompt,
          options: studyCoachOptions,
          explainLikeIm10,
          spaceInstructionContext: spaceCtx,
          signal: options?.signal,
          onProgress: (evt) => {
            options?.onStreamEvent?.({
              event: "progress",
              data: evt,
            });
          },
        });

        const coachPayload = {
          content: coachRes.content,
          engineId: "learning",
          providerUsed: "gemini",
          modelUsed: coachRes.model,
          fallbackUsed: coachRes.fallbackUsed,
          durationMs: coachRes.durationMs,
          studyPack: coachRes.studyPack,
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: coachPayload });
        }
        return { status: 200, payload: coachPayload };
      } catch (err: any) {
        return {
          status: 502,
          payload: {
            error:
              err?.message ||
              "Could not generate your Study Pack right now. Please try again.",
            isError: true,
          },
        };
      }
    }

    // CASE -2: REEL & VIDEO SCRIPT EDITOR STUDIO
    if (mode === "reels") {
      const spaceContextLines: string[] = [];
      if (sanitizedSpaceContext?.name) {
        spaceContextLines.push(`Space: ${sanitizedSpaceContext.name}`);
      }
      if (sanitizedSpaceContext?.instructions) {
        spaceContextLines.push(`Instructions: ${sanitizedSpaceContext.instructions}`);
      }
      if (sanitizedSpaceContext?.knowledgeDocs?.length) {
        spaceContextLines.push(
          sanitizedSpaceContext.knowledgeDocs
            .map((d) => `${d.title}: ${d.content.slice(0, 900)}`)
            .join("\n")
        );
      }
      const spaceCtx =
        spaceContextLines.length > 0 ? spaceContextLines.join("\n\n") : undefined;

      try {
        const reelRes = await generateImbrisReelProject({
          prompt: userPrompt,
          options: reelOptions,
          spaceInstructionContext: spaceCtx,
          signal: options?.signal,
          onProgress: (evt) => {
            options?.onStreamEvent?.({
              event: "progress",
              data: evt,
            });
          },
        });

        const reelPayload = {
          content: reelRes.content,
          engineId: "vision",
          providerUsed: "gemini",
          modelUsed: reelRes.model,
          fallbackUsed: reelRes.fallbackUsed,
          durationMs: reelRes.durationMs,
          reelProject: reelRes.reelProject,
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: reelPayload });
        }
        return { status: 200, payload: reelPayload };
      } catch (err: any) {
        return {
          status: 502,
          payload: {
            error:
              err?.message ||
              "Could not generate your Reel script right now. Please try again.",
            isError: true,
          },
        };
      }
    }

    // CASE 0: 8-SECOND AI STORYBOARD OR IMAGE-TO-VIDEO GENERATION
    if (isVideoRequest) {
      const spaceContextLines: string[] = [];
      if (sanitizedSpaceContext?.name) {
        spaceContextLines.push(`Space: ${sanitizedSpaceContext.name}`);
      }
      if (sanitizedSpaceContext?.instructions) {
        spaceContextLines.push(`Instructions: ${sanitizedSpaceContext.instructions}`);
      }
      if (sanitizedSpaceContext?.knowledgeDocs?.length) {
        spaceContextLines.push(
          sanitizedSpaceContext.knowledgeDocs
            .map((d) => `${d.title}: ${d.content.slice(0, 800)}`)
            .join("\n")
        );
      }

      const spaceCtx =
        spaceContextLines.length > 0 ? spaceContextLines.join("\n\n") : undefined;

      const inlineImage = hasImage ? resolveAttachmentInlineData(attachment) : null;
      const safeVideoHint =
        videoFormatHint === "cinematic_ai" ||
        videoFormatHint === "code_walkthrough" ||
        videoFormatHint === "template_motion" ||
        videoFormatHint === "storyboard" ||
        videoFormatHint === "auto"
          ? videoFormatHint
          : undefined;
      const hasValidStartingImage = Boolean(
        inlineImage && inlineImage.mimeType.startsWith("image/")
      );

      if (
        shouldUseCinematicVideoEngine({
          prompt: userPrompt,
          videoFormatHint: safeVideoHint,
          hasStartingImage: hasValidStartingImage,
        })
      ) {
        const startingDataUrl =
          hasValidStartingImage && inlineImage
            ? `data:${inlineImage.mimeType};base64,${inlineImage.data}`
            : undefined;

        const cineRes = await generateImbrisCinematicVideo({
          prompt: userPrompt,
          options: videoOptions,
          startingImageDataUrl: startingDataUrl,
          startingImageMimeType: inlineImage?.mimeType,
          spaceInstructionContext: spaceCtx,
          signal: options?.signal,
          onProgress: (evt) => {
            options?.onStreamEvent?.({
              event: "progress",
              data: evt,
            });
          },
        });

        const cinePayload = {
          content: cineRes.content,
          engineId: "vision",
          providerUsed: "gemini",
          modelUsed: cineRes.model,
          fallbackUsed: cineRes.fallbackUsed,
          durationMs: cineRes.durationMs,
          videoGeneration: cineRes.videoGeneration,
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: cinePayload });
        }
        return { status: 200, payload: cinePayload };
      }

      const videoSubMode = classifyVideoSubMode(
        userPrompt,
        hasValidStartingImage,
        safeVideoHint === "cinematic_ai" ? "auto" : safeVideoHint
      );

      if (videoSubMode === "image_to_video" && inlineImage && inlineImage.mimeType.startsWith("image/")) {
        const motionPlan = await generateImageToVideoPlanWithAI({
          prompt: userPrompt,
          imageBase64: inlineImage.data,
          imageMimeType: inlineImage.mimeType,
          sourceImageId:
            typeof activeMessage.id === "string" && activeMessage.id
              ? `img-${activeMessage.id}`
              : undefined,
          spaceInstructionContext: spaceCtx,
          signal: options?.signal,
        });

        const videoPayload = {
          content: `**${motionPlan.imageMotionSpec.title}** — ${motionPlan.imageMotionSpec.summary}`,
          engineId: "vision",
          providerUsed: motionPlan.provider,
          modelUsed: motionPlan.model,
          fallbackUsed: motionPlan.fallbackUsed,
          fallbackFrom: motionPlan.fallbackFrom,
          durationMs: motionPlan.durationMs,
          usage: motionPlan.usage,
          videoGeneration: {
            id: `vid-${Date.now()}`,
            prompt: userPrompt,
            title: motionPlan.imageMotionSpec.title,
            durationSec: 8,
            engineMode: "image_to_video" as const,
            imageMotionSpec: motionPlan.imageMotionSpec,
            status: "pending" as const,
            progressPct: 0,
          },
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: videoPayload });
        }
        return { status: 200, payload: videoPayload };
      }

      if (videoSubMode === "code_walkthrough") {
        const walkthroughPlan = await generateCodeWalkthroughVideoWithAI({
          prompt: userPrompt,
          spaceInstructionContext: spaceCtx,
          signal: options?.signal,
        });

        const videoPayload = {
          content: `**${walkthroughPlan.codeWalkthroughSpec.title}** — ${walkthroughPlan.codeWalkthroughSpec.summary}`,
          engineId: "reasoning",
          providerUsed: walkthroughPlan.provider,
          modelUsed: walkthroughPlan.model,
          fallbackUsed: walkthroughPlan.fallbackUsed,
          fallbackFrom: walkthroughPlan.fallbackFrom,
          durationMs: walkthroughPlan.durationMs,
          usage: walkthroughPlan.usage,
          videoGeneration: {
            id: `vid-${Date.now()}`,
            prompt: userPrompt,
            title: walkthroughPlan.codeWalkthroughSpec.title,
            durationSec: 8,
            engineMode: "code_walkthrough" as const,
            codeWalkthroughSpec: walkthroughPlan.codeWalkthroughSpec,
            status: "pending" as const,
            progressPct: 0,
          },
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: videoPayload });
        }
        return { status: 200, payload: videoPayload };
      }

      if (videoSubMode === "template_motion") {
        const templatePlan = await generateTemplateVideoWithAI({
          prompt: userPrompt,
          spaceInstructionContext: spaceCtx,
          signal: options?.signal,
        });

        const videoPayload = {
          content: `**${templatePlan.templateSpec.title}** — ${templatePlan.templateSpec.summary}`,
          engineId: "core",
          providerUsed: templatePlan.provider,
          modelUsed: templatePlan.model,
          fallbackUsed: templatePlan.fallbackUsed,
          fallbackFrom: templatePlan.fallbackFrom,
          durationMs: templatePlan.durationMs,
          usage: templatePlan.usage,
          videoGeneration: {
            id: `vid-${Date.now()}`,
            prompt: userPrompt,
            title: templatePlan.templateSpec.title,
            durationSec: 8,
            engineMode: "template_motion" as const,
            templateSpec: templatePlan.templateSpec,
            status: "pending" as const,
            progressPct: 0,
          },
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: videoPayload });
        }
        return { status: 200, payload: videoPayload };
      }

      const storyboardPlan = await generateVideoStoryboardWithAI({
        prompt: userPrompt,
        spaceInstructionContext: spaceCtx,
        signal: options?.signal,
      });

      const videoPayload = {
        content: `**${storyboardPlan.storyboardSpec.title}** — ${storyboardPlan.storyboardSpec.summary}`,
        engineId: "core",
        providerUsed: storyboardPlan.provider,
        modelUsed: storyboardPlan.model,
        fallbackUsed: storyboardPlan.fallbackUsed,
        fallbackFrom: storyboardPlan.fallbackFrom,
        durationMs: storyboardPlan.durationMs,
        usage: storyboardPlan.usage,
        videoGeneration: {
          id: `vid-${Date.now()}`,
          prompt: userPrompt,
          title: storyboardPlan.storyboardSpec.title,
          durationSec: 8,
          engineMode: "storyboard" as const,
          storyboardSpec: storyboardPlan.storyboardSpec,
          status: "pending" as const,
          progressPct: 0,
        },
      };

      if (options?.onStreamEvent) {
        options.onStreamEvent({ event: "done", data: videoPayload });
      }
      return { status: 200, payload: videoPayload };
    }

    // CASE 0.5: FREE CODE-TO-IMAGE (SVG + HTML5 CANVAS ART ENGINE)
    if (isImageRequest) {
      const spaceContextLines: string[] = [];
      if (sanitizedSpaceContext?.name) {
        spaceContextLines.push(`Space: ${sanitizedSpaceContext.name}`);
      }
      if (sanitizedSpaceContext?.instructions) {
        spaceContextLines.push(`Instructions: ${sanitizedSpaceContext.instructions}`);
      }
      if (sanitizedSpaceContext?.knowledgeDocs?.length) {
        spaceContextLines.push(
          sanitizedSpaceContext.knowledgeDocs
            .map((d) => `${d.title}: ${d.content.slice(0, 800)}`)
            .join("\n")
        );
      }

      const spaceCtx =
        spaceContextLines.length > 0 ? spaceContextLines.join("\n\n") : undefined;

      const safeImageHint =
        imageFormatHint === "code_card" ||
        imageFormatHint === "diagram_chart" ||
        imageFormatHint === "html_card" ||
        imageFormatHint === "svg_art" ||
        imageFormatHint === "auto"
          ? imageFormatHint
          : undefined;

      const useNeural = shouldUseNeuralImageEngine({
        prompt: userPrompt,
        imageFormatHint: safeImageHint,
        enginePreference:
          imageOptions?.enginePreference === "neural" ||
          imageOptions?.enginePreference === "code" ||
          imageOptions?.enginePreference === "auto"
            ? imageOptions.enginePreference
            : "auto",
      });

      if (useNeural) {
        const neuralResult = await generateImbrisNeuralImage({
          prompt: userPrompt,
          options: imageOptions,
          spaceInstructionContext: spaceCtx,
          signal: options?.signal,
          onProgress: (evt) => {
            options?.onStreamEvent?.({
              event: "progress",
              data: evt,
            });
          },
        });

        const neuralPayload = {
          content: neuralResult.content,
          engineId: "vision",
          providerUsed: "gemini",
          modelUsed: neuralResult.model,
          fallbackUsed: neuralResult.fallbackUsed,
          fallbackFrom: neuralResult.fallbackFrom
            ? {
                provider: "gemini",
                model: neuralResult.fallbackFrom.model,
                reason: neuralResult.fallbackFrom.reason,
              }
            : undefined,
          durationMs: neuralResult.durationMs,
          imageGeneration: neuralResult.imageGeneration,
        };

        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: neuralPayload });
        }
        return { status: 200, payload: neuralPayload };
      }

      const imageResult = await generateCodeToImageWithAI({
        prompt: userPrompt,
        imageFormatHint: safeImageHint,
        spaceInstructionContext: spaceCtx,
        signal: options?.signal,
      });

      const imagePayload = {
        content: `**${imageResult.spec.title}** — ${imageResult.spec.summary}`,
        engineId: "core",
        providerUsed: imageResult.provider,
        modelUsed: imageResult.model,
        fallbackUsed: imageResult.fallbackUsed,
        fallbackFrom: imageResult.fallbackFrom,
        durationMs: imageResult.durationMs,
        usage: imageResult.usage,
        imageGeneration: {
          id: `cimg-${Date.now()}`,
          prompt: userPrompt,
          title: imageResult.spec.title,
          engineType: "code" as const,
          spec: imageResult.spec,
          status: "pending" as const,
        },
      };

      if (options?.onStreamEvent) {
        options.onStreamEvent({ event: "done", data: imagePayload });
      }
      return { status: 200, payload: imagePayload };
    }

    // CASE A: QUIZ GENERATOR MODE
    if (isQuizRequest) {
      const topic = quizTopic || userPrompt || "General Knowledge";

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                question: { type: Type.STRING },
                options: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                correctOptionIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
              },
              required: ["id", "question", "options", "correctOptionIndex", "explanation"],
            },
          },
        },
        required: ["topic", "difficulty", "questions"],
      };

      const result = await generateUnifiedContent({
        ...commonRoutingFields,
        contents,
        systemInstruction,
        responseSchema,
        turboMode,
        thinkingDepth,
        signal: options?.signal,
      });

      const parsedQuiz = extractJsonFromText<any>(result.text, {});
      const validQuestions = sanitizeQuizQuestions(parsedQuiz.questions);
      if (validQuestions.length === 0) {
        const failedPayload = {
          content:
            "I could not generate a valid quiz with verifiable answer keys for that request. Please try again or specify the topic clearly.",
          engineId: engineCheck.isOverride ? engineId : "learning",
          providerUsed: result.provider,
          modelUsed: result.model,
          fallbackUsed: result.fallbackUsed,
          fallbackFrom: result.fallbackFrom,
          durationMs: result.durationMs,
          grounded: result.grounded,
          usage: result.usage,
          isError: true,
          errorCategory: "validation",
        };
        if (options?.onStreamEvent) {
          options.onStreamEvent({ event: "done", data: failedPayload });
        }
        return { status: 200, payload: failedPayload };
      }

      const quizData = {
        topic: typeof parsedQuiz.topic === "string" && parsedQuiz.topic.trim() ? parsedQuiz.topic.trim() : topic,
        difficulty:
          typeof parsedQuiz.difficulty === "string" && parsedQuiz.difficulty.trim()
            ? parsedQuiz.difficulty.trim()
            : quizDifficulty,
        questions: validQuestions,
      };
      const payload = {
        content: `I've generated a ${quizData.difficulty}-level quiz on **${quizData.topic}**. Answer the questions below to test your understanding.`,
        engineId: engineCheck.isOverride ? engineId : "learning",
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        grounded: result.grounded,
        usage: result.usage,
        quiz: quizData,
      };
      if (options?.onStreamEvent) {
        options.onStreamEvent({ event: "done", data: payload });
      }
      return { status: 200, payload };
    }

    // CASE B: FACT CHECK MODE
    if (isFactCheckRequest) {
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          contentMarkdown: {
            type: Type.STRING,
            description:
              "Detailed structural markdown report with sections: Context, Investigation, and Final verdict",
          },
          confidenceScore: {
            type: Type.INTEGER,
            description: "Percentage reflecting exact certainty of verdict 0-100",
          },
          reliabilityScore: {
            type: Type.INTEGER,
            description: "Percentage reflecting source credibility 0-100",
          },
          verdict: {
            type: Type.STRING,
            description: "'verified' | 'misleading' | 'unverified' | 'debunked'",
          },
          explanation: {
            type: Type.STRING,
            description: "One sentence executive explanation of the check",
          },
          sourcesChecked: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: [
          "contentMarkdown",
          "confidenceScore",
          "reliabilityScore",
          "verdict",
          "explanation",
          "sourcesChecked",
        ],
      };

      const result = await generateUnifiedContent({
        ...commonRoutingFields,
        contents,
        systemInstruction,
        useSearch,
        responseSchema,
        turboMode,
        thinkingDepth,
        signal: options?.signal,
      });

      const parsedFact = extractJsonFromText<any>(result.text, {});
      const sourcesChecked: string[] = Array.isArray(parsedFact.sourcesChecked)
        ? parsedFact.sourcesChecked
            .map((s: any) => (typeof s === "string" ? s.trim() : ""))
            .filter(Boolean)
        : [];
      const rawFactSources: GroundingSource[] = mergeWithLiveSources(
        (result.sources || []).filter(
          (s) => typeof s?.uri === "string" && /^https?:\/\//i.test(s.uri)
        )
      );
      const enrichedFact =
        rawFactSources.length > 0
          ? await enrichSourcesWithIndexMap({
              rawSources: rawFactSources,
              prompt: userPrompt,
              intentResult: { ...sourceIntent, intent: "news_factual" },
              resolveRedirects: rawFactSources.some((s) =>
                s.uri.includes("vertexaisearch.cloud.google.com")
              ),
              signal: options?.signal,
            })
          : { sources: [], rawToEnrichedIndex: new Map<number, number>() };
      const verifiedSources = enrichedFact.sources;
      const factContent = annotateContentWithInlineCitations({
        content: parsedFact.contentMarkdown || result.text,
        sources: verifiedSources,
        groundingSupports: result.groundingSupports,
        rawToEnrichedIndex: enrichedFact.rawToEnrichedIndex,
      });
      const followUpQuestions = await generateFollowUpQuestions({
        userPrompt,
        assistantText: factContent,
        mode: "factcheck",
        signal: options?.signal,
      });
      const allowedVerdicts = new Set(["verified", "misleading", "unverified", "debunked"]);
      const rawVerdict = String(parsedFact.verdict || "unverified").toLowerCase().trim();
      const normalizedVerdict = allowedVerdicts.has(rawVerdict) ? rawVerdict : "unverified";
      const clampScore = (val: unknown, fallback: number) =>
        typeof val === "number" && Number.isFinite(val)
          ? Math.max(0, Math.min(100, Math.round(val)))
          : fallback;

      const payload = {
        content: factContent,
        engineId: engineCheck.isOverride ? engineId : "core",
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        grounded: Boolean((result.grounded || liveWebSources.length > 0) && verifiedSources.length > 0),
        groundingUnavailableReason:
          liveWebSources.length > 0 ? undefined : result.groundingUnavailableReason,
        usage: result.usage,
        sources: verifiedSources.length > 0 ? verifiedSources : undefined,
        followUpQuestions,
        factCheck: {
          confidenceScore: clampScore(parsedFact.confidenceScore, 50),
          reliabilityScore: clampScore(parsedFact.reliabilityScore, 50),
          verdict: normalizedVerdict,
          explanation:
            typeof parsedFact.explanation === "string" && parsedFact.explanation.trim()
              ? parsedFact.explanation.trim()
              : "Verification completed.",
          sourcesChecked,
        },
      };
      if (options?.onStreamEvent) {
        options.onStreamEvent({ event: "done", data: payload });
      }
      return { status: 200, payload };
    }

    // CASE C: DEEP RESEARCH MODE
    if (mode === "research") {
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING, description: "Brief high level TL;DR summary" },
          detailedFindings: {
            type: Type.STRING,
            description: "Extensive deep dive report with formatting and bullet points",
          },
          keyInsights: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "3 to 5 core takeaway insights from the topic",
          },
        },
        required: ["executiveSummary", "detailedFindings", "keyInsights"],
      };

      const result = await generateUnifiedContent({
        ...commonRoutingFields,
        contents,
        systemInstruction,
        useSearch,
        responseSchema,
        turboMode,
        thinkingDepth,
        signal: options?.signal,
        timeoutMs: 55000,
      });

      const parsedReport = extractJsonFromText<any>(result.text, {});
      const executiveSummary = parsedReport.executiveSummary || "Research summary generated.";
      const detailedFindings = parsedReport.detailedFindings || result.text;
      const keyInsights = Array.isArray(parsedReport.keyInsights) ? parsedReport.keyInsights : [];
      const rawResearchSources: GroundingSource[] = mergeWithLiveSources(result.sources || []);
      const enrichedResearch =
        rawResearchSources.length > 0
          ? await enrichSourcesWithIndexMap({
              rawSources: rawResearchSources,
              prompt: userPrompt,
              intentResult: { ...sourceIntent, intent: "research" },
              resolveRedirects: rawResearchSources.some((s) =>
                s.uri.includes("vertexaisearch.cloud.google.com")
              ),
              signal: options?.signal,
            })
          : { sources: [], rawToEnrichedIndex: new Map<number, number>() };
      const sources = enrichedResearch.sources;
      const annotatedDetailedFindings = annotateContentWithInlineCitations({
        content: detailedFindings,
        sources,
        groundingSupports: result.groundingSupports,
        rawToEnrichedIndex: enrichedResearch.rawToEnrichedIndex,
      });
      const researchContent = `### Executive Summary\n${executiveSummary}\n\n### Detailed Findings\n${annotatedDetailedFindings}`;
      const followUpQuestions = await generateFollowUpQuestions({
        userPrompt,
        assistantText: researchContent,
        mode: "research",
        signal: options?.signal,
      });
      const isGroundedResearch = Boolean(
        (result.grounded || liveWebSources.length > 0) && sources.length > 0
      );

      const payload = {
        content: researchContent,
        engineId: engineCheck.isOverride ? engineId : "core",
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        grounded: isGroundedResearch,
        groundingUnavailableReason:
          liveWebSources.length > 0 ? undefined : result.groundingUnavailableReason,
        usage: result.usage,
        sources,
        followUpQuestions,
        researchReport: {
          executiveSummary,
          detailedFindings: annotatedDetailedFindings,
          keyInsights,
          references: sources,
          grounded: isGroundedResearch,
          groundingNote: !isGroundedResearch
            ? "Live web search returned no citations for this turn; findings below reflect model synthesis rather than verified live web retrieval."
            : undefined,
        },
      };
      if (options?.onStreamEvent) {
        options.onStreamEvent({ event: "done", data: payload });
      }
      return { status: 200, payload };
    }

    // CASE E: SILENT SMART AUTO-COMPARE (complex general queries & legacy arena mode)
    const useAutoConsensus = shouldTriggerSmartAutoConsensus({
      prompt: userPrompt,
      mode,
      engineId,
      hasUrls,
      requestedProviderPreference: providerCheck.preference,
      hasModelOverride: modelCheck.isOverride,
      isQuizRequest,
      isFactCheckRequest,
    });

    if (useAutoConsensus) {
      if (options?.stream && options.onStreamEvent) {
        options.onStreamEvent({
          event: "meta",
          data: {
            engineId: engineCheck.isOverride ? engineId : "reasoning",
          },
        });
      }

      const { arenaResult, primaryResult } = await generateArenaConsensus({
        ...commonRoutingFields,
        mode: "arena",
        contents,
        systemInstruction,
        useSearch,
        turboMode,
        thinkingDepth,
        signal: options?.signal,
      });

      const resolvedContent = arenaResult.consensusMarkdown || primaryResult.text || "";
      if (options?.stream && options.onStreamEvent && resolvedContent) {
        options.onStreamEvent({ event: "delta", data: { text: resolvedContent } });
      }

      const rawArenaSources = primaryResult.sources || [];
      const enrichedArena = await enrichSourcesWithIndexMap({
        rawSources: rawArenaSources,
        prompt: userPrompt,
        intentResult: sourceIntent,
        resolveRedirects: rawArenaSources.some((s) =>
          s.uri.includes("vertexaisearch.cloud.google.com")
        ),
        signal: options?.signal,
      });
      const enrichedArenaSources = enrichedArena.sources;
      const annotatedArenaContent = annotateContentWithInlineCitations({
        content: resolvedContent,
        sources: enrichedArenaSources,
        groundingSupports: primaryResult.groundingSupports,
        rawToEnrichedIndex: enrichedArena.rawToEnrichedIndex,
      });
      const arenaFollowUps = await generateFollowUpQuestions({
        userPrompt,
        assistantText: annotatedArenaContent,
        mode,
        signal: options?.signal,
      });

      const payload = {
        content: annotatedArenaContent,
        engineId: engineCheck.isOverride ? engineId : "reasoning",
        providerUsed: primaryResult.provider,
        modelUsed: primaryResult.model,
        fallbackUsed: false,
        durationMs: arenaResult.totalDurationMs,
        grounded: primaryResult.grounded,
        groundingUnavailableReason: primaryResult.groundingUnavailableReason,
        usage: primaryResult.usage,
        sources: enrichedArenaSources.length > 0 ? enrichedArenaSources : undefined,
        followUpQuestions: arenaFollowUps,
      };
      if (options?.onStreamEvent) {
        options.onStreamEvent({ event: "done", data: payload });
      }
      return { status: 200, payload };
    }

    // CASE D: STANDARD / STUDY / WRITING / REASONING / VISION / LANGUAGE CHAT
    const webBuildPreferredModel =
      webSkillsForPhotos?.shouldActivate && !commonRoutingFields.requestedModel
        ? ACTIVE_GEMINI_MODELS.fallbackChat
        : undefined;

    if (options?.stream && options.onStreamEvent) {
      const result = await generateUnifiedStream(
        {
          ...commonRoutingFields,
          preferredGeminiModel: webBuildPreferredModel,
          contents,
          systemInstruction,
          useSearch,
          turboMode,
          thinkingDepth,
          signal: options.signal,
        },
        (chunkText) => {
          options.onStreamEvent?.({ event: "delta", data: { text: chunkText } });
        },
        (meta) => {
          options.onStreamEvent?.({
            event: "meta",
            data: {
              engineId,
              providerUsed: meta.provider,
              modelUsed: meta.model,
              routingTierUsed,
            },
          });
        }
      );

      const rawStreamSources = mergeWithLiveSources(result.sources || []);
      const [enrichedStream, streamFollowUps] = await Promise.all([
        enrichSourcesWithIndexMap({
          rawSources: rawStreamSources,
          prompt: userPrompt,
          intentResult: sourceIntent,
          resolveRedirects: rawStreamSources.some((s) =>
            s.uri.includes("vertexaisearch.cloud.google.com")
          ),
          signal: options.signal,
        }),
        generateFollowUpQuestions({
          userPrompt,
          assistantText: result.text || "",
          mode,
          signal: options.signal,
        }),
      ]);
      const streamSnippets = new Map<number, string>();
      if (Array.isArray(result.groundingSupports)) {
        for (const sup of result.groundingSupports) {
          const segText = String(sup?.segmentText || "").replace(/\s+/g, " ").trim();
          if (!segText || !Array.isArray(sup?.sourceIndices)) continue;
          for (const rawIdx of sup.sourceIndices) {
            const enrichedIdx = enrichedStream.rawToEnrichedIndex.get(rawIdx);
            if (typeof enrichedIdx === "number" && !streamSnippets.has(enrichedIdx)) {
              streamSnippets.set(enrichedIdx, segText.slice(0, 260));
            }
          }
        }
      }
      const enrichedStreamSources = enrichedStream.sources.map((src, sIdx) => {
        const snippet = streamSnippets.get(sIdx);
        return snippet ? { ...src, snippet } : src;
      });
      const annotatedStreamContent = annotateContentWithInlineCitations({
        content: result.text || "",
        sources: enrichedStreamSources,
        groundingSupports: result.groundingSupports,
        rawToEnrichedIndex: enrichedStream.rawToEnrichedIndex,
      });

      const finalStreamContent = await finalizeWebBuildContent(annotatedStreamContent);

      const payload = {
        content: finalStreamContent,
        engineId,
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        grounded: Boolean(
          (result.grounded || liveWebSources.length > 0) && enrichedStreamSources.length > 0
        ),
        groundingUnavailableReason:
          liveWebSources.length > 0 ? undefined : result.groundingUnavailableReason,
        usage: result.usage,
        routingTierUsed,
        sources: enrichedStreamSources.length > 0 ? enrichedStreamSources : undefined,
        followUpQuestions: streamFollowUps,
      };
      options.onStreamEvent({ event: "done", data: payload });
      return { status: 200, payload };
    }

    const result = await generateUnifiedContent({
      ...commonRoutingFields,
      preferredGeminiModel: webBuildPreferredModel,
      contents,
      systemInstruction,
      useSearch,
      turboMode,
      thinkingDepth,
      signal: options?.signal,
    });

    const rawSources = mergeWithLiveSources(result.sources || []);
    const [enrichedNonStream, nonStreamFollowUps] = await Promise.all([
      enrichSourcesWithIndexMap({
        rawSources,
        prompt: userPrompt,
        intentResult: sourceIntent,
        resolveRedirects: rawSources.some((s) =>
          s.uri.includes("vertexaisearch.cloud.google.com")
        ),
        signal: options?.signal,
      }),
      generateFollowUpQuestions({
        userPrompt,
        assistantText: result.text || "",
        mode,
        signal: options?.signal,
      }),
    ]);
    const nonStreamSnippets = new Map<number, string>();
    if (Array.isArray(result.groundingSupports)) {
      for (const sup of result.groundingSupports) {
        const segText = String(sup?.segmentText || "").replace(/\s+/g, " ").trim();
        if (!segText || !Array.isArray(sup?.sourceIndices)) continue;
        for (const rawIdx of sup.sourceIndices) {
          const enrichedIdx = enrichedNonStream.rawToEnrichedIndex.get(rawIdx);
          if (typeof enrichedIdx === "number" && !nonStreamSnippets.has(enrichedIdx)) {
            nonStreamSnippets.set(enrichedIdx, segText.slice(0, 260));
          }
        }
      }
    }
    const enrichedSources = enrichedNonStream.sources.map((src, sIdx) => {
      const snippet = nonStreamSnippets.get(sIdx);
      return snippet ? { ...src, snippet } : src;
    });
    const annotatedContent = annotateContentWithInlineCitations({
      content: result.text || "",
      sources: enrichedSources,
      groundingSupports: result.groundingSupports,
      rawToEnrichedIndex: enrichedNonStream.rawToEnrichedIndex,
    });

    const finalNonStreamContent = await finalizeWebBuildContent(annotatedContent);

    return {
      status: 200,
      payload: {
        content: finalNonStreamContent,
        engineId,
        providerUsed: result.provider,
        modelUsed: result.model,
        fallbackUsed: result.fallbackUsed,
        fallbackFrom: result.fallbackFrom,
        durationMs: result.durationMs,
        grounded: Boolean((result.grounded || liveWebSources.length > 0) && enrichedSources.length > 0),
        groundingUnavailableReason:
          liveWebSources.length > 0 ? undefined : result.groundingUnavailableReason,
        usage: result.usage,
        routingTierUsed,
        sources: enrichedSources.length > 0 ? enrichedSources : undefined,
        followUpQuestions: nonStreamFollowUps,
      },
    };
  } catch (err: any) {
    if (options?.signal?.aborted || err?.errorCategory === "cancelled") {
      return {
        status: 499,
        payload: {
          cancelled: true,
          error: "Request cancelled by user.",
        },
      };
    }

    if (
      err?.statusCode === 400 &&
      (err?.errorCategory === "validation" ||
        err?.errorCategory === "provider_disabled" ||
        err?.errorCategory === "capability_mismatch")
    ) {
      return {
        status: 400,
        payload: {
          error: err.message || "Invalid AI routing request.",
          errorCategory: err.errorCategory,
          isError: true,
        },
      };
    }

    const safeSummary = [
      err?.geminiError ? `gemini=${err.geminiError}` : "",
      err?.anthropicError ? `anthropic=${err.anthropicError}` : "",
      err?.groqError ? `groq=${err.groqError}` : "",
      err?.openrouterError ? `openrouter=${err.openrouterError}` : "",
    ]
      .filter(Boolean)
      .join(" | ")
      .slice(0, 400);
    console.info(
      "[Imbris Gateway] AI Request Error:",
      err?.errorCategory || "provider_error",
      safeSummary || String(err?.message || "").slice(0, 200)
    );
    const reasonLines: string[] = [];
    if (err?.geminiError) {
      reasonLines.push(`- **Gemini Error:** ${err.geminiError}`);
    }
    if (err?.groqError) {
      reasonLines.push(`- **Groq Backup Error:** ${err.groqError}`);
    }
    if (err?.openrouterError) {
      reasonLines.push(`- **OpenRouter Backup Error:** ${err.openrouterError}`);
    }
    if (err?.anthropicError) {
      reasonLines.push(`- **Claude Error:** ${err.anthropicError}`);
    }
    const reasonDetails =
      reasonLines.length > 0
        ? reasonLines.join("\n")
        : `**Reason:** ${err?.message || "Unknown gateway timeout"}`;

    const errorPayload = {
      content: `### 🔴 System Alert\n\nImbris's secure core could not complete the request because the active AI provider returned an error:\n\n${reasonDetails}\n\n*Please verify your provider configuration, quota, or validity in AI Studio **Settings > Secrets** or your environment settings.*`,
      engineId: "core",
      isError: true,
      errorCategory: err?.errorCategory || "provider_error",
    };

    if (options?.onStreamEvent) {
      options.onStreamEvent({ event: "error", data: errorPayload });
    }

    return {
      status: 200,
      payload: errorPayload,
    };
  }
}

export async function handleGenerateTitleRequest(
  body: any,
  signal?: AbortSignal
): Promise<{ status: number; payload: Record<string, any> }> {
  try {
    const { prompt, response } = body || {};
    if (!prompt) {
      return { status: 400, payload: { error: "No prompt provided" } };
    }

    const systemInstruction =
      "You are a helpful assistant. Generate a highly concise, clear, and professional chat title in **English** summarizing the user query and response. " +
      "CRITICAL RULES:\n" +
      "- ALWAYS write the title in natural **English** using Title Case (even if the prompt or response is in Hindi, Hinglish, Devanagari, or any other language — translate the meaning into English).\n" +
      "- Never copy raw Hindi, Hinglish, or non-English words unless they are proper nouns (like names of people, cities, brands, or programming languages).\n" +
      "- The title must be between 2 to 5 words long.\n" +
      "- Do NOT wrap the title in quotes, backticks, or any markdown.\n" +
      "- Do NOT use any emojis, trailing punctuation, or special characters.\n" +
      "- Respond ONLY with the English title itself, with no extra text or pleasantries.";

    const safePrompt = String(prompt).slice(0, 600);
    const safeResponse = String(response || "").slice(0, 800);

    const result = await generateUnifiedContent({
      taskType: "title",
      contents: [
        {
          role: "user",
          parts: [
            { text: `Prompt: ${safePrompt}\n\nResponse: ${safeResponse}\n\nGenerate English Title:` },
          ],
        },
      ],
      systemInstruction,
      turboMode: true,
      signal,
    });

    const title = (result.text || "")
      .replace(/\r?\n+/g, " ")
      .trim()
      .replace(/^["'`]+|["'`]+$/g, "")
      .replace(/[#*_`]+/g, "")
      .replace(/[.!?:;]+$/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);

    return {
      status: 200,
      payload: {
        title: title || "New Chat",
        providerUsed: result.provider,
        modelUsed: result.model,
        durationMs: result.durationMs,
      },
    };
  } catch {
    return { status: 200, payload: { title: "New Chat" } };
  }
}
