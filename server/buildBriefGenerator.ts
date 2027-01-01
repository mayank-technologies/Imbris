/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WebBuildArchetype } from "./webSkillsData.js";
import { selectWebDesignSkills } from "./webSkillsRouter.js";

export type BriefLanguage = "en" | "hi" | "hinglish";

export interface BuildBriefOption {
  id: string;
  label: string;
}

export interface BuildBriefQuestion {
  id: "vibe" | "scroll" | "motion" | "features";
  label: string;
  multi?: boolean;
  options: BuildBriefOption[];
  defaultIds: string[];
}

export interface BuildBriefPayload {
  version: 1;
  id: string;
  archetype: WebBuildArchetype;
  language: BriefLanguage;
  originalPrompt: string;
  title: string;
  subtitle: string;
  introLine: string;
  brandPlaceholder: string;
  buildButtonLabel: string;
  skipButtonLabel: string;
  notesLabel: string;
  questions: BuildBriefQuestion[];
}

export interface ConfirmedBriefDirectives {
  originalRequest: string;
  scrollMode: "pinned" | "reveals" | "classic";
  motionMode: "3d-flythrough" | "parallax" | "minimal";
  vibeLabel: string;
  features: string[];
  brandNotes: string;
  directiveBlock: string;
}

const SKIP_BRIEF_REGEX =
  /\b(seedha\s*banao|seedha\s*banado|direct\s*banao|direct\s*banado|skip\s*(questions?|brief)?|no\s*questions?|without\s*(asking|questions?)|just\s*build|build\s*(it\s*)?(now|directly)|bina\s*puche|bina\s*sawalon?\s*ke)\b/i;

const CONFIRMED_BRIEF_MARKER = "[BUILD BRIEF CONFIRMED]";

function detectBriefLanguage(text: string): BriefLanguage {
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  if (
    /\b(banado|banao|bana\s*do|banana|banani|chahiye|mera|meri|mere|karo|kardo|kya|kaise|aur|mein|hai|hain|wala|wali|wale|ki|ka|ke|ek|apna|apni|acchi|accha|badiya|badhiya|sunder)\b/i.test(
      text
    )
  ) {
    return "hinglish";
  }
  return "en";
}

function hasRichSpecification(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length >= 165) return true;
  let signals = 0;
  if (/\b(color|colour|palette|dark\s*mode|light\s*mode|warm|minimal|editorial|luxury|brutalist|pastel|vintage|retro|theme)\b/i.test(trimmed)) {
    signals++;
  }
  if (/\b(scroll|pinned|sticky|parallax|static|single[- ]?page|multi[- ]?section|walk[- ]?in|scrollytelling)\b/i.test(trimmed)) {
    signals++;
  }
  if (/\b(3d|three\.?js|webgl|animation|motion|no\s*animation|subtle|interactive)\b/i.test(trimmed)) {
    signals++;
  }
  if (/\b(menu|booking|reservation|cart|checkout|pricing|faq|contact|testimonials|charts?|filters?|search|export|auth|login|gallery)\b/i.test(trimmed)) {
    signals++;
  }
  return signals >= 3;
}

function conversationAlreadyBuiltArtifact(history: any[]): boolean {
  if (!Array.isArray(history)) return false;
  return history.slice(-6).some((m) => {
    const role = String(m?.role || "").toLowerCase();
    const text = String(m?.content || "");
    return (
      (role === "assistant" || role === "model") &&
      /```html[\s\S]*?<\/html>/i.test(text)
    );
  });
}

function isConfirmedBriefMessage(rawPrompt: string): boolean {
  return (rawPrompt || "").includes(CONFIRMED_BRIEF_MARKER);
}

/**
 * Pre-build Build Brief questioning is disabled so Imbris builds websites and apps
 * immediately on the first prompt without pausing to ask clarifying questions.
 */
export function shouldAskBuildBrief(
  _rawPrompt: string,
  _mode: string,
  _history: any[] = []
): boolean {
  return false;
}

/**
 * Parses a confirmed brief message submitted from BuildBriefCard into structured
 * skill directives (scroll depth, motion engine, style vibe, features, brand notes).
 */
export function parseConfirmedBuildBrief(rawPrompt: string): ConfirmedBriefDirectives | null {
  if (!isConfirmedBriefMessage(rawPrompt)) return null;

  const lines = rawPrompt
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const pick = (prefix: string) => {
    const line = lines.find((l) => l.toLowerCase().startsWith(prefix.toLowerCase()));
    return line ? line.slice(prefix.length).trim() : "";
  };

  const originalRequest = pick("Request:") || rawPrompt;
  const vibeLabel = pick("Style:") || "Tailored Editorial Craft";
  const scrollRaw = pick("Scroll:").toLowerCase();
  const motionRaw = (pick("Motion:") || pick("3D & Motion:")).toLowerCase();
  const featuresRaw = pick("Features:");
  const brandNotes = pick("Brand / Notes:");

  const scrollMode: "pinned" | "reveals" | "classic" =
    /classic|static|instant|normal|simple/i.test(scrollRaw)
      ? "classic"
      : /reveal|section|moderate/i.test(scrollRaw)
        ? "reveals"
        : "pinned";

  const motionMode: "3d-flythrough" | "parallax" | "minimal" =
    /minimal|clean|none|no\s*3d|calm/i.test(motionRaw)
      ? "minimal"
      : /parallax|subtle|2d/i.test(motionRaw)
        ? "parallax"
        : "3d-flythrough";

  const features = featuresRaw
    ? featuresRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const scrollInstruction =
    scrollMode === "pinned"
      ? "MULTI-SCENE PINNED PHOTO WALK-IN STAGE (MANDATORY): Build a real 480vh–520vh pinned scroll track (`position: relative`) containing a sticky full-viewport stage (`position: sticky; top: 0; height: 100dvh; overflow: hidden`) driven by ONE rAF-lerped normalized progress value `p` (0 → 1). Stack all 4 real generated scene `<img>` photos (`__IMBRIS_SCENE_1__`..`__IMBRIS_SCENE_4__`) full-bleed inside the stage and smoothly crossfade opacity with gentle Ken Burns scale/drift, shift atmospheric lighting color-grades, hold 4–5 readable narrative chapter cards on plateaus, update a clickable right-edge Chapter Route Rail, and hand off seamlessly into editorial real-photo sections below. ZERO Three.js/WebGL."
      : scrollMode === "reveals"
        ? "SMOOTH SECTION REVEALS: Build a clean flowing real-photo editorial page with viewport-triggered IntersectionObserver staggered reveals, gentle image parallax, and a slim top scroll progress indicator. Keep navigation crisp and sections breathing. ZERO Three.js/WebGL."
        : "CLASSIC INSTANT LAYOUT: Skip heavy pinned scroll tracks and deliver an immediately scannable, fast, crisp responsive real-photo layout with zero scroll hijacking. ZERO Three.js/WebGL.";

  const motionInstruction =
    motionMode === "3d-flythrough"
      ? "CINEMATIC PHOTO ZOOM, CROSSFADE & MOOD GRADING (MANDATORY — ZERO THREE.JS): Never load Three.js, WebGL, or draw fake geometric shapes. Use real generated scene photographs (`__IMBRIS_SCENE_1__`..`__IMBRIS_SCENE_4__`) with smooth GPU-composited opacity crossfades, continuous Ken Burns scale (`1.02 → 1.15`) + gentle drift, subtle pointer parallax, delicate atmospheric scrim/grain overlays, and a working Time-of-Day/Mood CSS color-grade filter switcher."
      : motionMode === "parallax"
        ? "LAYERED PHOTO PARALLAX & MICRO-MOTION: Use real generated photographs with subtle scroll/pointer parallax, hover zoom, and GPU-composited `transform`/`opacity` choreography—ZERO Three.js or WebGL."
        : "CLEAN MINIMAL MOTION: Keep motion calm, restrained, and strictly functional (gentle hover/focus transitions, crisp photo framing, smooth tab switches, ZERO Three.js or heavy parallax).";

  const directiveBlock = [
    `USER-CONFIRMED BUILD BRIEF (STRICTLY HONOR EVERY CHOICE — DO NOT RE-ASK):`,
    `- Core Request: ${originalRequest}`,
    `- Visual Vibe & Palette: ${vibeLabel}`,
    `- ${scrollInstruction}`,
    `- ${motionInstruction}`,
    features.length > 0 ? `- Must-Have Interactive Features: ${features.join(", ")}` : "",
    brandNotes ? `- Brand Name / Custom Notes: ${brandNotes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    originalRequest,
    scrollMode,
    motionMode,
    vibeLabel,
    features,
    brandNotes,
    directiveBlock,
  };
}

function getDomainCopy(archetype: WebBuildArchetype, lang: BriefLanguage) {
  const isHi = lang === "hi";
  const isHinglish = lang === "hinglish";

  const vibeByArchetype: Record<WebBuildArchetype, BuildBriefOption[]> = {
    "spatial-walk-in": [
      { id: "warm-artisanal", label: isHi ? "वार्म आर्टिसनल क्राफ्ट" : isHinglish ? "Warm Artisanal Roast" : "Warm Artisanal Craft" },
      { id: "dark-luxury", label: isHi ? "डार्क सिनेमैटिक लाउंज" : isHinglish ? "Dark Cinematic Lounge" : "Dark Cinematic Lounge" },
      { id: "minimal-cream", label: isHi ? "मिनिमल एडिटरियल क्रीम" : isHinglish ? "Minimal Editorial Cream" : "Minimal Editorial Cream" },
      { id: "bold-modern", label: isHi ? "बोल्ड मॉडर्न अर्बन" : isHinglish ? "Bold Modern Urban" : "Bold Modern Urban" },
    ],
    "3d-product": [
      { id: "studio-dark", label: isHi ? "डार्क स्टूडियो शोकेस" : "Dark Studio Showcase" },
      { id: "warm-editorial", label: isHi ? "वार्म एडिटोरियल" : "Warm Editorial" },
      { id: "crisp-white", label: isHi ? "क्लीन स्विस व्हाइट" : "Clean Swiss White" },
      { id: "vivid-color", label: isHi ? "कलरफुल पॉप" : "Vivid Color Pop" },
    ],
    "cinematic-scroll": [
      { id: "film-dark", label: "Moody Film Dark" },
      { id: "warm-story", label: "Warm Story Parchment" },
      { id: "architectural", label: "Clean Architectural" },
      { id: "bold-poster", label: "Bold Editorial Poster" },
    ],
    portfolio: [
      { id: "monochrome-ed", label: "Minimal Monochrome" },
      { id: "warm-gallery", label: "Warm Gallery Cream" },
      { id: "dark-cinema", label: "Dark Cinema Studio" },
      { id: "brutalist-bold", label: "Bold Typography" },
    ],
    "app-dashboard": [
      { id: "clean-light", label: "Clean Light SaaS" },
      { id: "graphite-dark", label: "Graphite Dark Mode" },
      { id: "warm-paper", label: "Warm Editorial Workspace" },
      { id: "high-contrast", label: "High-Contrast Utility" },
    ],
    "brand-deck": [
      { id: "executive-clean", label: "Executive Minimal" },
      { id: "warm-founder", label: "Warm Founder Editorial" },
      { id: "dark-keynote", label: "Dark Keynote Stage" },
      { id: "vibrant-modern", label: "Modern Vibrant" },
    ],
    "marketing-site": [
      { id: "warm-editorial", label: "Warm Editorial" },
      { id: "dark-premium", label: "Dark Premium" },
      { id: "swiss-clean", label: "Minimal Swiss Clean" },
      { id: "bold-expressive", label: "Bold & Expressive" },
    ],
  };

  const featuresByArchetype: Record<WebBuildArchetype, BuildBriefOption[]> = {
    "spatial-walk-in": [
      { id: "menu", label: isHi ? "इंटरएक्टिव मेनू" : "Interactive Menu" },
      { id: "booking", label: isHi ? "टेबल / स्लॉट बुकिंग" : "Booking Drawer" },
      { id: "mood", label: isHi ? "लाइटिंग / मूड स्विच" : "Live Mood Switch" },
      { id: "location", label: isHi ? "लोकेशन और टाइमिंग" : "Hours & Location" },
    ],
    "3d-product": [
      { id: "variants", label: "Color / Flavor Variants" },
      { id: "specs", label: "Spec Comparison" },
      { id: "cart", label: "Preview Cart Drawer" },
      { id: "story", label: "Craft Breakdown" },
    ],
    "cinematic-scroll": [
      { id: "chapters", label: "Chapter Route Rail" },
      { id: "interactive", label: "Interactive Demo Band" },
      { id: "proof", label: "Metrics / Story Cards" },
      { id: "cta", label: "Lead / Waitlist Modal" },
    ],
    portfolio: [
      { id: "cases", label: "Interactive Case Studies" },
      { id: "filters", label: "Category Filters" },
      { id: "about", label: "Studio Story & Timeline" },
      { id: "contact", label: "Project Inquiry Form" },
    ],
    "app-dashboard": [
      { id: "charts", label: "Interactive Charts" },
      { id: "filters", label: "Live Search & Filters" },
      { id: "theme", label: "Dark / Light Toggle" },
      { id: "crud", label: "Add / Edit Items" },
    ],
    "brand-deck": [
      { id: "slides", label: "Arrow-Key Slides" },
      { id: "logo", label: "Custom SVG Logo" },
      { id: "tokens", label: "Copyable Color Tokens" },
      { id: "type", label: "Typography Scale" },
    ],
    "marketing-site": [
      { id: "features", label: "Interactive Feature Tour" },
      { id: "pricing", label: "Pricing / Plans" },
      { id: "faq", label: "FAQ Accordion" },
      { id: "contact", label: "Lead / Contact Modal" },
    ],
  };

  const isAppLike = archetype === "app-dashboard" || archetype === "brand-deck";

  const scrollOptions: BuildBriefOption[] = isAppLike
    ? [
        { id: "classic", label: isHinglish ? "Classic Instant App Layout" : "Classic Instant App Layout" },
        { id: "reveals", label: "Smooth Section Reveals" },
        { id: "pinned", label: "Multi-scene Photo Scroll" },
      ]
    : [
        { id: "pinned", label: isHi ? "रियल-फ़ोटो वॉक-इन स्क्रॉल (Recommended)" : isHinglish ? "Photo Walk-In Pinned Scroll" : "Photo Walk-In Pinned Scroll" },
        { id: "reveals", label: isHi ? "स्मूथ फ़ोटो रिवील्स" : "Smooth Photo Reveals" },
        { id: "classic", label: isHi ? "सिंपल क्लासिक स्क्रॉल" : "Classic Instant Scroll" },
      ];

  const motionOptions: BuildBriefOption[] = isAppLike
    ? [
        { id: "minimal", label: "Clean Minimal Motion" },
        { id: "parallax", label: "Subtle Micro-Motion" },
        { id: "3d-flythrough", label: "Cinematic Photo Crossfade" },
      ]
    : [
        { id: "3d-flythrough", label: isHi ? "सिनेमैटिक फ़ोटो ज़ूम + क्रॉसफ़ेड" : "Cinematic Photo Zoom & Crossfade" },
        { id: "parallax", label: isHi ? "सॉफ्ट पैरालैक्स + होवर" : "Subtle Photo Parallax" },
        { id: "minimal", label: isHi ? "क्लीन मिनिमल मोशन" : "Clean Minimal Motion" },
      ];

  return {
    vibeOptions: vibeByArchetype[archetype],
    scrollOptions,
    scrollDefault: isAppLike ? ["classic"] : ["pinned"],
    motionOptions,
    motionDefault: isAppLike ? ["minimal"] : ["3d-flythrough"],
    featureOptions: featuresByArchetype[archetype],
    featureDefault: featuresByArchetype[archetype].slice(0, 3).map((o) => o.id),
  };
}

/**
 * Builds the instant clickable Build Brief card payload and matching one-line intro message.
 */
export function buildInteractiveBriefResponse(
  rawPrompt: string,
  mode: string
): { content: string; payload: BuildBriefPayload } {
  const prompt = (rawPrompt || "").trim();
  const skillCheck = selectWebDesignSkills(prompt, mode);
  const archetype: WebBuildArchetype = skillCheck.archetype || "marketing-site";
  const lang = detectBriefLanguage(prompt);
  const copy = getDomainCopy(archetype, lang);

  const isHi = lang === "hi";
  const isHinglish = lang === "hinglish";

  const title = isHi
    ? "बनाने से पहले जल्दी सेट कर लें"
    : isHinglish
      ? "Banane se pehle quick style pick kar lo"
      : "Quick design brief before I build";

  const subtitle = isHi
    ? "सही ऑप्शन चुनो या सीधे डिफ़ॉल्ट के साथ आगे बढ़ो"
    : isHinglish
      ? "Style, real-photo scroll aur motion chuno — ya seedha defaults se bana lo"
      : "Pick your vibe, photo scroll style, and motion level — or launch with defaults";

  const introLine = isHi
    ? "बढ़िया! बनाने से पहले बस 3-4 छोटी पसंद बता दो ताकि साइट बिल्कुल वैसी बने जैसा आप चाहते हो।"
    : isHinglish
      ? "Badhiya idea hai — banane se pehle bas 3-4 quick options choose kar lo taaki style, real-photo scrolling aur feel bilkul aapki pasand ka bane."
      : "Sounds great—pick a few quick preferences below so I nail the layout, photo scroll feel, and motion on the first pass.";

  const payload: BuildBriefPayload = {
    version: 1,
    id: `brief-${Date.now()}`,
    archetype,
    language: lang,
    originalPrompt: prompt,
    title,
    subtitle,
    introLine,
    brandPlaceholder: isHi
      ? "ब्रांड नाम, शहर या रंग (optional)"
      : isHinglish
        ? "Brand ka naam, city ya colors (optional)"
        : "Brand name, city, or colors (optional)",
    buildButtonLabel: isHi ? "अभी बनाओ" : isHinglish ? "Build Now" : "Build Now",
    skipButtonLabel: isHi
      ? "डिफ़ॉल्ट से बनाओ"
      : isHinglish
        ? "Skip & Use Defaults"
        : "Skip & Use Defaults",
    notesLabel: isHi
      ? "ब्रांड नाम या खास नोट (optional)"
      : isHinglish
        ? "Brand name / extra notes (optional)"
        : "Brand name or extra notes (optional)",
    questions: [
      {
        id: "vibe",
        label: isHi ? "विज़ुअल वाइब और थीम" : isHinglish ? "Visual style aur vibe" : "Visual style & vibe",
        options: copy.vibeOptions,
        defaultIds: [copy.vibeOptions[0].id],
      },
      {
        id: "scroll",
        label: isHi ? "स्क्रॉलिंग एक्सपीरियंस" : isHinglish ? "Scrolling kaisi chahiye?" : "Scrolling experience",
        options: copy.scrollOptions,
        defaultIds: copy.scrollDefault,
      },
      {
        id: "motion",
        label: isHi ? "फ़ोटो मोशन और ट्रांज़िशन" : isHinglish ? "Motion aur transition feel" : "Photo motion & feel",
        options: copy.motionOptions,
        defaultIds: copy.motionDefault,
      },
      {
        id: "features",
        label: isHi ? "ज़रूरी फीचर्स (एक से ज़्यादा चुन सकते हो)" : isHinglish ? "Must-have features" : "Must-have features",
        multi: true,
        options: copy.featureOptions,
        defaultIds: copy.featureDefault,
      },
    ],
  };

  const marker = `<!--IMBRIS_BUILD_BRIEF:${JSON.stringify(payload)}-->`;
  return {
    content: `${introLine}\n\n${marker}`,
    payload,
  };
}
