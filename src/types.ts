/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type Role = "user" | "assistant";

export type NexaEngineId = "core" | "reasoning" | "vision" | "language" | "learning";

export type AIProviderName = "gemini" | "anthropic" | "groq" | "openrouter";

export type AIProviderPreference = "auto" | AIProviderName;

export interface GroundingSource {
  title: string;
  uri: string;
  kind?: "website" | "video";
  siteName?: string;
  publisher?: string;
  thumbnailUrl?: string;
  sourceOrigin?: "web_grounding" | "curated_resource";
  snippet?: string;
}

export interface FactCheckDetails {
  confidenceScore: number; // 0 - 100
  reliabilityScore: number; // 0 - 100
  sourcesChecked: string[];
  verdict: "verified" | "misleading" | "unverified" | "debunked";
  explanation: string;
}

export interface DeepResearchReport {
  executiveSummary: string;
  detailedFindings: string;
  keyInsights: string[];
  references: GroundingSource[];
  grounded?: boolean;
  groundingNote?: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctOptionIndex: number;
  explanation: string;
}

export interface MCQQuiz {
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  questions: QuizQuestion[];
}

export interface PastedSnippet {
  id: string;
  title: string;
  content: string;
  lines: number;
  chars: number;
}

export interface MessageBranch {
  userMessage: Message;
  suffix: Message[];
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  timestamp: string;
  engineId?: NexaEngineId;
  providerUsed?: AIProviderName;
  modelUsed?: string;
  fallbackUsed?: boolean;
  fallbackFrom?: {
    provider: AIProviderName;
    model: string;
    reason: string;
  };
  durationMs?: number;
  grounded?: boolean;
  groundingUnavailableReason?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  sources?: GroundingSource[];
  followUpQuestions?: string[];
  factCheck?: FactCheckDetails;
  researchReport?: DeepResearchReport;
  quiz?: MCQQuiz;
  isWritingDraft?: boolean;
  selectedWritingStyle?: "formal" | "casual" | "academic" | "professional";
  attachment?: {
    name: string;
    type: string; // "pdf" | "docx" | "image" | "txt"
    size: string;
    dataUrl?: string; // base64 representation
    textPreview?: string;
    unreadableReason?: string;
    storagePath?: string;
    signedUrl?: string;
  };
  reaction?: string;
  senderName?: string;
  senderEmail?: string;
  videoGeneration?: MessageVideoGeneration;
  imageGeneration?: MessageImageGeneration;
  studyPack?: StudyPack;
  reelProject?: ReelProject;
  thinking?: string;
  thinkingDurationMs?: number;
  pastedSnippets?: PastedSnippet[];
  branches?: MessageBranch[];
  activeBranchIndex?: number;
  planSteps?: PlanStep[];
  compareOptions?: CompareOption[];
  selectedCompareIndex?: number;
  routingTierUsed?: "fast" | "balanced" | "deep";
  writingStyleUsed?: string;
  agentRun?: AgentRun;
  pdfDocument?: PdfDocument;
}

export type PdfDocumentLayout = "executive" | "study";
export type PdfDocumentAccent = "terracotta" | "navy" | "forest" | "mono";

export interface PdfDocumentMetric {
  label: string;
  value: string;
  note?: string;
}

export interface PdfDocumentTable {
  headers: string[];
  rows: string[][];
}

export interface PdfDocumentSection {
  heading: string;
  kicker?: string;
  paragraphs?: string[];
  bullets?: string[];
  callout?: {
    label?: string;
    text: string;
  };
  code?: {
    language?: string;
    content: string;
  };
  table?: PdfDocumentTable;
  checklist?: string[];
}

export interface PdfDocumentSource {
  title: string;
  url: string;
}

export interface PdfDocument {
  id: string;
  title: string;
  subtitle?: string;
  layout: PdfDocumentLayout;
  accent: PdfDocumentAccent;
  author?: string;
  dateLabel?: string;
  summary?: string;
  metrics?: PdfDocumentMetric[];
  sections: PdfDocumentSection[];
  sources?: PdfDocumentSource[];
  footerNote?: string;
}

export type AgentStepKind = "plan" | "research" | "analyze" | "build" | "verify" | "repair";
export type AgentStepStatus = "pending" | "running" | "completed" | "skipped" | "error";

export interface AgentStep {
  id: string;
  title: string;
  kind: AgentStepKind;
  status: AgentStepStatus;
  summary?: string;
  durationMs?: number;
  sourceCount?: number;
}

export interface AgentVerification {
  passed: boolean;
  checksPassed: string[];
  issuesFound: string[];
  repaired: boolean;
  repairNote?: string;
}

export interface AgentRun {
  goal: string;
  status: "planning" | "running" | "verifying" | "repairing" | "completed" | "stopped" | "error";
  startedAt: string;
  durationMs: number;
  steps: AgentStep[];
  verification?: AgentVerification;
}

export type WritingStylePresetId =
  | "normal"
  | "concise"
  | "explanatory"
  | "formal"
  | "hinglish"
  | "custom";

export interface CustomWritingStyle {
  id: string;
  name: string;
  sample: string;
  updatedAt: string;
}

export type RoutingProfile = "auto" | "fast" | "balanced" | "deep";

export interface PlanStep {
  id: string;
  title: string;
  status: "done" | "active" | "pending";
}

export interface CompareOption {
  id: string;
  label: string;
  routingTier: "fast" | "deep";
  content: string;
  thinking?: string;
  thinkingDurationMs?: number;
  durationMs?: number;
  modelUsed?: string;
  providerUsed?: AIProviderName;
  sources?: GroundingSource[];
  isLoading?: boolean;
  isError?: boolean;
}

export type VideoArchetype =
  | "quadruped"
  | "biped"
  | "vehicle"
  | "spacecraft"
  | "celestial"
  | "custom";

export type VideoPose =
  | "idle"
  | "walk"
  | "run"
  | "pounce"
  | "swipe"
  | "dodge"
  | "jump"
  | "spin"
  | "recoil"
  | "celebrate";

export type VideoEnvironment =
  | "moonlit_alley"
  | "dojo_arena"
  | "outdoor_park"
  | "neon_city"
  | "deep_space"
  | "studio_stage";

export type VideoCameraStyle =
  | "orbit"
  | "tracking"
  | "dramatic_pan"
  | "action_cuts";

export interface VideoActorKeyframe {
  t: number; // 0.0 to 8.0 seconds
  position: [number, number, number];
  rotationY: number; // radians
  pose: VideoPose;
  scale?: number;
}

export interface VideoCustomPart {
  shape: "box" | "sphere" | "cylinder" | "cone" | "torus" | "capsule";
  position: [number, number, number];
  rotation?: [number, number, number];
  scale: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
}

export interface VideoActorSpec {
  id: string;
  label: string;
  archetype: VideoArchetype;
  speciesOrVariant?: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  scale?: number;
  customParts?: VideoCustomPart[];
  keyframes: VideoActorKeyframe[];
}

export interface VideoPropSpec {
  id: string;
  kind: "crate" | "pillar" | "tree" | "rock" | "fence" | "lamp" | "ring" | "asteroid";
  position: [number, number, number];
  scale?: number;
  color?: string;
}

export interface VideoImpactFx {
  t: number;
  position: [number, number, number];
  color: string;
  kind: "sparks" | "shockwave" | "dust";
}

export interface VideoSceneSpec {
  title: string;
  summary: string;
  durationSec: number;
  environment: VideoEnvironment;
  skyColor: string;
  groundColor: string;
  keyLightColor: string;
  cameraStyle: VideoCameraStyle;
  cameraDistance: number;
  cameraHeight: number;
  actors: VideoActorSpec[];
  props: VideoPropSpec[];
  effects: VideoImpactFx[];
}

export type VideoGenerationMode =
  | "cinematic_ai"
  | "storyboard"
  | "image_to_video"
  | "three_3d"
  | "template_motion"
  | "code_walkthrough";

export type CinematicVideoAspectRatio = "16:9" | "9:16" | "1:1";
export type CinematicVideoDuration = 6 | 10 | 15;
export type CinematicVideoQuality = "720p24" | "1080p30";
export type CinematicCameraMove =
  | "push_in"
  | "dolly_out"
  | "pan_left"
  | "pan_right"
  | "crane_up"
  | "drift";
export type CinematicTransitionType = "crossfade" | "dip_black" | "zoom_blur";
export type CinematicAtmosphereType =
  | "none"
  | "mist"
  | "rain"
  | "embers"
  | "dust"
  | "sunbeams";
export type CinematicAudioMood =
  | "mountain_wind"
  | "soft_rain"
  | "night_city"
  | "ocean_waves"
  | "golden_pad"
  | "forest_breeze"
  | "silence";
export type CinematicSfxType = "whoosh" | "swell" | "soft_chime" | "thunder_soft";

export interface CinematicVideoOptions {
  aspectRatio: CinematicVideoAspectRatio;
  durationSec: CinematicVideoDuration;
  quality: CinematicVideoQuality;
  audioEnabled: boolean;
}

export interface CinematicVisualBible {
  styleLock: string;
  subjectAnchor: string;
  lightingMood: string;
  colorGrade: "warm_cinema" | "moonlit_teal" | "neon_dusk" | "golden_hour" | "natural_film";
}

export interface CinematicVideoAudioCue {
  tSec: number;
  type: CinematicSfxType;
  intensity: number; // 0.1 to 1.0
}

export interface CinematicVideoAudioPlan {
  enabled: boolean;
  mood: CinematicAudioMood;
  volume: number; // 0 to 1
  cues: CinematicVideoAudioCue[];
}

export interface CinematicVideoBeat {
  id: string;
  index: number;
  tStart: number;
  tEnd: number;
  title: string;
  prompt: string;
  caption?: string;
  cameraMove: CinematicCameraMove;
  transition: CinematicTransitionType;
  atmosphere: CinematicAtmosphereType;
  imageDataUrl?: string;
  mimeType?: string;
  seed?: number;
  sourceEngine?: string;
  status: "ready" | "error";
  errorMessage?: string;
  isStartingFrame?: boolean;
}

export interface CinematicVideoSpec {
  title: string;
  summary: string;
  aspectRatio: CinematicVideoAspectRatio;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  quality: CinematicVideoQuality;
  captionsEnabled: boolean;
  startingImageUsed: boolean;
  visualBible: CinematicVisualBible;
  audioPlan: CinematicVideoAudioPlan;
  beats: CinematicVideoBeat[];
}

export type TemplateVideoLayout =
  | "product_launch"
  | "kinetic_stats"
  | "explainer_slides"
  | "data_chart";

export interface TemplateVideoMetric {
  label: string;
  value: number;
  unit?: string;
  displayValue: string;
  color?: string;
}

export interface TemplateVideoSlide {
  kicker: string;
  heading: string;
  body: string;
  highlight?: string;
}

export interface TemplateVideoSpec {
  title: string;
  summary: string;
  durationSec: number;
  layout: TemplateVideoLayout;
  variables: {
    headline: string;
    subtitle: string;
    badgeText: string;
    footerText: string;
    primaryColor: string;
    accentColor: string;
    backgroundColor: string;
    fps: number;
  };
  slides: TemplateVideoSlide[];
  metrics: TemplateVideoMetric[];
  programmaticCode: string;
}

export interface CodeWalkthroughStep {
  tStart: number;
  tEnd: number;
  highlightLines: [number, number];
  caption: string;
  terminalOutput?: string;
}

export interface CodeWalkthroughSpec {
  title: string;
  summary: string;
  durationSec: number;
  filename: string;
  language: string;
  theme: "midnight" | "nord" | "sunset" | "monokai";
  accentColor: string;
  code: string;
  steps: CodeWalkthroughStep[];
  programmaticCode: string;
}

export type VideoAtmosphereFx =
  | "sparks"
  | "embers"
  | "rain"
  | "dust"
  | "snow"
  | "petals"
  | "stars"
  | "none";

export type StoryboardTransition = "crossfade" | "whip_pan" | "zoom_burst" | "fade";

export type StoryboardCameraMotion =
  | "zoom_in"
  | "zoom_out"
  | "pan_left"
  | "pan_right"
  | "dutch_push"
  | "impact_shake";

export interface StoryboardBeat {
  id: string;
  tStart: number;
  tEnd: number;
  caption?: string;
  cameraMotion: StoryboardCameraMotion;
  transition: StoryboardTransition;
  shakeAt?: number;
  bgMove?: [number, number];
  midMove?: [number, number];
  subjectMove?: [number, number];
  subjectScale?: [number, number];
  backgroundSvg: string;
  midgroundSvg: string;
  subjectSvg: string;
  fxSvg?: string;
}

export interface VideoStoryboardSpec {
  title: string;
  summary: string;
  durationSec: number;
  atmosphere: VideoAtmosphereFx;
  colorGrade: "warm_cinema" | "moonlit_teal" | "neon_dusk" | "golden_hour" | "vivid_anime";
  beats: StoryboardBeat[];
  programmaticCode?: string;
}

export interface ImageMotionKeyframe {
  t: number;
  zoom: number;
  panX: number;
  panY: number;
  tiltDeg: number;
  exposure: number;
}

export interface ImageMotionSpec {
  title: string;
  summary: string;
  durationSec: number;
  sourceImageUrl?: string;
  sourceImageId?: string;
  focalPoint: [number, number];
  atmosphere: VideoAtmosphereFx;
  colorGrade: "warm_cinema" | "moonlit_teal" | "neon_dusk" | "golden_hour" | "vivid_anime";
  lightingSweep: boolean;
  captions: Array<{ tStart: number; tEnd: number; text: string }>;
  keyframes: ImageMotionKeyframe[];
}

export interface MessageVideoGeneration {
  id: string;
  prompt: string;
  title: string;
  durationSec: number;
  engineMode?: VideoGenerationMode;
  sceneSpec?: VideoSceneSpec;
  blenderScript?: string;
  storyboardSpec?: VideoStoryboardSpec;
  imageMotionSpec?: ImageMotionSpec;
  templateSpec?: TemplateVideoSpec;
  codeWalkthroughSpec?: CodeWalkthroughSpec;
  cinematicSpec?: CinematicVideoSpec;
  status?: "pending" | "rendering" | "ready" | "error";
  progressPct?: number;
  videoUrl?: string;
  mimeType?: string;
  errorMessage?: string;
}

export type ImageGenerationAspectRatio = "1:1" | "16:9" | "4:3" | "3:4";

export type ImageParticleStyle = "stars" | "dust" | "embers" | "bokeh" | "rain" | "none";

export type ImageRenderKind = "code_card" | "diagram_chart" | "html_card" | "svg_art";

export type ImageFormatHint = "auto" | ImageRenderKind;

export type ImageQualityTier = "standard" | "high" | "hd";

export type ImageEnginePreference = "auto" | "neural" | "code";

export type ImageSourceEngine = "flux-hf" | "flux-free" | "ai-horde" | "cf-sdxl" | "cc-photo" | "code-studio";

export interface ImageGenerationOptions {
  aspectRatio: ImageGenerationAspectRatio;
  quality: ImageQualityTier;
  transparent: boolean;
  enginePreference: ImageEnginePreference;
  seed?: number;
}

export interface NeuralImageSpec {
  enhancedPrompt: string;
  negativePrompt: string;
  layoutPlan: string;
  backdropHint?: string;
  quality: ImageQualityTier;
  transparentRequested: boolean;
  transparentApplied?: boolean;
  seed: number;
  sourceEngine: Exclude<ImageSourceEngine, "code-studio">;
  bgTolerance?: number;
  bgDespill?: boolean;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  generationMs?: number;
}

export type VideoFormatHint =
  | "auto"
  | "cinematic_ai"
  | "code_walkthrough"
  | "template_motion"
  | "storyboard";

export type CodeCardTheme = "sunset" | "midnight" | "ocean" | "forest" | "mono";

export interface CodeCardConfig {
  code: string;
  language: string;
  filename: string;
  theme: CodeCardTheme;
  showLineNumbers: boolean;
  fontSize: number;
  padding: number;
}

export type DiagramChartKind = "flowchart" | "bar" | "line" | "donut";

export interface DiagramNode {
  id: string;
  label: string;
  shape?: "rect" | "rounded" | "diamond" | "circle";
  tier?: number;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
}

export interface DiagramChartSeriesPoint {
  label: string;
  value: number;
  color?: string;
}

export interface DiagramChartConfig {
  kind: DiagramChartKind;
  direction: "TD" | "LR";
  title: string;
  subtitle?: string;
  mermaidSource?: string;
  nodes?: DiagramNode[];
  edges?: DiagramEdge[];
  dataPoints?: DiagramChartSeriesPoint[];
  unit?: string;
  palette: [string, string, string, string];
}

export interface HtmlCardFeatureItem {
  label: string;
  value: string;
}

export interface HtmlCardConfig {
  htmlCode: string;
  heading: string;
  subheading: string;
  eyebrow?: string;
  ctaText?: string;
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  items: HtmlCardFeatureItem[];
}

export interface ImageCanvasEffects {
  ambientGlow: boolean;
  glowColor: string;
  particles: ImageParticleStyle;
  gridOverlay: boolean;
  lightRays: boolean;
  grainStrength: number; // 0 to 0.12
  vignetteStrength: number; // 0 to 0.65
  palette: [string, string, string];
}

export interface ImageGenerationSpec {
  title: string;
  summary: string;
  renderKind?: ImageRenderKind;
  aspectRatio: ImageGenerationAspectRatio;
  width: number;
  height: number;
  backgroundColor: string;
  svgCode: string;
  canvasEffects: ImageCanvasEffects;
  sourceCodePreview: string;
  codeCard?: CodeCardConfig;
  diagramChart?: DiagramChartConfig;
  htmlCard?: HtmlCardConfig;
}

export interface MessageImageGeneration {
  id: string;
  prompt: string;
  title: string;
  engineType?: "neural" | "code";
  spec: ImageGenerationSpec;
  neuralSpec?: NeuralImageSpec;
  status?: "pending" | "rendering" | "ready" | "error";
  generationStage?: string;
  originalDataUrl?: string;
  renderedDataUrl?: string;
  mimeType?: string;
  errorMessage?: string;
}

export interface LibraryImageItem {
  id: string;
  name: string;
  size: string;
  url: string;
  createdAt: string;
  sessionId?: string;
}

export interface LibraryVideoItem {
  id: string;
  title: string;
  prompt: string;
  durationSec: number;
  engineMode?: VideoGenerationMode;
  sceneSpec?: VideoSceneSpec;
  blenderScript?: string;
  storyboardSpec?: VideoStoryboardSpec;
  imageMotionSpec?: ImageMotionSpec;
  templateSpec?: TemplateVideoSpec;
  codeWalkthroughSpec?: CodeWalkthroughSpec;
  cinematicSpec?: CinematicVideoSpec;
  mimeType?: string;
  createdAt: string;
  sessionId?: string;
}

export interface MediaLibraryState {
  images: LibraryImageItem[];
  videos: LibraryVideoItem[];
  studyPacks?: StudyPack[];
  reelProjects?: ReelProject[];
  deletedImageIds: string[];
  deletedVideoIds: string[];
  deletedStudyIds?: string[];
  deletedReelIds?: string[];
}

export interface SpaceKnowledgeDoc {
  id: string;
  title: string;
  type: string; // "note" | "txt" | "md" | "csv" | "json" | "pdf" | "code"
  size: string;
  content: string;
  enabled: boolean;
  pinned?: boolean;
  pageCount?: number;
  createdAt: string;
}

export interface ProjectSpace {
  id: string;
  name: string;
  description?: string;
  instructions: string;
  defaultMode: ChatSession["mode"];
  knowledgeDocs: SpaceKnowledgeDoc[];
  createdAt: string;
  updatedAt: string;
}

export interface SpaceContextPayload {
  id?: string;
  name: string;
  instructions?: string;
  knowledgeDocs?: Array<{
    title: string;
    type?: string;
    content: string;
  }>;
}

export interface SlashPromptItem {
  id: string;
  command: string; // lowercase slug without leading slash
  title: string;
  description: string;
  template: string;
  category: "coding" | "writing" | "study" | "analysis" | "custom";
  isBuiltIn?: boolean;
  updatedAt?: string;
}

export interface SelectionQuote {
  text: string;
  messageId: string;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
  isPinned: boolean;
  pinOrder?: number | null;
  mode: "general" | "research" | "study" | "factcheck" | "writing" | "quiz" | "video" | "image" | "coach" | "reels" | "builder" | "agent" | "pdf";
  spaceId?: string;
  forkedFromSessionId?: string;
  forkedFromTitle?: string;
  compactedFromSessionId?: string;
  compactedFromTitle?: string;
  selectedEngineId?: NexaEngineId; // custom force engine override if any, defaults to smart routing
  preferredProvider?: AIProviderPreference; // internal routing preference
  userId?: string;
  userEmail?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  autoDeleteAt?: string;
  isShared?: boolean;
  isArchived?: boolean;
  isFavorite?: boolean;
}

export interface GamificationState {
  points: number;
  unlockedBadges: string[];
  stats: {
    chatsCompleted: number;
    enginesUsed: string[];
    deepResearchCompleted: number;
    studyCompleted: number;
    quizzesTaken: number;
    perfectQuizzes: number;
    factChecksCompleted: number;
  };
}

export interface UserProfile {
  id?: string;
  uid?: string;
  email: string;
  fullName: string;
  isGuest: boolean;
  avatarUrl?: string;
  avatarStoragePath?: string;
  isPremium?: boolean;
  plan?: string;
  preferences?: {
    primaryLanguage: string;
    rememberPersonalization: boolean;
    personalizationContext: string;
  };
  gamification?: GamificationState;
}

export interface SearchHistoryItem {
  id: string;
  query: string;
  timestamp: string;
  count?: number;
}

export interface AppSettings {
  theme: "light" | "dark";
  language: string;
  personalizationActive: boolean;
  personalizationNotes: string;
  privacySaveHistory: boolean;
  privacyOptOutTraining?: boolean;
  turboMode?: boolean;
  isAdminVerified?: boolean;
  soundEffectsActive?: boolean;
  defaultAiMode?: "general" | "research" | "study" | "factcheck" | "writing" | "quiz" | "video" | "image" | "coach" | "reels" | "builder" | "agent" | "pdf";
  voiceSetting?: string;
  voiceAutoSend?: boolean;
  voiceAutoPlay?: boolean;
  voiceSpeed?: number;
  voiceLanguage?: string;
  renderingSpeed?: "slow" | "normal" | "fast" | "turbo" | "instant";
  showFollowUps?: boolean;
  backgroundAlerts?: boolean;
  autoMemoryEnabled?: boolean;
}

export interface AdminMetrics {
  activeUsersCount: number;
  totalChatsCount: number;
  totalQueriesToday: number;
  averageResponseTimeMs: number;
  engineRoutingStats: {
    core: number;
    reasoning: number;
    vision: number;
    language: number;
    learning: number;
  };
  serverLoadPct: number;
  memoryUsageMb: number;
  feedbackSubmissions: Array<{
    id: string;
    userEmail: string;
    rating: number; // 1-5
    comment: string;
    timestamp: string;
  }>;
  recentErrors: Array<{
    id: string;
    message: string;
    engine: string;
    timestamp: string;
    severity: "low" | "medium" | "high";
  }>;
}

export interface NexaFeedback {
  id: string;
  userEmail?: string | null;
  userName?: string | null;
  email: string | null;
  feedbackType: "bug" | "feature" | "improvement" | "general" | "other" | string;
  message: string;
  screenshotUrl?: string | null;
  browser?: string;
  deviceType?: string;
  operatingSystem?: string;
  status: "pending" | "reviewed" | "resolved";
  timestamp: string;
}

export type CanvasLanguage =
  | "html"
  | "react"
  | "svg"
  | "mermaid"
  | "javascript"
  | "css"
  | "markdown"
  | "sheet"
  | "slides"
  | "doc"
  | "whiteboard"
  | "notebook";

export interface CanvasArtifact {
  id: string;
  sessionId: string;
  messageId: string;
  blockIndex: number;
  version: number;
  title: string;
  language: CanvasLanguage;
  rawLanguage: string;
  originalCode: string;
  code: string;
  createdAt: string;
  serverWorkspaceId?: string;
}

export type MemoryCategory = "profile" | "stack" | "preference" | "goals" | "rule";

export interface UserMemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  source?: "manual" | "chat" | "auto" | "merged";
  status?: "active" | "pending_review";
  confidence?: number;
  previousContent?: string;
  reason?: string;
}

// ---------------------------------------------------------------------------
// WORKSPACES: Sheets, Slides, Docs, Whiteboard, Notebook
// ---------------------------------------------------------------------------

export interface SheetTab {
  name: string;
  rows: string[][];
}

export interface SheetWorkbookData {
  title?: string;
  activeSheetIndex: number;
  sheets: SheetTab[];
}

export interface SlideItem {
  id: string;
  layout: "title" | "content" | "two-column" | "quote";
  title: string;
  subtitle?: string;
  bullets: string[];
  notes: string;
}

export interface SlideDeckData {
  deckTitle: string;
  theme: "paper" | "charcoal" | "slate" | "sand";
  slides: SlideItem[];
}

export interface DocEditorData {
  title: string;
  html: string;
  markdown: string;
}

export interface WhiteboardNode {
  id: string;
  type: "sticky" | "rect" | "diamond" | "text";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
}

export interface WhiteboardEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface WhiteboardPath {
  id: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

export interface WhiteboardData {
  title: string;
  nodes: WhiteboardNode[];
  edges: WhiteboardEdge[];
  paths: WhiteboardPath[];
}

export interface NotebookOutput {
  type: "text" | "error" | "html";
  content: string;
}

export interface NotebookCell {
  id: string;
  type: "markdown" | "code";
  language: string;
  source: string;
  outputs: NotebookOutput[];
}

export interface NotebookData {
  notebookTitle: string;
  kernel: string;
  cells: NotebookCell[];
}

export type WorkspaceCanvasKind = "sheet" | "slides" | "doc" | "whiteboard" | "notebook";

export interface SavedWorkspaceItem {
  id: string;
  sessionId?: string;
  kind: WorkspaceCanvasKind;
  title: string;
  payload: Record<string, any>;
  spaceId?: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// AUTOMATION: Scheduled Tasks, Cowork Jobs & Semantic RAG
// ---------------------------------------------------------------------------

export interface ScheduledTaskRun {
  id: string;
  jobId: string;
  startedAt: string;
  finishedAt?: string;
  status: "running" | "completed" | "failed";
  summary: string;
  error?: string;
}

export interface ScheduledTaskItem {
  id: string;
  title: string;
  prompt: string;
  cadence: "once" | "interval" | "daily" | "weekly";
  intervalHours?: number;
  dailyTime?: string;
  weeklyDay?: number;
  useWebSearch: boolean;
  spaceId?: string | null;
  outputTarget: "report" | "doc" | "sheet" | "slides";
  status: "active" | "paused";
  nextRunAt: string | null;
  lastRunAt: string | null;
  runHistory: ScheduledTaskRun[];
  createdAt: string;
  updatedAt: string;
}

export interface CoworkJobStep {
  label: string;
  state: "pending" | "active" | "done" | "error";
  detail?: string;
}

export interface CoworkJobItem {
  id: string;
  title: string;
  prompt: string;
  outputTarget: "report" | "doc" | "sheet" | "slides";
  useWebSearch: boolean;
  spaceId?: string | null;
  sourceTaskId?: string | null;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  steps: CoworkJobStep[];
  resultMarkdown: string;
  sources: Array<{ title: string; uri: string; siteName?: string }>;
  error?: string;
  isRead: boolean;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface RagDocumentItem {
  id: string;
  spaceId: string | null;
  title: string;
  fileType: string;
  sizeBytes: number;
  chunkCount: number;
  pageOrUnitCount: number;
  status: "indexed" | "error";
  createdAt: string;
}

export interface RagSearchMatchItem {
  chunkId: string;
  docId: string;
  docTitle: string;
  citationLabel: string;
  snippet: string;
  score: number;
  matchType: "hybrid" | "semantic" | "lexical";
}

export interface SmartToolbarPrefs {
  autoTldr: boolean;
  compareTable: boolean;
  visualAnswer: boolean;
}

// Daily AI Study & Exam Coach
export type StudyExamPreset =
  | "Boards"
  | "JEE / NEET"
  | "UPSC"
  | "College"
  | "Interview"
  | "Custom";

export type FlashcardRating = "again" | "good" | "easy";

export interface StudyGoalProfile {
  examName: string;
  examPreset: StudyExamPreset;
  targetDate: string; // YYYY-MM-DD
  dailyCardGoal: number;
  currentStreak: number;
  bestStreak: number;
  lastStudyDate: string; // YYYY-MM-DD or ""
  cardsReviewedToday: number;
}

export interface StudyCoachOptions {
  examPreset: StudyExamPreset;
  difficulty: "easy" | "medium" | "hard";
  language: "english" | "hinglish";
  cardCount: number;
}

export interface StudyChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface StudyFlashcard {
  id: string;
  front: string;
  back: string;
  hint?: string;
  tag: string;
  intervalDays: number;
  easeFactor: number;
  nextReviewAt: string; // ISO date string
  lastRating?: FlashcardRating;
  reps: number;
}

export interface StudyDrillQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  tag: string;
}

export interface StudyPack {
  id: string;
  title: string;
  topic: string;
  examTag: string;
  language: "english" | "hinglish";
  difficulty: "easy" | "medium" | "hard";
  summary: string;
  keyTakeaways: string[];
  mnemonics: string[];
  checklist: StudyChecklistItem[];
  flashcards: StudyFlashcard[];
  drillQuestions: StudyDrillQuestion[];
  createdAt: string;
  updatedAt?: string;
  sessionId?: string;
}

// Reel & Video Script Editor Studio
export type ReelPlatform = "Instagram Reel" | "YouTube Short" | "LinkedIn Clip";
export type ReelDurationSec = 15 | 30 | 60;
export type ReelTone = "Energetic" | "Storytelling" | "Educational" | "Desi Relatable";

export interface ReelStudioOptions {
  platform: ReelPlatform;
  durationSec: ReelDurationSec;
  tone: ReelTone;
  language: "english" | "hinglish";
}

export interface ReelHookVariant {
  id: string;
  label: "A" | "B" | "C";
  angle: string;
  text: string;
}

export interface ReelSceneBeat {
  id: string;
  startSec: number;
  endSec: number;
  voiceover: string;
  onScreenText: string;
  visualDirection: string;
  audioCue: string;
}

export interface ReelProject {
  id: string;
  title: string;
  topic: string;
  platform: ReelPlatform;
  durationSec: ReelDurationSec;
  tone: ReelTone;
  language: "english" | "hinglish";
  hooks: ReelHookVariant[];
  selectedHookId: string;
  scenes: ReelSceneBeat[];
  postCaption: string;
  hashtags: string[];
  ctaLine: string;
  createdAt: string;
  updatedAt: string;
  sessionId?: string;
}

export type PersonaTone =
  | "balanced"
  | "tutor"
  | "concise"
  | "strict"
  | "friendly"
  | "executive";

export type PersonaReasoningDefault = "auto" | "fast" | "balanced" | "deep";

export type PersonaAccent = "terracotta" | "navy" | "forest" | "amber" | "slate";

export interface CustomPersonaItem {
  id: string;
  name: string;
  description: string;
  instructions: string;
  tone: PersonaTone;
  languageHint: "auto" | "en-IN" | "hi-IN" | "en-US";
  defaultReasoning: PersonaReasoningDefault;
  attachedDocIds: string[];
  starterPrompts: string[];
  accent: PersonaAccent;
  createdAt: string;
  updatedAt: string;
}

export interface CouncilDebaterRef {
  id: string;
  name: string;
  tone: PersonaTone;
  accent: PersonaAccent;
  roleSummary: string;
  source: "custom" | "builtin";
}

export interface CouncilTurn {
  debaterId: string;
  speaker: string;
  stance: string;
  points: string[];
  target?: string;
}

export interface CouncilTradeOffRow {
  criterion: string;
  scores: Record<string, string>;
}

export interface CouncilVerdict {
  headline: string;
  recommendation: string;
  why: string[];
  biggestRisk: string;
  nextStep: string;
  tradeOffs: CouncilTradeOffRow[];
}

export interface CouncilDebateItem {
  id: string;
  question: string;
  context: string;
  language: "en-IN" | "hi-IN" | "en-US";
  debaters: CouncilDebaterRef[];
  round1: CouncilTurn[];
  round2: CouncilTurn[];
  verdict: CouncilVerdict;
  createdAt: string;
}

export type WeakSpotSource = "flashcard" | "mcq" | "manual";

export interface WeakSpotItem {
  id: string;
  topicKey: string;
  label: string;
  docId?: string | null;
  docTitle?: string | null;
  source: WeakSpotSource;
  missCount: number;
  resolved: boolean;
  lastQuestion: string;
  lastAnswerHint: string;
  lastMissedAt: string;
  createdAt: string;
}

export interface VoiceStudioActionItem {
  id: string;
  text: string;
  done: boolean;
}

export interface VoiceStudioCaptureItem {
  id: string;
  rawText: string;
  language: "hi-IN" | "en-IN" | "en-US";
  tone: "professional" | "friendly" | "direct";
  audience: string;
  email: {
    subject: string;
    body: string;
  };
  notes: {
    title: string;
    summary: string;
    bullets: string[];
    decisions: string[];
  };
  actionItems: VoiceStudioActionItem[];
  createdAt: string;
}


