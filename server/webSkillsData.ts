/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type WebSkillId =
  | "walk-in"
  | "cinematic-scroll"
  | "3d-website-builder"
  | "motionsites-web-builder"
  | "scroll-world"
  | "design-taste"
  | "ui-ux-pro-max"
  | "ui-styling"
  | "brand"
  | "design";

export type WebBuildArchetype =
  | "spatial-walk-in"
  | "3d-product"
  | "cinematic-scroll"
  | "portfolio"
  | "app-dashboard"
  | "brand-deck"
  | "marketing-site";

export interface SkillSpec {
  id: WebSkillId;
  title: string;
  guidance: string;
}

/**
 * Compact sandbox safety & execution contract shared by every auto-activated web/app build.
 * Imbris renders generated HTML inside an isolated `sandbox="allow-scripts"` iframe, so every
 * asset, 3D scene, illustration, and interaction must be runnable immediately with zero local files.
 */
export const SANDBOX_RUNTIME_CONTRACT = `SANDBOX & RUNTIME CONTRACT (MANDATORY):
- IMMEDIATELY output ONE complete, self-contained \`\`\`html document starting with \`<!doctype html>\` and ending with \`</html>\`, with inline \`<style>\` and inline \`<script>\`.
- NEVER reply with a Next.js/React tutorial, architecture plan, critique, isolated JSX snippet, or clarifying question—BUILD the full working HTML page right now!
- STRICT ZERO THREE.JS / ZERO SHAPE-SLOP POLICY:
  • NEVER import Three.js, WebGL libraries, or CDN 3D engines (\`three.min.js\`, \`three.module.js\`, \`THREE.*\`).
  • NEVER draw primitive geometric shapes (floating boxes, spheres, cones, cylinders, blobs, abstract polygon "mountains/trees/cups") in WebGL, Canvas, or large inline SVG as fake photography or fake scenes!
  • Reserve inline \`<svg>\` ONLY for crisp small UI icons (\`<= 28px\`), a clean minimal brand logo emblem/wordmark, or real data charts inside dashboards.
- REAL PHOTOGRAPHY ONLY: When \`__IMBRIS_SCENE_1__\` … \`__IMBRIS_SCENE_4__\` tokens are provided, place them directly inside full-bleed \`<img src="__IMBRIS_SCENE_N__" ...>\` tags (\`object-fit: cover; width: 100%; height: 100%;\`). Never invent external Unsplash/Pexels URLs, local \`.mp4\` paths, \`assets/*\` files, or mention CLI tools (\`higgsfield\`, \`monid\`, \`codex\`, \`python3\`).
- Paint the background color, layout, first real scene photograph, and crisp HTML headline immediately on frame 1—never hide the page behind a blank preloader.
- Never use \`alert()\`, \`confirm()\`, or \`prompt()\`; use inline modals, drawers, or toast messages. Wrap \`localStorage\` in \`try/catch\` with an in-memory fallback.
- Include a clean Google Fonts \`<link>\` paired with matching system font fallbacks so typography holds up gracefully offline.
- When a form, booking, checkout, or inquiry flow has no live backend, process it interactively in-page and label it clearly as a preview/demo confirmation.
- After the HTML block, write only 2–3 crisp sentences in the user's language (never list internal skill names or design checklists).`;

/**
 * Reusable interactive billing-toggle contract injected whenever a built website or app
 * includes pricing, plans, memberships, packages, or subscription tiers.
 */
export const DYNAMIC_PRICING_TOGGLE_CONTRACT = `INTERACTIVE MONTHLY / YEARLY PRICING TOGGLE (MANDATORY WHENEVER PLANS, MEMBERSHIPS, OR PRICING APPEAR):
- Include a crisp, accessible **Monthly / Yearly** segmented billing toggle (\`role="group"\` with \`aria-pressed\` buttons and a smooth sliding active indicator styled with the page's semantic \`--surface\`, \`--border\`, and \`--accent\` tokens) plus a tasteful annual savings tag (e.g., \`Save 20%\` or \`Save 25%\`).
- Drive ALL subscription/membership tiers (default 2–3 realistic tiers matching the subject and currency — e.g., \`₹\` or \`$\`) from a single \`billingCycle\` state (\`'monthly' | 'yearly'\`) using \`data-monthly\` / \`data-yearly\` attributes or a clean JS pricing array:
  • Dynamically recalculate and display each tier's headline price (\`font-variant-numeric: tabular-nums\` so numbers never jitter), effective \`/month\` cost, billing-cycle sub-caption (\`Billed annually · <total>/yr\` vs. \`Billed monthly\`), and savings note.
  • Animate value swaps with a brief, subtle opacity/translate transition (instant switch under \`prefers-reduced-motion: reduce\`).
- Keep any booking, signup, or checkout drawer/modal synchronized with the active \`billingCycle\` so clicking a tier CTA carries the exact selected plan name, cycle, and calculated price into the preview/demo confirmation form.`;

/**
 * Distilled, browser-runnable rules drawn from all 10 source skills:
 * walk-in, cinematic-scroll-websites, motionsites-web-builder, scroll-world,
 * design-taste-frontend, ui-ux-pro-max, ui-styling, brand, and design.
 * Strictly photography-first with ZERO Three.js primitives.
 */
export const WEB_SKILL_SPECS: Record<WebSkillId, SkillSpec> = {
  "walk-in": {
    id: "walk-in",
    title: "Walk-In Connected-Room Zoom Journey",
    guidance: `DEEP ZOOM-THROUGH WALK-IN ACROSS CONNECTED ROOMS (MANDATORY — ZERO THREE.JS):
- Make the visitor feel like they are physically walking forward THROUGH doorways from one connected room into the next (Exterior Arrival / Threshold -> Main Interior / Pool or Counter -> Intimate Suite / Craft Room -> Twilight Terrace / Sanctuary -> calm handoff into editorial sections below).
- Build a tall pinned scroll track (\`<section id="journey" class="walkin-stage" style="position:relative;height:540vh;">\`) containing a sticky full-viewport window (\`<div class="walkin-pin" style="position:sticky;top:0;height:100vh;height:100dvh;width:100%;overflow:hidden;background:#0d0b0a;">\`). NEVER put \`overflow: hidden\` on any ancestor of the sticky element (use \`overflow-x: clip\` on outer wrappers).
- Stack all 4 REAL scene photographs (\`__IMBRIS_SCENE_1__\` … \`__IMBRIS_SCENE_4__\`) inside \`.walkin-pin\` as full-bleed \`position:absolute;inset:0;\` room layers (\`z-index: 1..4\`) with \`object-fit: cover; width: 100%; height: 100%; transform-origin: center center; will-change: transform, clip-path, filter, opacity;\`.
- PORTAL / ARCH ZOOM-THROUGH TRANSITIONS (NOT A FLAT SLIDESHOW):
  • As the visitor scrolls forward through a room, push the CURRENT room deeply toward the camera (\`scale(1.00 -> 1.42)\`) with gentle directional dolly drift so it feels unmistakably like stepping right inside the space.
  • Reveal the NEXT connected room right out of the center focal doorway using a crisp expanding arch/portal \`clip-path\` (e.g., \`inset(30% 35% 10% 35% round 220px 220px 0 0)\` expanding smoothly to \`inset(0% 0% 0% 0% round 0px)\`, or \`circle(6% at 50% 52%)\` expanding to \`circle(82% at 50% 50%)\`) paired with an unmistakable focus-pull blur settle (\`filter: blur(8px) -> blur(0px)\`) and subtle brightness lift!
  • Render a delicate luminous hairline portal outline / soft vignette halo around the opening archway during mid-transition (fades cleanly out once the room fills the viewport) so walking between rooms reads instantly even on short mouse-wheel scrolls.
  • Room 1 (\`__IMBRIS_SCENE_1__\`) starts fully open at \`clip-path: inset(0)\`, \`scale(1.02)\`, \`opacity: 1\` on frame 1 so the visitor sees crisp photography + headline immediately with zero blank screen!
- LIVE ROOM HUD & LIGHTING SWITCHER inside \`.walkin-pin\`:
  • Compact corner room indicator showing current room name & step (e.g., \`Arrival\` · \`Main Hall\` · \`Suite\` · \`Terrace\`) updating seamlessly with scroll progress.
  • One tactile live Time-of-Day / Lighting Grade switcher (e.g., \`Morning Mist\` / \`Golden Hour\` / \`Evening Dusk\`). **CRITICAL**: NEVER apply CSS \`filter:\` or \`overflow: hidden\` on \`html\` or \`body\`! Apply lighting-grade \`filter:\` strictly to \`.walkin-room img\` (inside \`.walkin-pin\`) so \`position: fixed\` headers, modals, HUD, and the clickable Route Rail stay rock-solid and razor-sharp.
- End the pinned walk-in seamlessly into calm, editorial real-photo sections below (rooms/suites or menu tabs, interactive photo lightbox drawer, reservation inquiry modal, hours & location card).`,
  },

  "cinematic-scroll": {
    id: "cinematic-scroll",
    title: "Cinematic Scroll Zoom Engine",
    guidance: `CINEMATIC ZOOM-THROUGH SCROLL ENGINE (EXACT BLUEPRINT):
- Drive ALL room zoom scales, expanding portal \`clip-path\` reveals, focus-pull blur, chapter cards, and route-rail progress from ONE smoothed normalized scroll value inside a single \`requestAnimationFrame\` loop:
  \`\`\`js
  const stage = document.getElementById('journey');
  const rooms = Array.from(document.querySelectorAll('.walkin-room'));
  const cards = Array.from(document.querySelectorAll('.walkin-copy'));
  const stops = Array.from(document.querySelectorAll('.route-stop'));
  let target = 0, progress = 0, px = 0, py = 0, tx = 0, ty = 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function smoothstep(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }
  function tick() {
    const rect = stage.getBoundingClientRect();
    const max = Math.max(1, stage.offsetHeight - window.innerHeight);
    target = Math.max(0, Math.min(1, -rect.top / max));
    progress += (target - progress) * (reduced ? 1 : 0.085);
    px += (tx - px) * (reduced ? 1 : 0.06);
    py += (ty - py) * (reduced ? 1 : 0.06);
    // Room 0 stays open on frame 1 and pushes forward to 1.42x.
    // Rooms 1..3 enter from centered arch portal clip-path + blur(8px->0px) settle:
    //   Room 0 hold/push: 0.00 -> 0.34
    //   Room 1 portal in: 0.16 -> 0.36, push: 0.36 -> 0.62
    //   Room 2 portal in: 0.44 -> 0.64, push: 0.64 -> 0.86
    //   Room 3 portal in: 0.70 -> 0.90, hold: 0.90 -> 1.00
    // In reduced-motion mode, switch opacity cleanly with scale(1) and blur(0).
    // Update chapter card opacity/translateY on readable hold plateaus (pointer-events only on active).
    // Sync active Room Route Rail indicator + vertical progress bar height.
    requestAnimationFrame(tick);
  }
  window.addEventListener('pointermove', (e) => {
    tx = (e.clientX / window.innerWidth - 0.5) * 14;
    ty = (e.clientY / window.innerHeight - 0.5) * 10;
  }, { passive: true });
  requestAnimationFrame(tick);
  \`\`\`
- Scrolling UP MUST smoothly reverse every zoom, portal aperture, blur settle, room caption, and rail dot with zero jumps.
- Add a slim clickable Room Route Rail on the right edge showing the active room label + thin vertical progress bar; clicking any room smoothly scrolls to \`stageTop + stopProgress * max\`.
- Always layer a gentle bottom/left dark editorial scrim over photography so display headlines keep >= 4.5:1 crisp contrast.`,
  },

  "3d-website-builder": {
    id: "3d-website-builder",
    title: "Cinematic Depth & Parallax Craft",
    guidance: `CINEMATIC PHOTOGRAPHIC DEPTH (NO THREE.JS / NO WEBGL):
- Create tangible film-like depth WITHOUT Three.js or primitive shapes: combine full-bleed real photography, subtle pointer parallax tilt (\`translate3d(x, y, 0)\` capped to +-12px), Ken Burns scroll push-in zoom (\`scale(1.02 -> 1.42)\`), soft radial vignette/light-leak scrim overlays, and ultra-subtle CSS film grain texture.
- Make images respond gracefully on hover (slow \`cubic-bezier(.16,1,.3,1)\` scale \`1.04\`), keep crisp real HTML typography over photos, and support \`prefers-reduced-motion: reduce\` by keeping clean readable frames with instant switches and zero dizzying drift.`,
  },

  "motionsites-web-builder": {
    id: "motionsites-web-builder",
    title: "MotionSites Art Direction & Interactions",
    guidance: `AWARD-LEVEL MOTION & INTERACTION RECIPES:
- Start with an unmistakable, viewport-locked first impression: clean top navigation (minimal inline SVG brand emblem + concise links + 1 clear CTA + working mobile drawer under 820px), strong editorial headline, crisp subline, and the first REAL photograph visible on frame 1.
- Layer in 2–4 signature interactions tailored to the brief:
  • Viewport-triggered staggered reveals below the pinned stage (\`IntersectionObserver\`, \`.js\` gate on \`<html>\`, \`translate3d(0, 26px, 0) -> 0\`, \`cubic-bezier(.16,1,.3,1)\`).
  • Interactive category tabs, gallery/lightbox modal for inspecting real scene photos full-screen, or sticky stacking editorial cards.
  • Subtle magnetic hover lift on primary CTA.
  • Count-up quiet proof metrics on enter (only authentic/marked placeholder stats).
  • Seamless infinite marquee only for concise brand rhythms—pause on hover.
- Keep all motion GPU-composited (\`transform\` / \`opacity\` / \`clip-path\` only) and honor \`prefers-reduced-motion\`.`,
  },

  "scroll-world": {
    id: "scroll-world",
    title: "Scroll World Continuous Flow",
    guidance: `CONNECTED CONTINUOUS WORLD FLOW:
- Treat the pinned zoom-through photography journey and lower editorial sections as ONE unbroken atmosphere with seamless tonal palette transitions—zero harsh disconnected stripe cuts.
- Give each connected room a generous linger plateau (portal zoom in -> crisp readable hold -> forward dolly push straight into the next room's doorway).
- Add a quiet, tasteful scroll cue on Room 1 that gracefully fades away once the visitor begins scrolling.`,
  },

  "design-taste": {
    id: "design-taste",
    title: "Design Taste & Anti-AI-Slop",
    guidance: `TASTE & ANTI-GENERIC DISCIPLINE:
- Clear 3-second test: within one glance at the hero, the visitor must immediately know WHAT this is, WHO it is for, and WHAT to do next.
- Ban AI clichés: NO generic purple/blue neon gradients on black, NO repetitive 3-equal-icon-card rows, NO fake \`01 / 02 / 03\` decorative numbering, NO glowing pill soup, NO filler buzzwords ("Elevate", "Unleash", "Revolutionize", "Seamless synergy").
- Derive palette from real physical materials of the subject (e.g., espresso crema, roasted walnut, warm parchment & brushed brass for a cafe; limestone, sage & terracotta for a spa; chalk, graphite & signal amber for a climbing gym).
- Vary section rhythm deliberately (asymmetric 2-column split, full-bleed interactive band, quiet editorial manifesto, structured menu/spec index, interactive drawer/calculator, confident closing band).
- For full marketing/business websites, build a rich 7–9 section narrative flow. For focused apps/dashboards/tools, skip marketing sections completely and open directly inside the working interface.
- Write crisp, natural, grounded copy matching the user's language/vibe (use realistic invented names and clearly mark sample prices/hours as preview placeholders when needed).`,
  },

  "ui-ux-pro-max": {
    id: "ui-ux-pro-max",
    title: "UI/UX Pro Max Quality Standards",
    guidance: `PRIORITY UX & ACCESSIBILITY STANDARDS:
- Contrast & readability: >= 4.5:1 text contrast everywhere (check copy over 3D/canvas scenes using subtle scrim gradients—never unreadable white text over bright shapes).
- Touch & mobile ergonomics: >= 44×44px interactive tap targets, zero horizontal overflow (\`overflow-x: clip\`), single-column graceful recomposition at \`<= 768px\`, fluid \`clamp()\` display typography so long words never clip on 390px phones.
- Icons & media discipline: crisp inline \`<svg>\` icons (consistent \`stroke-width\`, \`viewBox="0 0 24 24"\`) instead of random emojis for UI controls.
- Forms & states: explicit \`<label>\`s, clear validation errors, active/selected states, smooth empty states, and immediate confirmation feedback.
- Motion accessibility: full \`@media (prefers-reduced-motion: reduce)\` support disabling continuous auto-spin, parallax smoothing, and heavy reveal offsets while keeping all content legible and interactive.
- Keyboard accessibility: visible \`:focus-visible\` outlines, Escape-key closing for drawers/modals, and real \`<button>\`/\`<a>\` semantics.`,
  },

  "ui-styling": {
    id: "ui-styling",
    title: "UI Styling & Token Architecture",
    guidance: `DESIGN TOKEN & COMPONENT SYSTEM:
- Define a cohesive semantic CSS custom property system at \`:root\` (\`--bg\`, \`--bg-elevated\`, \`--surface\`, \`--ink\`, \`--muted\`, \`--border\`, \`--accent\`, \`--accent-ink\`, \`--radius\`, \`--ease-out\`, \`--ease-spring\`).
- Build responsive layouts with modern CSS Grid and Flexbox (\`minmax(0, 1fr)\`, \`clamp()\`, \`aspect-ratio\`)—zero brittle fixed pixel widths.
- For apps & dashboards: include working tabs, filters, live search, sorting, interactive inline SVG charts with dynamic hover tooltips, clean numeric alignment (\`font-variant-numeric: tabular-nums\`), and realistic starter data.
- Style dialogs, drawers, accordions, segmented toggles, and toast notifications with crisp hairline borders, balanced spacing, and smooth state transitions.`,
  },

  brand: {
    id: "brand",
    title: "Brand Identity & Voice",
    guidance: `BRAND IDENTITY & COHERENCE:
- Invent a memorable, domain-authentic brand name, tagline, and short story (unless the user gave a real brand name—if so, preserve it faithfully and never fabricate fake reviews/awards/certifications).
- Pair ONE expressive display font (e.g., editorial serif or sculptural grotesk) with ONE crisp readable sans-serif body font—harmonized with the subject's personality.
- Keep brand voice consistent across hero, nav, menu/feature copy, buttons, modal confirmations, and footer.`,
  },

  design: {
    id: "design",
    title: "Visual Design, Marks & Decks",
    guidance: `VISUAL MARKS, RATIOS & PRESENTATIONS:
- Craft a crisp, custom inline \`<svg>\` brand emblem/monogram (simple geometric craft, balanced negative space, crisp at 24px and 96px).
- For slide decks/presentations: build a polished keyboard-navigable (ArrowLeft/ArrowRight) slide stage with 16:9 aspect framing, progress indicator, slide overview/jump rail, cohesive editorial hierarchy (1 clear idea per slide), and clean inline SVG/Canvas data visuals.
- For posters/banners/brand kits: show clean aspect-ratio cards, interactive palette swatch copy buttons, typography specimen scale, logo light/dark usage previews, and crisp downloadable/copyable token summaries.`,
  },
};
