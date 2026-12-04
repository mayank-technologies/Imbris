/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type } from "@google/genai";
import {
  generateUnifiedContent,
  extractJsonFromText,
  GroundingSource,
} from "./aiProvider";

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
  console.info(`[Nexa Link Analyzer] Analyzing URL: ${url}`);
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.toLowerCase();
    const pathname = urlObj.pathname;

    // 1. Google Docs, Sheets, Slides
    if (hostname.includes("docs.google.com")) {
      if (pathname.includes("/document/d/")) {
        const docIdMatch = pathname.match(/\/document\/d\/([a-zA-Z0-9-_]+)/);
        if (docIdMatch) {
          const docId = docIdMatch[1];
          const exportUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
          const res = await fetch(exportUrl, { signal: AbortSignal.timeout(4000) });
          if (res.ok) {
            const text = await res.text();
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
          const res = await fetch(exportUrl, { signal: AbortSignal.timeout(4000) });
          if (res.ok) {
            const csv = await res.text();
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
          const res = await fetch(exportUrl, { signal: AbortSignal.timeout(6000) });
          if (res.ok) {
            const arrayBuffer = await res.arrayBuffer();
            const base64 = Buffer.from(arrayBuffer).toString("base64");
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
        const owner = parts[0];
        const repo = parts[1];
        const gitHubApiUrl = `https://api.github.com/repos/${owner}/${repo}`;
        let repoData: any = null;
        let readmeText = "";

        try {
          const apiRes = await fetch(gitHubApiUrl, {
            headers: { "User-Agent": "Imbris-Link-Analyzer" },
            signal: AbortSignal.timeout(3000),
          });
          if (apiRes.ok) {
            repoData = await apiRes.json();
          }
        } catch (e) {
          console.error("[Nexa Link Analyzer] GitHub API error:", e);
        }

        try {
          const readmeRes = await fetch(
            `https://raw.githubusercontent.com/${owner}/${repo}/main/README.md`,
            { signal: AbortSignal.timeout(3000) }
          );
          if (readmeRes.ok) {
            readmeText = await readmeRes.text();
          } else {
            const readmeResMaster = await fetch(
              `https://raw.githubusercontent.com/${owner}/${repo}/master/README.md`,
              { signal: AbortSignal.timeout(3000) }
            );
            if (readmeResMaster.ok) {
              readmeText = await readmeResMaster.text();
            }
          }
        } catch (e) {
          console.error("[Nexa Link Analyzer] GitHub README error:", e);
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
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("pdf") || pathname.endsWith(".pdf")) {
          const contentLength = parseInt(res.headers.get("content-length") || "0", 10);
          if (contentLength > 12 * 1024 * 1024) {
            return {
              url,
              type: "pdf-file-large",
              title: pathname.split("/").pop() || "PDF Document",
              isPrivateOrError: true,
              errorMessage: "PDF file is too large (>12MB) for direct server processing.",
            };
          }
          const arrayBuffer = await res.arrayBuffer();
          const base64 = Buffer.from(arrayBuffer).toString("base64");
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
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(4500),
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
      const arrayBuffer = await res.arrayBuffer();
      const base64 = Buffer.from(arrayBuffer).toString("base64");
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
      const html = await res.text();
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
    console.error(`[Nexa Link Analyzer] Fetch exception for ${url}:`, err);
    return {
      url,
      type: "webpage-error",
      isPrivateOrError: true,
      errorMessage: err.message || "Timeout or network unreachable",
    };
  }
}

export async function handleChatRequest(
  body: any
): Promise<{ status: number; payload: Record<string, any> }> {
  try {
    const {
      messages,
      mode = "general",
      explainLikeIm10 = false,
      writingStyle = "casual",
      quizTopic = "",
      quizDifficulty = "medium",
      personalizationContext = "",
      turboMode = true,
      otherSessions = [],
    } = body || {};

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return { status: 400, payload: { error: "No messages provided" } };
    }

    const activeMessage = messages[messages.length - 1];
    const userPrompt = activeMessage.content || "";
    const attachment = activeMessage.attachment;
    const hasImage = !!(attachment && attachment.type === "image");

    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const detectedUrls = Array.from(new Set(userPrompt.match(urlRegex) || [])) as string[];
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

    const engineId = routeTask(userPrompt, mode, hasImage);

    let systemInstruction =
      "You are Imbris Core - an intelligent, helpful, highly premium, trustworthy AI chatbot designed with ultimate professional craftsmanship. You express answers in beautiful markdown with rich structure. Do not output any loading bars, neon effects or system-internal trace lines. IMPORTANT: ONLY if the user explicitly asks about who created you, built you, made you, or who your founder is, should you respond simply and clearly that you were created by Mayank (or in appropriate dialect/language like 'मुझे मयंक ने बनाया है' or 'Mayank ne banaya hai'). NEVER volunteer this information or mention your creator unless directly and explicitly asked about it first. CRITICAL: Always respond/reply to the user in the EXACT same language, dialect, or conversational slang that the user used to write their message (e.g., if the user asks in Hindi, Hinglish, Haryanvi, Spanish, etc., you MUST reply in that exact same tongue and tone).";

    if (hasUrls) {
      systemInstruction +=
        "\n\nUNIVERSAL LINK ANALYZER SYSTEM MODULE:\n" +
        "You have been activated as the Imbris Universal Link Analyzer. For every link provided by the user, perform a comprehensive, intelligent, high-fidelity analysis. Do NOT use lazy placeholders. " +
        "Provide the following structured sections (use emojis, headings, bullet points, and tables beautifully):\n" +
        "1. 🌐 LINK OVERVIEW: Title, URL, Content Type, Domain Reputation.\n" +
        "2. 📝 EXECUTIVE SUMMARY: A concise summary of the page/content.\n" +
        "3. 🔍 DETAILED BREAKDOWN: In-depth, comprehensive explanation of the content.\n" +
        "4. 💡 KEY POINTS & IMPORTANT FACTS: Extraction of key facts, tables, headings, and crucial data.\n" +
        "5. ⚖️ PROS & CONS: Balanced evaluation (when applicable).\n" +
        "6. 🛠️ TECHNICAL ANALYSIS (if applicable): For GitHub, identify programming languages, frameworks, and project structure. For code files, analyze logic.\n" +
        "7. 🛡️ SECURITY & TRUST ASSESSMENT: Check for phishing, scams, suspicious domains, fake websites, or login walls. Analyze the domain/URL safety.\n" +
        "8. 🚀 SEO & METADATA ANALYSIS: For websites, analyze SEO tags, performance hints, and indexability.\n" +
        "9. 🔮 AI-GENERATED RECOMMENDATIONS & FINAL CONCLUSION: Actionable ideas, logical next steps, and wrap-up.\n" +
        "\n" +
        "If multiple links are provided, you MUST compare them together side-by-side using a clean Markdown table with headers, highlighting their main differences, purposes, and ratings.\n" +
        "Answer any follow-up questions about these links with high accuracy using the preserved context.";
    }

    if (personalizationContext) {
      systemInstruction += `\nRemember this user persona/instructions: ${personalizationContext}`;
    }

    if (otherSessions && otherSessions.length > 0) {
      let pastChatsSummary = "\n\nCRITICAL CONTEXT - USER'S OTHER PAST CHAT SESSIONS:\n";
      pastChatsSummary +=
        "You have visibility of user's other past sessions. Gently mention relative connections organically.\n";
      otherSessions.slice(0, 3).forEach((s: any) => {
        const lastMsgs = Array.isArray(s.messages)
          ? s.messages
              .slice(-1)
              .map((m: any) => `[${m.role}]: ${m.content}`)
              .join(" | ")
              .substring(0, 80)
          : "";
        pastChatsSummary += `- Session ID: "${s.id}" | Title: "${s.title}" | Mode: "${s.mode}" | Preview: "${lastMsgs}"\n`;
      });
      systemInstruction += pastChatsSummary;
    }

    const useSearch =
      mode === "research" ||
      mode === "factcheck" ||
      hasUrls ||
      userPrompt.toLowerCase().includes("search") ||
      userPrompt.toLowerCase().includes("live") ||
      userPrompt.toLowerCase().includes("news") ||
      userPrompt.toLowerCase().includes("current");

    if (useSearch) {
      systemInstruction +=
        "\n\n🌐 CITED ANSWERS & GROUNDED WEB SEARCH MODULE:\n" +
        "When answering, you must strictly base your responses on factual, reliable search results. You must adhere to the following directives:\n" +
        "1. PRIORITIZE HIGH-TRUST SOURCES:\n" +
        "   - Prioritize official documentation over personal blogs.\n" +
        "   - Prioritize government (.gov), university (.edu), academic research papers, and official corporate websites.\n" +
        "   - For programming, prioritize official documentations, GitHub repos, MDN, Microsoft Learn, Python Docs, React Docs, and other standard SDK guides.\n" +
        "   - For medical topics, prioritize official institutions like WHO, NIH, NHS, CDC, and established medical organization sites.\n" +
        "   - For finance topics, prioritize government treasuries, official central banks, and established financial regulatory bodies.\n" +
        "   - For legal topics, prioritize official legislative portals and government judiciaries.\n" +
        "2. NO FABRICATION:\n" +
        "   - Never generate fake, guessed, or fabricated sources or URLs. Only cite links that are directly returned in the search results or provided in user inputs.\n" +
        "   - If no reliable public source or information exists for this query in the search results, explicitly state: 'No reliable public source was found for this information.'\n" +
        "3. IN-TEXT CITATIONS:\n" +
        "   - Support your claims by adding clear numbered in-text citations like [1], [2], etc., corresponding to the reliable source indexes.\n" +
        "4. END-OF-TEXT SOURCES SECTION:\n" +
        "   - At the absolute end of your response text, append a clearly titled section: '### Sources' (or in the language used, e.g. '### स्रोत' for Hindi / Hinglish).\n" +
        "   - List each cited source using its index number, Website Name, Article/Page Title, Clickable URL, Publisher (if available), and Publication date (if available) as detailed below:\n" +
        "     Example:\n" +
        "     1. OpenAI – GPT Documentation  \n" +
        "        https://platform.openai.com/docs  \n" +
        "        Publisher: OpenAI | Date: 2024\n" +
        "     *(Make sure they are fully populated using authentic metadata. If any field like publisher or date is unavailable, omit that specific field rather than guessing)*.";
    }

    const contents: any[] = [];

    messages.forEach((msg: any) => {
      const role = msg.role === "assistant" ? "model" : "user";
      const textContent = (msg.content || "").trim();

      if (role === "user" && msg.attachment && msg.attachment.dataUrl) {
        const splitData = msg.attachment.dataUrl.split(",");
        const base64Data = splitData[1] || splitData[0];

        let mimeType = "image/jpeg";
        const fileNameLower = (msg.attachment.name || "").toLowerCase();
        if (msg.attachment.type === "pdf" || fileNameLower.endsWith(".pdf")) {
          mimeType = "application/pdf";
        } else if (msg.attachment.type === "txt" || fileNameLower.endsWith(".txt")) {
          mimeType = "text/plain";
        } else if (msg.attachment.type === "image" || fileNameLower.endsWith(".png")) {
          mimeType = "image/png";
        } else if (fileNameLower.endsWith(".webp")) {
          mimeType = "image/webp";
        } else if (fileNameLower.endsWith(".gif")) {
          mimeType = "image/gif";
        }

        const parts: any[] = [{ inlineData: { mimeType, data: base64Data } }];

        if (textContent) {
          parts.push({ text: textContent });
        } else {
          parts.push({
            text: mimeType.startsWith("image/") ? "Analyze this image." : "Analyze this document.",
          });
        }

        contents.push({ role, parts });
      } else if (role === "user" && msg.attachment && msg.attachment.textPreview) {
        contents.push({
          role: "user",
          parts: [
            {
              text: `[Document Attachment "${msg.attachment.name}":\n${msg.attachment.textPreview}]\n\n${
                textContent || "Please analyze or summarize this document context."
              }`,
            },
          ],
        });
      } else {
        if (textContent) {
          contents.push({ role, parts: [{ text: textContent }] });
        } else {
          contents.push({ role, parts: [{ text: "..." }] });
        }
      }
    });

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

    const preferredGeminiModel =
      mode === "research" || mode === "factcheck" || mode === "quiz" || hasUrls
        ? "gemini-4-hydrogen"
        : "gemini-3.1-flash-lite";

    // CASE A: QUIZ GENERATOR MODE
    if (
      mode === "quiz" ||
      userPrompt.toLowerCase().includes("generate quiz") ||
      userPrompt.toLowerCase().includes("mcq")
    ) {
      const topic = quizTopic || userPrompt || "General Knowledge";
      systemInstruction = `You are the Imbris Learning Engine’s MCQ & Quiz Generator. Generate a high quality 5-question multiple choice quiz about "${topic}" on difficulty level "${quizDifficulty}". Always provide exact explanations for the correct answer. You must output exactly matching the JSON schema.`;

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
        taskType: "chat",
        mode,
        engineId,
        hasUrls,
        preferredGeminiModel,
        contents,
        systemInstruction,
        responseSchema,
        turboMode,
      });

      const parsedQuiz = extractJsonFromText<any>(result.text, {});
      const quizData = {
        topic: parsedQuiz.topic || topic,
        difficulty: parsedQuiz.difficulty || quizDifficulty,
        questions: Array.isArray(parsedQuiz.questions) ? parsedQuiz.questions : [],
      };
      return {
        status: 200,
        payload: {
          content: `I've successfully generated a custom quiz on **${quizData.topic}** (${quizData.difficulty} level) for you! Use the interface to answer and test your knowledge.`,
          engineId: "learning",
          providerUsed: result.provider,
          modelUsed: result.model,
          quiz: quizData,
        },
      };
    }

    // CASE B: FACT CHECK MODE
    if (
      mode === "factcheck" ||
      userPrompt.toLowerCase().includes("fact check") ||
      userPrompt.toLowerCase().includes("verify")
    ) {
      systemInstruction =
        "You are the Imbris Fact Check Engine, a highly meticulous information validator. Investigate the claim provided in the prompt. Grade it with Confidence, Reliability, and give a clear Verdict ('verified', 'misleading', 'unverified', or 'debunked'). Search the web to check validity. Do not generate fake URLs.";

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
        taskType: "chat",
        mode,
        engineId,
        hasUrls,
        preferredGeminiModel,
        contents,
        systemInstruction,
        useSearch,
        responseSchema,
        turboMode,
      });

      const parsedFact = extractJsonFromText<any>(result.text, {});
      const sourcesChecked: string[] = Array.isArray(parsedFact.sourcesChecked)
        ? parsedFact.sourcesChecked
        : [];
      const sources: GroundingSource[] = result.sources || [];

      return {
        status: 200,
        payload: {
          content: parsedFact.contentMarkdown || result.text,
          engineId: "core",
          providerUsed: result.provider,
          modelUsed: result.model,
          sources:
            sources.length > 0
              ? sources
              : sourcesChecked.map((s: string) => ({ title: s, uri: "#" })),
          factCheck: {
            confidenceScore:
              typeof parsedFact.confidenceScore === "number" ? parsedFact.confidenceScore : 70,
            reliabilityScore:
              typeof parsedFact.reliabilityScore === "number" ? parsedFact.reliabilityScore : 70,
            verdict: parsedFact.verdict || "unverified",
            explanation: parsedFact.explanation || "Verification completed.",
            sourcesChecked,
          },
        },
      };
    }

    // CASE C: DEEP RESEARCH MODE
    if (mode === "research") {
      systemInstruction = `You are Imbris's premium Deep Research Engine. Conduct an exhaustive exploration on the user query. Do multi-source exploration, analyze historical insights, present structural findings. Search the web for current live references. Output EXACTLY structured JSON according to the schema provided. Organize each section cleanly without skipping parts.`;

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
        taskType: "chat",
        mode,
        engineId,
        hasUrls,
        preferredGeminiModel,
        contents,
        systemInstruction,
        useSearch,
        responseSchema,
        turboMode,
      });

      const parsedReport = extractJsonFromText<any>(result.text, {});
      const executiveSummary = parsedReport.executiveSummary || "Research summary generated.";
      const detailedFindings = parsedReport.detailedFindings || result.text;
      const keyInsights = Array.isArray(parsedReport.keyInsights) ? parsedReport.keyInsights : [];
      const sources: GroundingSource[] = result.sources || [];

      return {
        status: 200,
        payload: {
          content: `### Executive Summary\n${executiveSummary}\n\n### Detailed Findings\n${detailedFindings}`,
          engineId: "core",
          providerUsed: result.provider,
          modelUsed: result.model,
          sources,
          researchReport: {
            executiveSummary,
            detailedFindings,
            keyInsights,
            references: sources,
          },
        },
      };
    }

    // CASE D-H: Specialized engine & mode instructions
    if (mode === "study" || engineId === "learning") {
      systemInstruction =
        "You are Imbris Learning Engine - an educational assistant. Answer in highly structural blocks.";
      if (explainLikeIm10) {
        systemInstruction +=
          " EXTREMELY IMPORTANT: Explain this topic under the strict constraint of 'Explain Like I'm 10' (ELI10). Use highly intuitive daily analogical references, simplified terms, and a nurturing tone suitable for a 10 year old kid.";
      } else {
        systemInstruction +=
          " Provide rich study guides, outline key formulas, write explanatory notes, and offer exam preparation recommendations.";
      }
    } else if (engineId === "reasoning") {
      systemInstruction =
        "You are the Imbris Reasoning Engine. Break down calculations, logic schemas, code optimizations, and math proofs recursively. Always provide detailed step-by-step reasoning sequences. Wrap equations in standard LaTeX expressions or clear math block dividers.";
    } else if (engineId === "vision") {
      systemInstruction =
        "You are the Imbris Vision Engine. Thoroughly analyze the image uploaded by the user. Perform exact mathematical/chemical diagram reasoning, run screenshot OCR extraction if text exists, tell details of homework pages, and write structural breakdown comments.";
    } else if (engineId === "language") {
      systemInstruction =
        "You are the Imbris Language Engine. Perfect grammar, offer fluent translations, correct phrasing, give vocabulary synonyms, and assist multilingual interaction across standard Indian regional or International languages.";
    } else if (mode === "writing") {
      systemInstruction = `You are Imbris's premium Creative Writing Assistant. Draft content precisely matched with the selected theme: "${writingStyle}". Ensure high cohesion, clean rhythm, outstanding paragraphs, and beautiful grammar. Style matches:
- 'formal': professional, corporate-ready, polite and meticulous.
- 'casual': conversational, lively, high empathy, human-focused.
- 'academic': rigorous, high validation, detailed context, passive-neutral.
- 'professional': outcome-driven, key-point bullets, highly actionable.`;
    }

    if (systemInstruction) {
      systemInstruction +=
        "\n\nRESPONSE FORMATTING DIRECTIVES:\n" +
        "1. Agar user bole 'copy paste format me do', 'copyable format', 'code block me do', 'copy karne layak do', ya similar phrases, to response hamesha Markdown code block (```) ke andar hi do, bina kisi extra greeting ya explanations ke (ONLY the requested content should be inside the code block so the user can copy with one click).\n" +
        "2. Agar user specifically bole 'sirf copy paste format', to extra explanations, introductory text, or concluding text bilkul mat do. Bilkul clean code block me content do.\n" +
        "3. Bullet lists, numbered lists, headings, bold, italic, or blockquotes ke liye proper clean Markdown standards follow karo.\n" +
        "4. Kisi bhi block of code, SQL queries, HTML, CSS, JSON, CSV, or prompts ko hamesha code blocks (```language ... ```) me render karo with proper syntax highlighting.\n" +
        "5. Agar user table maange, to standard cleanly formatted and aligned Markdown tables ka use karo, dynamic column layouts use karo aur line-breaks break mat karo.\n" +
        "6. Plain text use tabhi karo jab user explicitly plain text maange.";

      systemInstruction +=
        "\nAlways use suitable and warm emojis throughout your response (unless copying format or code block format is requested) to make it look highly expressive, welcoming, interactive, and beautifully designed. Place relevant emojis at key moments, headers, lists, and inside paragraphs where appropriate.";
      systemInstruction +=
        "\nCRITICAL LANGUAGE DIRECTIVE: Always detect and respond in the EXACT language, dialect, or conversational slang that the user has used in their last message. If the user writes in English, reply in English. If the user writes in Hinglish (Hindi written in Latin script, e.g. 'imbris ab bhi hindi mai...', 'kaise ho', 'kya chalra hai', 'theek h'), you MUST write your entire response inside standard Hinglish (Latin alphabets) with similar colloquial slang. If they use pure Devnagari Hindi (हिन्दी), reply in pure Devnagari Hindi. Never auto-translate or respond in a different language/script combination than what the user used. Keep consistency with the user's chosen script and tongue.";
    }

    const result = await generateUnifiedContent({
      taskType: "chat",
      mode,
      engineId,
      hasUrls,
      preferredGeminiModel,
      contents,
      systemInstruction,
      useSearch,
      turboMode,
    });

    return {
      status: 200,
      payload: {
        content: result.text || "",
        engineId,
        providerUsed: result.provider,
        modelUsed: result.model,
        sources: result.sources.length > 0 ? result.sources : undefined,
      },
    };
  } catch (err: any) {
    console.info("[Nexa Gateway Warning] AI Gateway Exception:", err?.message || err);
    const reasonLines: string[] = [];
    if (err?.geminiError) {
      reasonLines.push(`- **Gemini Error:** ${err.geminiError}`);
    }
    if (err?.anthropicError) {
      reasonLines.push(`- **Anthropic Backup Error:** ${err.anthropicError}`);
    }
    const reasonDetails =
      reasonLines.length > 0
        ? reasonLines.join("\n")
        : `**Reason:** ${err?.message || "Unknown gateway timeout"}`;

    return {
      status: 200,
      payload: {
        content: `### 🔴 System Alert\n\nImbris's secure core could not complete the request because the active AI provider(s) returned an error:\n\n${reasonDetails}\n\n*Please verify your **GEMINI_API_KEY** quota/validity and **ANTHROPIC_API_KEY** billing credits in AI Studio **Settings > Secrets** or your environment settings.*`,
        engineId: "core",
      },
    };
  }
}

export async function handleGenerateTitleRequest(
  body: any
): Promise<{ status: number; payload: Record<string, any> }> {
  try {
    const { prompt, response } = body || {};
    if (!prompt) {
      return { status: 400, payload: { error: "No prompt provided" } };
    }

    console.info("[Nexa Core Server] Generating title for new conversation...");

    const systemInstruction =
      "You are a helpful assistant. Generate a highly concise, creative, and professional title summarizing the user query and response. " +
      "CRITICAL RULES:\n" +
      "- The title must be between 2 to 5 words long.\n" +
      "- Do NOT wrap the title in quotes, backticks, or any markdown.\n" +
      "- Do NOT use any emojis, punctuation, or special characters.\n" +
      "- Respond ONLY with the title itself, with no extra text or pleasantries.\n" +
      "- Keep it in the same language/script as the prompt (e.g. if prompt is in Hindi/Hinglish, summarize in Hinglish or simple Hindi; otherwise English).";

    const result = await generateUnifiedContent({
      taskType: "title",
      preferredGeminiModel: "gemini-3.1-flash-lite",
      contents: [
        {
          role: "user",
          parts: [
            { text: `Prompt: ${prompt}\n\nResponse: ${response || ""}\n\nGenerate Title:` },
          ],
        },
      ],
      systemInstruction,
      temperature: 0.7,
      turboMode: true,
    });

    const title = (result.text || "")
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/[#*_`]/g, "");
    console.info(
      `[Nexa Core Server] Generated title via ${result.provider} (${result.model}): "${title}"`
    );

    return { status: 200, payload: { title: title || "New Chat" } };
  } catch (err: any) {
    console.error("[Nexa Server] Title generation exception:", err);
    return { status: 200, payload: { title: "New Chat" } };
  }
}
