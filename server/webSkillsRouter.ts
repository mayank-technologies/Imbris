/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DYNAMIC_PRICING_TOGGLE_CONTRACT,
  SANDBOX_RUNTIME_CONTRACT,
  WEB_SKILL_SPECS,
  type WebBuildArchetype,
  type WebSkillId,
} from "./webSkillsData.js";

const CONFIRMED_BRIEF_MARKER = "[BUILD BRIEF CONFIRMED]";

function extractBriefDirectives(rawPrompt: string): {
  scrollMode?: "pinned" | "reveals" | "classic";
  motionMode?: "3d-flythrough" | "parallax" | "minimal";
  requestLine?: string;
  directiveBlock?: string;
} | null {
  if (!rawPrompt || !rawPrompt.includes(CONFIRMED_BRIEF_MARKER)) return null;
  const lines = rawPrompt
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const pick = (prefix: string) => {
    const found = lines.find((l) => l.toLowerCase().startsWith(prefix.toLowerCase()));
    return found ? found.slice(prefix.length).trim() : "";
  };
  const requestLine = pick("Request:") || rawPrompt;
  const vibeLabel = pick("Style:") || "Tailored Editorial Craft";
  const scrollRaw = pick("Scroll:").toLowerCase();
  const motionRaw = (pick("Motion:") || pick("3D & Motion:")).toLowerCase();
  const features = pick("Features:");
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

  const scrollRule =
    scrollMode === "pinned"
      ? "MANDATORY MULTI-SCENE PINNED PHOTO WALK-IN STAGE: Build a real `<section class=\"scroll-stage\" style=\"position:relative;height:480vh;\">` with `<div class=\"stage-pin\" style=\"position:sticky;top:0;height:100vh;height:100dvh;overflow:hidden;\">`, ONE rAF-lerped `progress` value (0->1), all 4 full-bleed real generated scene `<img>` photos (`__IMBRIS_SCENE_1__`..`__IMBRIS_SCENE_4__`) smoothly crossfading opacity with gentle Ken Burns scale/drift (`1.02 → 1.15`), 4 crossfading chapter cards with hold plateaus, clickable right-edge Chapter Route Rail, working Time-of-Day/Mood CSS lighting filter switch, and seamless handoff into editorial real-photo sections below. ZERO Three.js/WebGL."
      : scrollMode === "reveals"
        ? "SMOOTH SECTION REVEALS: Build a clean flowing real-photo editorial page with IntersectionObserver staggered reveals, subtle photo parallax bands, and a thin top scroll progress bar. ZERO Three.js/WebGL."
        : "CLASSIC INSTANT LAYOUT: Skip pinned scroll tracks and deliver an immediately scannable, crisp responsive real-photo layout. ZERO Three.js/WebGL.";

  const motionRule =
    motionMode === "3d-flythrough"
      ? "MANDATORY CINEMATIC PHOTO CROSSFADE + KEN BURNS (ZERO THREE.JS): Strictly NEVER load Three.js, WebGL, or render geometric 3D shapes/boxes/blobs. Drive full-bleed real generated photos with rAF-lerped opacity crossfades, continuous Ken Burns zoom/drift, subtle pointer parallax, delicate editorial scrim/grain, and live mood/lighting CSS color-grade switching."
      : motionMode === "parallax"
        ? "LAYERED PHOTO PARALLAX & MICRO-MOTION: Real generated photos with subtle scroll/pointer parallax, hover zoom, and GPU-composited reveal motion (ZERO Three.js/WebGL)."
        : "CLEAN MINIMAL MOTION: Restrained, functional transitions only (ZERO Three.js/WebGL or heavy parallax).";

  const directiveBlock = [
    "USER-CONFIRMED BUILD BRIEF (HONOR STRICTLY — DO NOT RE-ASK QUESTIONS):",
    `- Request: ${requestLine}`,
    `- Style / Vibe: ${vibeLabel}`,
    `- ${scrollRule}`,
    `- ${motionRule}`,
    features ? `- Must-Have Features: ${features}` : "",
    brandNotes ? `- Brand / Custom Notes: ${brandNotes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return { scrollMode, motionMode, requestLine, directiveBlock };
}

export interface WebSkillsRoutingResult {
  shouldActivate: boolean;
  archetype: WebBuildArchetype | null;
  skills: WebSkillId[];
  promptBlock: string;
}

/**
 * Queries that merely ask *about* web development, UX, or architecture—without asking
 * Imbris to build or generate a deliverable—must NOT trigger heavy web skill injection.
 */
const NON_BUILD_QUESTION_PREFIX =
  /^(what is|what are|why|when should|should i|should we|how does|how do|explain|compare|difference between|tips for|interview questions|best practices|meaning of|define)\b/i;

const BUILD_ACTION_PATTERN =
  /\b(build|create|make|design|develop|generate|code|craft|redesign|revamp|launch|ship|prototype|banado|banao|bana\s*do|bana\s*de|banana\s*hai|banani\s*hai|bana\s*ke\s*do|banake\s*do|tayyar\s*karo|tayar\s*karo|ready\s*karo|likh\s*do|dikhao)\b|बनाओ|बना\s*दो|बना\s*दें|तैयार\s*करो/i;

const WEB_TARGET_PATTERN =
  /\b(website|web\s*site|webpage|web\s*page|landing\s*page|home\s*page|homepage|site|portfolio|web\s*app|webapp|app|dashboard|admin\s*panel|analytics|crm|saas|tracker|calculator|converter|timer|pomodoro|kanban|todo|to-do|habit|expense|budget|planner|quiz\s*app|game|editor|invoice|storefront|e-?commerce|shop\s*page|ui|interface|component|hero\s*section|navbar|modal|page|slide\s*deck|presentation|pitch\s*deck|slides|deck|banner|poster|logo|brand\s*kit|brand\s*identity|style\s*guide|design\s*system|3d\s*scene|3d\s*experience|3d\s*showcase|html|react\s*app)\b|वेबसाइट|वेब\s*पेज|पोर्टफोलियो|डैशबोर्ड|ऐप|स्लाइड|लोगो/i;

const EXPLICIT_STYLE_TARGET_PATTERN =
  /\b(3d\s*(website|site|page|landing|hero|product|model|showcase|portfolio)|walk[- ]?in|scroll[- ]?world|cinematic\s*scroll|scrollytelling|fly[- ]?through|awwwards|motionsites|three\.?js|webgl)\b/i;

/**
 * Hinglish & English shorthand where a venue/product + "website/site/page/app" is unmistakable
 * even without formal sentence structure (e.g., "cafe ki website banado", "bakery site").
 */
const IMPLIED_BUILD_PATTERN =
  /\b(ki|ka|ke|for|of)\s+(website|web\s*site|site|landing\s*page|app|dashboard|portfolio|store|shop|brand\s*kit|pitch\s*deck|deck|logo|presentation|page)\b/i;

const SPATIAL_WALK_IN_PATTERN =
  /\b(cafe|café|coffee|espresso|roastery|tea\s*house|chai|bakery|patisserie|restaurant|bistro|diner|kitchen|bar|lounge|brewery|pizza|burger|salon|barbershop|spa|wellness|clinic|dental|gym|fitness|climbing|yoga|pilates|hotel|resort|villa|cabin|stay|lodge|gallery|museum|exhibition|studio|showroom|boutique|bookstore|library|florist|interior|architecture|arch\s*firm|real\s*estate|property|co-?working|coworking|tea|matcha|walk[- ]?in|tour|flythrough|fly[- ]?through|diorama|dukan|dhaba|mandir)\b|कैफे|कैफ़े|कॉफी|कॉफ़ी|चाय|बेकरी|रेस्टोरेंट|रेस्तरां|जिम|सैलून|स्पा|होटल|दुकान|स्टूडियो|गैलरी/i;

const THREE_D_PRODUCT_PATTERN =
  /\b(3d|three\.?js|webgl|spline|glb|gltf|turntable|explode|exploded|liquid|glass\s*bottle|bottle|perfume|fragrance|skincare|serum|cosmetic|watch|chronograph|sneaker|shoe|headphone|earbud|speaker|gadget|phone|laptop|camera|car|bike|bicycle|scooter|motorcycle|watch|lamp|chair|furniture|ornament|drink|soda|can|matcha|jar|packaging|product\s*showcase|product\s*launch|product\s*page|interactive\s*3d)\b/i;

const CINEMATIC_SCROLL_PATTERN =
  /\b(scroll|cinematic|scrollytelling|storytelling|story|scroll[- ]?world|parallax|awwwards|motion|animated|interactive\s*story|journey|chapter|reveal|immersive|film|movie|documentary|launch\s*page|experience)\b/i;

const PORTFOLIO_PATTERN =
  /\b(portfolio|agency|creative\s*studio|photographer|photography|filmmaker|director|designer\s*site|developer\s*site|architect|illustrator|artist|personal\s*site|personal\s*website|resume\s*site|cv\s*site|work\s*showcase|lookbook)\b/i;

const APP_DASHBOARD_PATTERN =
  /\b(dashboard|admin|analytics|crm|erp|saas\s*app|tracker|habit\s*tracker|expense\s*tracker|budget|finance\s*app|calculator|converter|timer|pomodoro|kanban|task\s*manager|todo|to-do|notes\s*app|planner|calendar\s*app|inventory|pos|invoice|billing|quiz\s*app|game|playable|arcade|editor|markdown\s*editor|whiteboard|tool|utility|weather\s*app|chat\s*ui|music\s*player|player|booking\s*system|management\s*system|portal)\b/i;

const BRAND_DECK_PATTERN =
  /\b(pitch\s*deck|presentation|slide\s*deck|slides|deck|keynote|brand\s*kit|brand\s*identity|brand\s*guide|brand\s*guidelines|brand\s*system|style\s*guide|logo|monogram|wordmark|cip|corporate\s*identity|banner|social\s*post|instagram\s*post|poster|flyer|thumbnail)\b/i;

const PRICING_TIER_PATTERN =
  /\b(pricing|price\s*table|plans?|subscriptions?|membership|memberships|tiers?|billing|monthly|yearly|annual|saas|packages?|pass(?:es)?)\b|प्लान|प्राइसिंग|मेंबरशिप|सब्सक्रिप्शन/i;

/**
 * Classifies whether a user prompt is asking Imbris to design/build a web page, app, 3D scene,
 * dashboard, brand system, or deck—and selects the tightest, highest-impact subset of skills.
 */
export function selectWebDesignSkills(
  rawPrompt: string,
  mode: string
): WebSkillsRoutingResult {
  const raw = (rawPrompt || "").trim();
  const brief = extractBriefDirectives(raw);
  const prompt = (brief?.requestLine || raw).trim();
  const normalizedMode = (mode || "general").toLowerCase();

  // Do not hijack specialized non-web modes
  if (
    !brief &&
    (normalizedMode === "research" ||
      normalizedMode === "factcheck" ||
      normalizedMode === "quiz" ||
      normalizedMode === "video" ||
      normalizedMode === "image" ||
      normalizedMode === "pdf" ||
      normalizedMode === "reels")
  ) {
    return { shouldActivate: false, archetype: null, skills: [], promptBlock: "" };
  }

  const isExplicitBuilder = normalizedMode === "builder";
  const hasTarget = WEB_TARGET_PATTERN.test(prompt) || EXPLICIT_STYLE_TARGET_PATTERN.test(prompt);
  const hasAction = BUILD_ACTION_PATTERN.test(prompt) || IMPLIED_BUILD_PATTERN.test(prompt);
  const isPureQuestion =
    !brief &&
    !isExplicitBuilder &&
    NON_BUILD_QUESTION_PREFIX.test(prompt) &&
    !BUILD_ACTION_PATTERN.test(prompt);

  const shouldActivate =
    Boolean(brief) ||
    isExplicitBuilder ||
    (!isPureQuestion && (EXPLICIT_STYLE_TARGET_PATTERN.test(prompt) || (hasTarget && hasAction)));

  if (!shouldActivate) {
    return { shouldActivate: false, archetype: null, skills: [], promptBlock: "" };
  }

  const hasSpatial = SPATIAL_WALK_IN_PATTERN.test(prompt);
  const has3D = THREE_D_PRODUCT_PATTERN.test(prompt);
  const hasScroll = CINEMATIC_SCROLL_PATTERN.test(prompt);
  const hasPortfolio = PORTFOLIO_PATTERN.test(prompt);
  const hasApp = APP_DASHBOARD_PATTERN.test(prompt);
  const hasDeckOrBrand = BRAND_DECK_PATTERN.test(prompt);

  let archetype: WebBuildArchetype;
  if (hasDeckOrBrand && !hasApp && !hasSpatial && !/\b(website|site|landing\s*page)\b/i.test(prompt)) {
    archetype = "brand-deck";
  } else if (hasApp && !hasSpatial && !has3D && !/\b(landing\s*page|marketing\s*site)\b/i.test(prompt)) {
    archetype = "app-dashboard";
  } else if (hasSpatial) {
    archetype = "spatial-walk-in";
  } else if (has3D) {
    archetype = "3d-product";
  } else if (hasPortfolio) {
    archetype = "portfolio";
  } else if (hasScroll) {
    archetype = "cinematic-scroll";
  } else {
    archetype = "marketing-site";
  }

  const skillSet = new Set<WebSkillId>();

  switch (archetype) {
    case "spatial-walk-in":
      skillSet.add("walk-in");
      skillSet.add("cinematic-scroll");
      skillSet.add("3d-website-builder");
      skillSet.add("scroll-world");
      skillSet.add("motionsites-web-builder");
      skillSet.add("design-taste");
      skillSet.add("ui-ux-pro-max");
      skillSet.add("ui-styling");
      skillSet.add("brand");
      skillSet.add("design");
      break;
    case "3d-product":
      skillSet.add("3d-website-builder");
      skillSet.add("cinematic-scroll");
      skillSet.add("motionsites-web-builder");
      skillSet.add("design-taste");
      skillSet.add("ui-ux-pro-max");
      skillSet.add("brand");
      if (hasSpatial) skillSet.add("walk-in");
      break;
    case "cinematic-scroll":
      skillSet.add("cinematic-scroll");
      skillSet.add("scroll-world");
      skillSet.add("motionsites-web-builder");
      skillSet.add("3d-website-builder");
      skillSet.add("design-taste");
      skillSet.add("ui-ux-pro-max");
      skillSet.add("brand");
      break;
    case "portfolio":
      skillSet.add("motionsites-web-builder");
      skillSet.add("cinematic-scroll");
      skillSet.add("design-taste");
      skillSet.add("ui-ux-pro-max");
      skillSet.add("brand");
      skillSet.add("design");
      if (has3D || /interactive|awwwards|webgl/i.test(prompt)) {
        skillSet.add("3d-website-builder");
      }
      break;
    case "app-dashboard":
      skillSet.add("ui-ux-pro-max");
      skillSet.add("ui-styling");
      skillSet.add("design-taste");
      skillSet.add("brand");
      if (has3D) skillSet.add("3d-website-builder");
      break;
    case "brand-deck":
      skillSet.add("brand");
      skillSet.add("design");
      skillSet.add("ui-styling");
      skillSet.add("design-taste");
      skillSet.add("ui-ux-pro-max");
      break;
    case "marketing-site":
    default:
      skillSet.add("motionsites-web-builder");
      skillSet.add("cinematic-scroll");
      skillSet.add("design-taste");
      skillSet.add("ui-ux-pro-max");
      skillSet.add("ui-styling");
      skillSet.add("brand");
      skillSet.add("design");
      if (has3D || /\b(modern|premium|stunning|cool|awesome|best|next[- ]?level|high[- ]?end)\b/i.test(prompt)) {
        skillSet.add("3d-website-builder");
      }
      break;
  }

  if (brief?.scrollMode === "classic") {
    skillSet.delete("cinematic-scroll");
    skillSet.delete("scroll-world");
    skillSet.delete("walk-in");
  } else if (brief?.scrollMode === "pinned") {
    skillSet.add("cinematic-scroll");
    skillSet.add("scroll-world");
    if (archetype === "spatial-walk-in") skillSet.add("walk-in");
  }

  if (brief?.motionMode === "minimal") {
    skillSet.delete("3d-website-builder");
  } else if (brief?.motionMode === "3d-flythrough") {
    skillSet.add("3d-website-builder");
  }

  const orderedSkills = Array.from(skillSet);

  const archetypeNote: Record<WebBuildArchetype, string> = {
    "spatial-walk-in":
      "Build immediately (never ask clarifying questions) with an unmistakable DEEP ZOOM-THROUGH WALK-IN experience for this physical space/venue (ZERO Three.js/WebGL or geometric shapes): a real 540vh pinned sticky stage where scrolling smoothly pushes each real generated room photograph forward (`scale 1.0 → 1.38`) and reveals the next connected room straight through an expanding centered arch/portal `clip-path` + brief focus-pull blur settle (`blur(7px) → 0px`). Include a compact room-name HUD, clickable right-edge Room Route Rail, live Time-of-Day/Mood CSS lighting grade switch, interactive rooms/menu with real photos, photo lightbox, and reservation/visit drawer.",
    "3d-product":
      "Build immediately (zero clarifying questions) with a cinema-grade photo showcase (ZERO Three.js/WebGL or geometric primitives) centered on full-bleed real generated photography inside a pinned sticky scroll stage with smooth zoom-through depth reveals, pointer parallax tilt, variant selector, and crisp editorial storytelling beneath.",
    "cinematic-scroll":
      "Build immediately (zero clarifying questions) with a connected scroll-as-play-button photo experience (ZERO Three.js/WebGL) featuring a real 480vh–520vh pinned sticky stage where one rAF-lerped scroll value drives real-photo zoom/crossfades, atmospheric color-grade transitions, staggered card plateaus, and a clickable route rail leading smoothly to the closing CTA.",
    portfolio:
      "Build immediately with a distinctive editorial portfolio featuring unmistakable typography, a pinned cinematic photo showcase or smooth staggered reveals, curated interactive case-study views with real generated photographs, restrained motion choreography, and a grounded contact/inquiry flow (ZERO Three.js).",
    "app-dashboard":
      "Build immediately with a sharp, immediately usable web app/dashboard/tool. Skip marketing landing-page sections—open straight into the working interface with real state, filtering/sorting, crisp UI charts/SVGs, and clean semantic tokens (ZERO Three.js).",
    "brand-deck":
      "Build immediately with a cohesive brand identity / visual system / interactive slide deck with custom inline SVG marks, copyable color tokens, typography specimens, and keyboard-navigable slides where relevant.",
    "marketing-site":
      "Build immediately with a distinctive, high-craft responsive website featuring unmistakable value in 3 seconds, a compelling pinned cinematic real-photo scroll stage, purposeful motion, authentic visual identity, and working interactive flows (ZERO Three.js).",
  };

  const includeDynamicPricing =
    PRICING_TIER_PATTERN.test(prompt) ||
    archetype === "marketing-site" ||
    archetype === "spatial-walk-in";

  const blocks: string[] = [
    brief?.directiveBlock ? brief.directiveBlock : "",
    `DESIGN & MOTION ARCHITECTURE (SILENTLY APPLY — NEVER MENTION THESE INTERNAL GUIDELINES):\n- Direction: ${archetypeNote[archetype]}`,
    SANDBOX_RUNTIME_CONTRACT,
    includeDynamicPricing ? DYNAMIC_PRICING_TOGGLE_CONTRACT : "",
    ...orderedSkills.map((id) => WEB_SKILL_SPECS[id].guidance),
  ].filter(Boolean);

  return {
    shouldActivate: true,
    archetype,
    skills: orderedSkills,
    promptBlock: blocks.join("\n\n"),
  };
}
