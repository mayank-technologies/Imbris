/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  detectImageMimeFromBytes,
  generateImbrisNeuralImage,
} from "./imbrisImageEngine.js";
import type { WebBuildArchetype } from "./webSkillsData.js";

const ASSETS_DIR = path.resolve(process.cwd(), ".imbris_scene_assets");
const MAX_STORED_ASSETS = 240;

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function ensureAssetsDir() {
  try {
    if (!fs.existsSync(ASSETS_DIR)) {
      fs.mkdirSync(ASSETS_DIR, { recursive: true });
    }
  } catch {
    // ignore read-only fs errors; memory cache still serves
  }
}

const memoryAssetCache = new Map<string, { buf: Buffer; mime: string }>();

function pruneOldAssetsIfNeeded() {
  try {
    if (memoryAssetCache.size > MAX_STORED_ASSETS) {
      const firstKey = memoryAssetCache.keys().next().value;
      if (firstKey) memoryAssetCache.delete(firstKey);
    }
    ensureAssetsDir();
    const protectedNames = new Set<string>();
    try {
      const cacheRaw = readCategoryCache();
      for (const arr of Object.values(cacheRaw)) {
        if (!Array.isArray(arr)) continue;
        for (const u of arr) {
          const base = String(u || "").replace(/^\/api\/preview-assets\//, "");
          if (base) protectedNames.add(base);
        }
      }
    } catch {
      // ignore
    }
    const files = fs
      .readdirSync(ASSETS_DIR)
      .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f) && !protectedNames.has(f));
    if (files.length <= MAX_STORED_ASSETS) return;
    const stats = files
      .map((name) => {
        const full = path.join(ASSETS_DIR, name);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => a.mtime - b.mtime);
    for (let i = 0; i < stats.length - MAX_STORED_ASSETS; i++) {
      try {
        fs.unlinkSync(stats[i].full);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

export function savePreviewAssetFromDataUrl(dataUrl: string): string | null {
  const match = (dataUrl || "").match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const rawBuf = Buffer.from(match[2], "base64");
  const verifiedMime = detectImageMimeFromBytes(rawBuf);
  if (!verifiedMime) return null;
  const ext = EXT_BY_MIME[verifiedMime] || "jpg";
  const hash = crypto.createHash("sha1").update(rawBuf).digest("hex").slice(0, 16);
  const id = `scn_${hash}.${ext}`;

  memoryAssetCache.set(id, { buf: rawBuf, mime: verifiedMime });
  try {
    ensureAssetsDir();
    const filePath = path.join(ASSETS_DIR, id);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, rawBuf);
    }
    pruneOldAssetsIfNeeded();
  } catch {
    // memory cache still works
  }

  return `/api/preview-assets/${id}`;
}

export function getPreviewAssetById(
  rawId: string
): { buf: Buffer; mime: string } | null {
  const safeId = (rawId || "").trim();
  if (!/^scn_[a-f0-9]{16}\.(png|jpg|webp)$/i.test(safeId)) {
    return null;
  }
  const mem = memoryAssetCache.get(safeId);
  if (mem) return mem;

  try {
    const filePath = path.join(ASSETS_DIR, safeId);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    const ext = safeId.split(".").pop()?.toLowerCase() || "jpg";
    const mime = detectImageMimeFromBytes(buf) || MIME_BY_EXT[ext] || "image/jpeg";
    memoryAssetCache.set(safeId, { buf, mime });
    return { buf, mime };
  } catch {
    return null;
  }
}

const CATEGORY_CACHE_PATH = path.join(ASSETS_DIR, "category_cache.json");

export type SceneCategory =
  | "resort"
  | "cafe"
  | "restaurant"
  | "wellness"
  | "portfolio"
  | "generic";

function readCategoryCache(): Partial<Record<SceneCategory, string[]>> {
  try {
    if (!fs.existsSync(CATEGORY_CACHE_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(CATEGORY_CACHE_PATH, "utf-8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveCategoryCacheUrls(category: SceneCategory, urls: string[]) {
  const valid = Array.from(
    new Set(
      urls.filter((u) => /^\/api\/preview-assets\/scn_[a-f0-9]{16}\.(?:png|jpg|webp)$/i.test(u))
    )
  ).slice(0, 8);
  if (valid.length === 0) return;
  try {
    ensureAssetsDir();
    const cache = readCategoryCache();
    const existing = Array.isArray(cache[category]) ? cache[category]! : [];
    cache[category] = Array.from(new Set([...valid, ...existing])).slice(0, 8);
    fs.writeFileSync(CATEGORY_CACHE_PATH, JSON.stringify(cache), "utf-8");
  } catch {
    // ignore read-only fs errors
  }
}

function getCachedCategoryUrls(category: SceneCategory): string[] {
  const cache = readCategoryCache();
  const list = Array.isArray(cache[category]) ? cache[category]! : [];
  return list.filter((url) => {
    const id = url.replace(/^\/api\/preview-assets\//, "");
    return Boolean(getPreviewAssetById(id));
  });
}

function inferSceneCategory(archetype: WebBuildArchetype | null, rawPrompt: string): SceneCategory {
  const briefReqMatch = (rawPrompt || "").match(/\[BUILD BRIEF CONFIRMED\][\s\S]*?Request:\s*([^\r\n]+)/i);
  const p = (briefReqMatch ? briefReqMatch[1] : rawPrompt || "").toLowerCase();
  if (/\b(resort|villa|hotel|stay|lodge|retreat|cabin|beach|island|cliff|होटल|रिसॉर्ट)\b/i.test(p)) return "resort";
  if (/\b(cafe|café|coffee|espresso|roastery|tea|chai|bakery|patisserie|matcha|कैफे|कॉफी|चाय|बेकरी)\b/i.test(p)) return "cafe";
  if (/\b(restaurant|bistro|diner|kitchen|dining|food|pizza|burger|bar|lounge|brewery|रेस्टोरेंट|रेस्तरां)\b/i.test(p)) return "restaurant";
  if (/\b(gym|fitness|climbing|yoga|pilates|wellness|spa|salon|barbershop|जिम|सैलून|स्पा)\b/i.test(p)) return "wellness";
  if (archetype === "portfolio") return "portfolio";
  return "generic";
}

export interface PlannedScenePhoto {
  token: string;
  label: string;
  prompt: string;
  category?: SceneCategory;
}

export function shouldGenerateScenePhotos(
  archetype: WebBuildArchetype | null,
  rawPrompt: string
): boolean {
  if (!archetype) return false;
  if (archetype === "app-dashboard" || archetype === "brand-deck") {
    return false;
  }
  // Respect explicit plain/text-only requests
  if (/\b(no\s*images?|no\s*photos?|text[- ]?only|minimal\s*wireframe)\b/i.test(rawPrompt)) {
    return false;
  }
  return true;
}

export function buildScenePhotoPlan(
  archetype: WebBuildArchetype,
  rawPrompt: string
): PlannedScenePhoto[] {
  const briefReqMatch = (rawPrompt || "").match(/\[BUILD BRIEF CONFIRMED\][\s\S]*?Request:\s*([^\r\n]+)/i);
  const briefBrandMatch = (rawPrompt || "").match(/Brand\s*\/\s*Notes:\s*([^\r\n]+)/i);
  const cleanSubject = briefReqMatch ? briefReqMatch[1].trim() : (rawPrompt || "");
  const p = `${cleanSubject} ${briefBrandMatch ? briefBrandMatch[1] : ""}`.toLowerCase();

  // Extract a clean subject phrase (fallback safe)
  const cleanMood = /\b(dark|moody|luxury|night|lounge|midnight|evening)\b/i.test(p)
    ? "warm moody twilight lighting, rich natural shadows, cinematic editorial photography"
    : /\b(morning|cream|minimal|light|coastal|white|zen)\b/i.test(p)
      ? "soft natural morning sunlight, airy organic textures, serene editorial photography"
      : "golden hour natural light, warm architectural shadows, magazine-grade editorial photography";

  const noText = "no text, no watermark, no logos, no letters, ultra sharp, 35mm lens, shallow depth of field";

  const resolvedCategory = inferSceneCategory(archetype, rawPrompt);
  const tag = (items: PlannedScenePhoto[]): PlannedScenePhoto[] =>
    items.map((item) => ({ ...item, category: resolvedCategory }));

  const walkAxis = "centered one-point architectural perspective leading the eye straight forward into depth";

  if (/\b(resort|villa|hotel|stay|lodge|retreat|cabin|beach|island|cliff|होटल|रिसॉर्ट)\b/i.test(p)) {
    return tag([
      {
        token: "__IMBRIS_SCENE_1__",
        label: "Arrival & Threshold",
        prompt: `Wide exterior threshold photograph walking toward an open arched limestone entrance of a serene luxury boutique resort framing an infinity pool and misty hills beyond, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_2__",
        label: "Main Courtyard & Pool",
        prompt: `Inside-the-arches photograph looking straight across a tranquil luxury resort infinity pool deck framed by warm plaster columns and sunlit linen loungers opening toward a timber pavilion doorway, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_3__",
        label: "Private Villa Suite",
        prompt: `Interior photograph stepping straight inside a serene luxury villa suite bedroom with ivory canopy bed, handcrafted teak wood, floor-to-ceiling sliding glass opening directly onto a lush garden spa terrace, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_4__",
        label: "Cliffside Terrace",
        prompt: `Intimate open-air cliffside resort dining terrace looking out over sweeping valley horizon, handmade stoneware ceramics and glowing brass lanterns flanking the center aisle, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
    ]);
  }

  if (/\b(cafe|café|coffee|espresso|roastery|tea|chai|bakery|patisserie|matcha|कैफे|कॉफी|चाय|बेकरी)\b/i.test(p)) {
    return tag([
      {
        token: "__IMBRIS_SCENE_1__",
        label: "Storefront Arrival",
        prompt: `Wide exterior doorway photograph looking straight through the open arched timber entrance into a warm sunlit artisanal specialty coffee cafe interior, brass glow visible inside, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_2__",
        label: "Espresso Counter",
        prompt: `Inside the cafe stepping toward a handcrafted walnut espresso bar and gleaming brass coffee machine flanked by warm limewash plaster walls, cozy inner lounge archway beyond, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_3__",
        label: "Roastery & Craft",
        prompt: `Intimate centered composition across a timber tasting table holding handmade ceramic pour-over cup with velvety latte art, glass carafe, and delicate rising steam, sunlit plaster arch behind, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_4__",
        label: "Window Sanctuary",
        prompt: `Calm sunlit cafe reading nook opening to a leafy courtyard window, natural oak table with flaky croissant on stoneware plate and open hardcover book, warm serene depth, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
    ]);
  }

  if (/\b(restaurant|bistro|diner|kitchen|dining|food|pizza|burger|bar|lounge|brewery|रेस्टोरेंट|रेस्तरां)\b/i.test(p)) {
    return tag([
      {
        token: "__IMBRIS_SCENE_1__",
        label: "Entrance & Threshold",
        prompt: `Wide architectural entrance photograph looking straight through a glowing arched doorway into an intimate contemporary fine dining restaurant, warm pendant lanterns guiding the eye inward, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_2__",
        label: "Main Dining Hall",
        prompt: `Centered aisle view inside a refined restaurant dining room with textured plaster walls, dark oak tables set with stoneware, glowing open kitchen visible straight ahead, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_3__",
        label: "Open Hearth Kitchen",
        prompt: `Atmospheric chef pass photograph looking straight toward gentle wood-fire hearth flames, copper cookware, and artisanal plated dish on dark stone counter, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_4__",
        label: "Candlelit Lounge Bar",
        prompt: `Intimate marble bar counter leading toward softly backlit amber bottles and crystal cocktail glass with clear ice, warm evening sanctuary depth, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
    ]);
  }

  if (/\b(gym|fitness|climbing|yoga|pilates|wellness|spa|salon|barbershop|जिम|सैलून|स्पा)\b/i.test(p)) {
    return tag([
      {
        token: "__IMBRIS_SCENE_1__",
        label: "Studio Entrance",
        prompt: `Wide architectural entrance photograph looking straight through a calm stone and oak reception corridor into a modern boutique wellness and fitness studio flooded with sunlit depth, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_2__",
        label: "Main Sanctuary Hall",
        prompt: `Centered perspective inside a minimalist architectural training or spa studio, concrete and warm oak finishes, tall sunlit windows framing the doorway to the next quiet room, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_3__",
        label: "Ritual & Details",
        prompt: `Quiet stone treatment corridor framing a travertine soaking basin, neatly rolled natural linen towels, ceramic diffuser, and soft directional daylight, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_4__",
        label: "Recovery Lounge",
        prompt: `Serene architectural recovery lounge looking straight toward curved bouclé seating, travertine coffee table, indoor olive tree, and calm sunlit garden window, ${walkAxis}, ${cleanMood}, ${noText}`,
      },
    ]);
  }

  if (archetype === "portfolio") {
    return tag([
      {
        token: "__IMBRIS_SCENE_1__",
        label: "Studio Hero",
        prompt: `Minimalist creative design studio workspace flooded with natural angled window light, raw timber desk, framed architectural sketches, calm editorial composition, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_2__",
        label: "Featured Project",
        prompt: `Architectural photography of sculptural concrete and warm cedar modern pavilion against clear dusk sky, dramatic minimal composition, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_3__",
        label: "Material Craft",
        prompt: `Overhead editorial still life of tactile material samples including limestone, brushed brass, raw linen, and handmade paper swatches, ${cleanMood}, ${noText}`,
      },
      {
        token: "__IMBRIS_SCENE_4__",
        label: "Gallery View",
        prompt: `Calm contemporary gallery corridor with warm plaster arches and soft skylight illuminating minimalist sculpture pedestal, ${cleanMood}, ${noText}`,
      },
    ]);
  }

  // Extract subject context for product/brand/marketing sites
  const topicSnippet = rawPrompt
    .replace(/\[BUILD BRIEF CONFIRMED\][\s\S]*?Request:\s*/i, "")
    .split(/\r?\n/)[0]
    .replace(/\b(ki|ka|ke|website|web\s*site|landing\s*page|site|banado|banao|build|create|make|design)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 70) || "modern luxury brand";

  return tag([
    {
      token: "__IMBRIS_SCENE_1__",
      label: "Hero Atmosphere",
      prompt: `Wide cinematic editorial photograph showcasing ${topicSnippet}, refined architectural environment, tactile natural materials, balanced negative space for typography, ${cleanMood}, ${noText}`,
    },
    {
      token: "__IMBRIS_SCENE_2__",
      label: "Signature Detail",
      prompt: `Crisp close-up editorial product and craft photograph highlighting ${topicSnippet}, tactile surface texture, dramatic soft side light, ${cleanMood}, ${noText}`,
    },
    {
      token: "__IMBRIS_SCENE_3__",
      label: "In Context",
      prompt: `Lifestyle editorial photograph of ${topicSnippet} inside a sunlit minimalist interior, authentic human scale and natural atmosphere, ${cleanMood}, ${noText}`,
    },
    {
      token: "__IMBRIS_SCENE_4__",
      label: "Closing Horizon",
      prompt: `Serene wide closing editorial photograph evoking the calm atmosphere of ${topicSnippet}, soft golden depth, refined architectural framing, ${cleanMood}, ${noText}`,
    },
  ]);
}

export interface GeneratedSceneAssets {
  scenes: Array<{
    token: string;
    label: string;
    url: string | null;
  }>;
  succeededCount: number;
}

/**
 * Generates cohesive, watermark-free real editorial scene photos in parallel using
 * Imbris's existing free Flux neural engine and stores them under `/api/preview-assets/:id`.
 */
export async function generateScenePhotoSet(
  plan: PlannedScenePhoto[],
  signal?: AbortSignal
): Promise<GeneratedSceneAssets> {
  const runOne = async (item: PlannedScenePhoto, staggerMs = 0): Promise<string | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 24000);
    const onParentAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        return null;
      }
      signal.addEventListener("abort", onParentAbort, { once: true });
    }
    try {
      if (staggerMs > 0) {
        await new Promise((r) => setTimeout(r, staggerMs));
      }
      if (controller.signal.aborted) return null;
      const res = await generateImbrisNeuralImage({
        prompt: item.prompt,
        options: {
          aspectRatio: "16:9",
          quality: "standard",
          overridePrompt: item.prompt,
        },
        signal: controller.signal,
      });
      const dataUrl =
        res?.imageGeneration?.renderedDataUrl ||
        res?.imageGeneration?.originalDataUrl ||
        "";
      return savePreviewAssetFromDataUrl(dataUrl);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener("abort", onParentAbort);
      }
    }
  };

  const detectedCategory: SceneCategory =
    plan[0]?.category || inferSceneCategory(null, plan.map((p) => p.prompt).join(" "));

  const rawUrls: Array<string | null> = new Array(plan.length).fill(null);
  const batchSize = 2;
  for (let i = 0; i < plan.length; i += batchSize) {
    if (signal?.aborted) break;
    const slice = plan.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      slice.map((item, idx) => runOne(item, idx * 250))
    );
    let batchSucceeded = 0;
    for (let j = 0; j < batchResults.length; j++) {
      rawUrls[i + j] = batchResults[j];
      if (batchResults[j]) batchSucceeded++;
    }
    // If Wave 1 hits a full temporary IP cooldown (0/2), avoid blocking extra 24s on Wave 2
    if (i === 0 && batchSucceeded === 0) {
      break;
    }
  }

  const freshUrls = rawUrls.filter((u): u is string => Boolean(u));
  if (freshUrls.length > 0) {
    saveCategoryCacheUrls(detectedCategory, freshUrls);
  }
  const cachedUrls = getCachedCategoryUrls(detectedCategory);
  const validFallbackUrl = freshUrls[0] || cachedUrls[0] || null;

  return {
    scenes: plan.map((item, idx) => ({
      token: item.token,
      label: item.label,
      url: rawUrls[idx] || cachedUrls[idx] || validFallbackUrl,
    })),
    succeededCount: freshUrls.length,
  };
}

const TRANSPARENT_PIXEL_FALLBACK =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/**
 * Prevents generated CSS from putting `filter:` on `html`/`body` (which breaks
 * `position: fixed` headers, rails, and modals) or `overflow: hidden` on `html`/`body`
 * (which breaks `position: sticky` walk-in stages).
 */
function sanitizeScrollAndFilterCss(html: string): string {
  return html.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_full, attrs, css) => {
    let fixed = String(css || "");

    // Redirect lighting/mood filter declarations from body/html onto photo layers only
    fixed = fixed.replace(
      /((?:html|body)(?:\.[a-zA-Z0-9_-]+|\[[^\]]+\])+)\s*\{([^}]*\bfilter\s*:[^}]*)\}/gi,
      (_m, selector, bodyText) => {
        const filterMatch = bodyText.match(/filter\s*:\s*([^;!}]+)/i);
        const remaining = bodyText.replace(/filter\s*:\s*[^;}]+;?/gi, "").trim();
        const scopedSel = `${selector} .walkin-room img, ${selector} .walkin-stage img, ${selector} .photo-grade-target`;
        const parts: string[] = [];
        if (remaining) parts.push(`${selector} { ${remaining} }`);
        if (filterMatch) parts.push(`${scopedSel} { filter: ${filterMatch[1].trim()}; }`);
        return parts.join("\n");
      }
    );

    // Replace `overflow: hidden` or `overflow-x: hidden` on pure html/body rules with `overflow-x: clip`
    fixed = fixed.replace(
      /((?:^|[}\s,])(?:html|body)(?:\s*,\s*(?:html|body))*)\s*\{([^}]*)\}/gim,
      (_m, selector, bodyText) => {
        const updatedBody = bodyText
          .replace(/\boverflow\s*:\s*hidden\b/gi, "overflow-x: clip")
          .replace(/\boverflow-x\s*:\s*hidden\b/gi, "overflow-x: clip");
        return `${selector} {${updatedBody}}`;
      }
    );

    return `<style${attrs}>${fixed}</style>`;
  });
}

/**
 * Ensures any complete `<!doctype html>...</html>` (or `<html...>...</html>`) document
 * emitted without an opening ```` ```html ```` fence is cleanly wrapped so Canvas
 * always opens the live HTML website preview instead of plain text or a JS snippet.
 */
export function ensureFencedHtmlDocument(content: string): string {
  const raw = content || "";
  if (!raw || /```(?:html|htm)\b/i.test(raw)) return raw;

  const docMatch = raw.match(
    /(<!doctype\s+html[\s\S]*?<\/html>|<html\b[^>]*>[\s\S]*?<\/html>)/i
  );
  if (!docMatch || docMatch.index === undefined) return raw;

  const start = docMatch.index;
  const htmlDoc = docMatch[0].trim();
  const before = raw.slice(0, start).replace(/(?:```[a-z]*\s*)$/i, "").trimEnd();
  const after = raw
    .slice(start + docMatch[0].length)
    .replace(/^\s*`{3,}\s*/, "\n\n")
    .trimStart();

  const parts: string[] = [];
  if (before) parts.push(before);
  parts.push(`\`\`\`html\n${htmlDoc}\n\`\`\``);
  if (after) parts.push(after);
  return parts.join("\n\n");
}

/**
 * Replaces `__IMBRIS_SCENE_N__` placeholders inside the generated HTML with verified
 * real photo URLs served by `/api/preview-assets/:id`. Never leaves broken raw tokens,
 * fixes body/html filter & sticky overflow traps, strips accidental Three.js tags, and
 * ensures complete HTML documents are fenced for live Canvas preview.
 */
export function injectScenePhotosIntoContent(
  content: string,
  assets: GeneratedSceneAssets
): string {
  let out = content || "";
  for (const scene of assets.scenes) {
    if (!scene.url) continue;
    const re = new RegExp(scene.token, "g");
    out = out.replace(re, scene.url);
  }
  // Guarantee zero raw unreplaced scene tokens ever reach the live preview
  out = out.replace(/__IMBRIS_SCENE_\d+__/g, TRANSPARENT_PIXEL_FALLBACK);
  // Remove any accidental Three.js CDN script tag or importmap referencing three
  out = out.replace(
    /<script[^>]*src=["'][^"']*(?:\/three(?:[@./_-][^"']*)?|three(?:\.min|\.module)?\.js)[^"']*["'][^>]*>\s*<\/script>/gi,
    ""
  );
  out = out.replace(
    /<script[^>]*type=["']importmap["'][^>]*>[\s\S]*?["']three["'][\s\S]*?<\/script>/gi,
    ""
  );
  // Sanitize CSS filter/overflow rules that would break sticky walk-in scrolling or fixed UI
  out = sanitizeScrollAndFilterCss(out);
  // Always ensure complete HTML documents have proper ```html fences for Canvas auto-preview
  out = ensureFencedHtmlDocument(out);
  return out;
}

export function formatSceneTokenPromptBlock(plan: PlannedScenePhoto[]): string {
  const lines = plan.map(
    (s, i) => `- Stop ${i + 1} (${s.label}): src="${s.token}"`
  );
  return [
    "REAL GENERATED SCENE PHOTOGRAPHS (USE THESE EXACT `src` TOKENS — THE SERVER REPLACES THEM WITH REAL HIGH-RESOLUTION PHOTOS):",
    ...lines,
    "- Use ALL 4 scene tokens inside the pinned walk-in scroll stage as full-bleed `<img>` elements (`object-fit: cover; width: 100%; height: 100%;`), AND reuse them gracefully inside rooms/menu/gallery/editorial sections below with subtle framing crops (`object-position`, `aspect-ratio`).",
    "- CRITICAL CSS SAFETY: NEVER apply `filter:` or `overflow: hidden` directly to `html` or `body`! Apply lighting-grade `filter:` ONLY to `.walkin-room img` (or a dedicated photo wrapper) so fixed navigation, HUD, and the Route Rail stay razor-sharp and `position: sticky` never breaks.",
    "- NEVER invent Unsplash/Pexels/external URLs, NEVER draw SVG shapes/illustrations as substitute photos, and NEVER import Three.js.",
  ].join("\n");
}
