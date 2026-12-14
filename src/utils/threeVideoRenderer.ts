/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import type {
  VideoActorKeyframe,
  VideoActorSpec,
  VideoCustomPart,
  VideoEnvironment,
  VideoImpactFx,
  VideoPose,
  VideoPropSpec,
  VideoSceneSpec,
} from "../types";

export interface ThreeVideoRenderOptions {
  sceneSpec: VideoSceneSpec;
  onProgress?: (progressPct: number, elapsedSec: number) => void;
  onCanvasMount?: (canvas: HTMLCanvasElement) => void;
  signal?: AbortSignal;
}

export interface ThreeVideoRenderResult {
  videoUrl: string;
  mimeType: string;
  durationSec: number;
}

interface JointedLimb {
  upper: THREE.Group;
  lower: THREE.Group;
}

interface RiggedActor {
  spec: VideoActorSpec;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  frontTorso?: THREE.Object3D;
  hipTorso?: THREE.Object3D;
  headGroup?: THREE.Group;
  earL?: THREE.Object3D;
  earR?: THREE.Object3D;
  limbFL?: JointedLimb;
  limbFR?: JointedLimb;
  limbBL?: JointedLimb;
  limbBR?: JointedLimb;
  tailSegments?: THREE.Object3D[];
  wheels?: THREE.Object3D[];
  thrusters?: THREE.Mesh[];
  orbitMoon?: THREE.Object3D;
  shadowDisc?: THREE.Mesh;
}

interface ActiveBurst {
  fx: VideoImpactFx;
  group: THREE.Group;
  flashCore?: THREE.Mesh;
  ring?: THREE.Mesh;
  particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; spin: number }>;
}

// Pre-allocated math helpers (Zero GC inside frame render loop)
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _sampledPos = new THREE.Vector3();
const _focusCenter = new THREE.Vector3();
const _smoothedFocus = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    if (!debugInfo) return false;
    const rendererStr = String(
      gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || ""
    );
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function pickSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4;codecs=avc1",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

async function findSupportedH264Config(
  width: number,
  height: number,
  fps: number
): Promise<VideoEncoderConfig | null> {
  if (
    typeof VideoEncoder === "undefined" ||
    typeof VideoFrame === "undefined" ||
    typeof VideoEncoder.isConfigSupported !== "function"
  ) {
    return null;
  }

  // AVC Level 3.1 (1f) cleanly supports 1280x720@30fps; Level 4.0 (28) as backup
  const codecs = [
    "avc1.4d001f",
    "avc1.64001f",
    "avc1.42001f",
    "avc1.640028",
    "avc1.42E01E",
  ];

  for (const codec of codecs) {
    const candidate: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: 4_500_000,
      framerate: fps,
      latencyMode: "quality",
      avc: { format: "avc" },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(candidate);
      if (support?.supported) {
        return support.config || candidate;
      }
    } catch {
      // try next profile
    }
  }
  return null;
}

function waitPaintOrTick(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(finish, 40);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        clearTimeout(timer);
        finish();
      });
    }
  });
}

function createProceduralSkyTexture(
  env: VideoEnvironment,
  skyHex: string
): { texture: THREE.CanvasTexture; horizonHex: string } {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;

  let zenith = skyHex;
  let mid = "#172554";
  let horizon = "#334155";

  if (env === "moonlit_alley") {
    zenith = "#060a17";
    mid = "#13203d";
    horizon = "#273a5e";
  } else if (env === "dojo_arena") {
    zenith = "#120d1d";
    mid = "#2c1d34";
    horizon = "#6b372c";
  } else if (env === "neon_city") {
    zenith = "#050914";
    mid = "#0f1c38";
    horizon = "#1e3a5f";
  } else if (env === "outdoor_park") {
    zenith = "#0f2c59";
    mid = "#2b5876";
    horizon = "#9fb8c7";
  } else if (env === "deep_space") {
    zenith = "#02040a";
    mid = "#070e21";
    horizon = "#0e172a";
  } else {
    zenith = "#0b1120";
    mid = "#152038";
    horizon = "#263450";
  }

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, zenith);
  grad.addColorStop(0.55, mid);
  grad.addColorStop(0.82, horizon);
  grad.addColorStop(1.0, zenith);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  // Subtle stars in upper hemisphere for night/space environments
  if (env !== "outdoor_park") {
    const starTotal = env === "deep_space" ? 360 : 140;
    for (let i = 0; i < starTotal; i++) {
      const sx = ((i * 397) % 1019) + 2;
      const sy = ((i * 193) % 240) + 8;
      const alpha = 0.25 + ((i * 17) % 70) / 100;
      const r = i % 9 === 0 ? 1.8 : 0.9;
      ctx.fillStyle = `rgba(241, 245, 249, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Atmospheric moon / sunset / nebula accent
  if (env === "moonlit_alley") {
    const mx = 740;
    const my = 148;
    const halo = ctx.createRadialGradient(mx, my, 18, mx, my, 130);
    halo.addColorStop(0, "rgba(226, 232, 240, 0.95)");
    halo.addColorStop(0.25, "rgba(191, 219, 254, 0.45)");
    halo.addColorStop(1, "rgba(191, 219, 254, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mx, my, 130, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(mx, my, 24, 0, Math.PI * 2);
    ctx.fill();
  } else if (env === "dojo_arena") {
    const sx = 512;
    const sy = 240;
    const halo = ctx.createRadialGradient(sx, sy, 20, sx, sy, 180);
    halo.addColorStop(0, "rgba(251, 146, 60, 0.65)");
    halo.addColorStop(0.45, "rgba(201, 106, 61, 0.24)");
    halo.addColorStop(1, "rgba(201, 106, 61, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(sx, sy, 180, 0, Math.PI * 2);
    ctx.fill();
  } else if (env === "deep_space") {
    const neb = ctx.createRadialGradient(420, 190, 20, 420, 190, 240);
    neb.addColorStop(0, "rgba(56, 189, 248, 0.22)");
    neb.addColorStop(0.5, "rgba(201, 106, 61, 0.12)");
    neb.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = neb;
    ctx.fillRect(0, 0, 1024, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { texture: tex, horizonHex: horizon };
}

function createProceduralGroundTexture(
  env: VideoEnvironment,
  groundHex: string,
  anisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = groundHex;
  ctx.fillRect(0, 0, 1024, 1024);

  if (env === "moonlit_alley") {
    // Rich weathered cobblestone street
    const rows = 12;
    const cols = 12;
    const rw = 1024 / cols;
    const rh = 1024 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (rw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const hash = (r * 31 + c * 17) & 15;
        ctx.fillStyle =
          hash < 5
            ? "rgba(255, 255, 255, 0.05)"
            : hash < 10
            ? "rgba(15, 23, 42, 0.18)"
            : "rgba(148, 163, 184, 0.04)";
        ctx.beginPath();
        ctx.roundRect(c * rw + offset + 3, r * rh + 3, rw - 6, rh - 6, 8);
        ctx.fill();
        ctx.strokeStyle = "rgba(8, 13, 26, 0.55)";
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
  } else if (env === "dojo_arena") {
    // Wood plank grain & circular combat ring
    ctx.strokeStyle = "rgba(92, 58, 30, 0.35)";
    ctx.lineWidth = 2;
    for (let y = 0; y <= 1024; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1024, y);
      ctx.stroke();
    }
    for (let x = 0; x <= 1024; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 1024);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(201, 106, 61, 0.55)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(512, 512, 370, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 237, 213, 0.25)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(512, 512, 345, 0, Math.PI * 2);
    ctx.stroke();
  } else if (env === "neon_city") {
    // Sleek dark asphalt with glowing lane lines
    for (let i = 0; i < 1600; i++) {
      const px = (i * 197) % 1024;
      const py = (i * 113) % 1024;
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.08)";
      ctx.fillRect(px, py, 3, 3);
    }
    ctx.strokeStyle = "rgba(56, 189, 248, 0.32)";
    ctx.lineWidth = 3;
    for (let i = 0; i <= 1024; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 1024);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(1024, i);
      ctx.stroke();
    }
  } else if (env === "outdoor_park") {
    for (let i = 0; i < 1500; i++) {
      const x = (i * 137) % 1024;
      const y = (i * 79) % 1024;
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.09)";
      ctx.fillRect(x, y, 4, 10);
    }
  } else {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 1024; i += 128) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 1024);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(1024, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(env === "dojo_arena" ? 1 : 7, env === "dojo_arena" ? 1 : 7);
  tex.anisotropy = anisotropy;
  return tex;
}

function createPlanetTexture(primary: string, secondary: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, 512, 256);

  for (let y = 0; y < 256; y += 14) {
    ctx.fillStyle = secondary;
    ctx.globalAlpha = 0.14 + Math.sin(y * 0.08) * 0.12;
    ctx.fillRect(0, y, 512, 8 + (y % 6));
  }
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.ellipse(290, 152, 42, 22, 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.6)");
  grad.addColorStop(0.55, "rgba(0, 0, 0, 0.25)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildQuadrupedRig(spec: VideoActorSpec): RiggedActor {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const variant = (spec.speciesOrVariant || "cat").toLowerCase();
  const isCat =
    variant.includes("cat") ||
    variant.includes("tiger") ||
    variant.includes("lion") ||
    variant.includes("panther") ||
    variant.includes("kitten");
  const isTabbyOrTiger =
    variant.includes("tiger") ||
    variant.includes("tabby") ||
    spec.primaryColor.toLowerCase() === "#d97736";

  const mainMat = new THREE.MeshStandardMaterial({
    color: spec.primaryColor,
    roughness: 0.62,
    metalness: 0.05,
  });
  const bellyMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    roughness: 0.78,
    metalness: 0.02,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 1.05,
    roughness: 0.12,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: "#0b1120",
    roughness: 0.35,
  });
  const pinkNoseMat = new THREE.MeshStandardMaterial({
    color: "#fb7185",
    roughness: 0.35,
  });

  // Two-part spine (front ribcage + muscular haunches) for real spine arching
  const frontTorso = new THREE.Group();
  frontTorso.position.set(0, 0.5, 0.16);
  bodyGroup.add(frontTorso);

  const chestCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 18, 16),
    mainMat
  );
  chestCore.scale.set(0.95, 1.02, 1.32);
  chestCore.castShadow = true;
  chestCore.receiveShadow = true;
  frontTorso.add(chestCore);

  const chestFluff = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 14, 12),
    bellyMat
  );
  chestFluff.scale.set(0.86, 0.94, 0.95);
  chestFluff.position.set(0, -0.05, 0.14);
  chestFluff.castShadow = true;
  frontTorso.add(chestFluff);

  const hipTorso = new THREE.Group();
  hipTorso.position.set(0, 0.48, -0.2);
  bodyGroup.add(hipTorso);

  const hipCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.225, 18, 16),
    mainMat
  );
  hipCore.scale.set(0.92, 0.98, 1.25);
  hipCore.castShadow = true;
  hipCore.receiveShadow = true;
  hipTorso.add(hipCore);

  // Dorsal tabby/tiger stripes
  if (isTabbyOrTiger) {
    [-0.08, 0.08].forEach((sz) => {
      const stripe = new THREE.Mesh(
        new THREE.TorusGeometry(0.215, 0.022, 6, 18, Math.PI * 1.15),
        darkMat
      );
      stripe.position.set(0, 0.01, sz);
      stripe.rotation.z = -Math.PI * 0.075;
      frontTorso.add(stripe);
    });
  }

  // Neck + Sculpted Head Group attached to frontTorso
  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.125, 0.17, 0.24, 14),
    mainMat
  );
  neck.position.set(0, 0.18, 0.18);
  neck.rotation.x = 0.36;
  neck.castShadow = true;
  frontTorso.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.31, 0.28);
  frontTorso.add(headGroup);

  const cranium = new THREE.Mesh(
    new THREE.SphereGeometry(0.225, 20, 16),
    mainMat
  );
  cranium.scale.set(1.08, 0.94, 0.98);
  cranium.castShadow = true;
  headGroup.add(cranium);

  // Sculpted cheek tufts + whisker pads
  [-1, 1].forEach((side) => {
    const cheek = new THREE.Mesh(
      new THREE.ConeGeometry(0.085, 0.14, 6),
      bellyMat
    );
    cheek.position.set(side * 0.19, -0.05, 0.03);
    cheek.rotation.z = -side * 1.25;
    headGroup.add(cheek);

    const whiskerPad = new THREE.Mesh(
      new THREE.SphereGeometry(0.068, 12, 10),
      bellyMat
    );
    whiskerPad.position.set(side * 0.058, -0.055, 0.185);
    headGroup.add(whiskerPad);
  });

  const muzzle = new THREE.Mesh(
    new THREE.SphereGeometry(isCat ? 0.095 : 0.135, 14, 12),
    bellyMat
  );
  muzzle.scale.set(1.05, 0.78, isCat ? 0.92 : 1.35);
  muzzle.position.set(0, -0.045, isCat ? 0.17 : 0.22);
  headGroup.add(muzzle);

  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.036, 0.04, 3),
    isCat ? pinkNoseMat : darkMat
  );
  nose.rotation.x = Math.PI / 2;
  nose.rotation.z = Math.PI;
  nose.position.set(0, -0.015, isCat ? 0.26 : 0.34);
  headGroup.add(nose);

  let earL: THREE.Object3D | undefined;
  let earR: THREE.Object3D | undefined;

  [-1, 1].forEach((side) => {
    const eyeSocket = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 12, 12),
      darkMat
    );
    eyeSocket.position.set(side * 0.098, 0.048, 0.172);
    headGroup.add(eyeSocket);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.043, 12, 12), eyeMat);
    eye.position.set(side * 0.098, 0.048, 0.182);
    headGroup.add(eye);

    const pupil = new THREE.Mesh(
      new THREE.BoxGeometry(0.013, 0.048, 0.022),
      darkMat
    );
    pupil.position.set(side * 0.1, 0.048, 0.216);
    headGroup.add(pupil);

    const earGroup = new THREE.Group();
    earGroup.position.set(side * 0.14, 0.18, 0.02);
    if (isCat) {
      earGroup.rotation.z = -side * 0.28;
      earGroup.rotation.y = side * 0.22;
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.18, 4), mainMat);
      ear.position.y = 0.05;
      ear.castShadow = true;
      earGroup.add(ear);

      const innerEar = new THREE.Mesh(
        new THREE.ConeGeometry(0.044, 0.11, 4),
        pinkNoseMat
      );
      innerEar.position.set(0, 0.045, 0.022);
      earGroup.add(innerEar);
    } else {
      const floppyEar = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.046, 0.13, 4, 8),
        bellyMat
      );
      floppyEar.position.set(side * 0.05, -0.09, 0);
      floppyEar.rotation.z = side * 0.35;
      earGroup.add(floppyEar);
    }
    headGroup.add(earGroup);
    if (side === -1) earL = earGroup;
    else earR = earGroup;
  });

  if (isCat) {
    [-1, 1].forEach((side) => {
      [-0.032, -0.062].forEach((wy) => {
        const whisker = new THREE.Mesh(
          new THREE.CylinderGeometry(0.004, 0.003, 0.22, 6),
          bellyMat
        );
        whisker.rotation.z = Math.PI / 2 + side * (wy * 1.4);
        whisker.position.set(side * 0.185, wy, 0.18);
        headGroup.add(whisker);
      });
    });
  }

  // Two-Segment Articulated Legs (upper + knee/elbow + lower + paw)
  const makeJointedLeg = (x: number, y: number, z: number, parent: THREE.Object3D): JointedLimb => {
    const upper = new THREE.Group();
    upper.position.set(x, y, z);

    const upperMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.064, 0.14, 6, 10),
      mainMat
    );
    upperMesh.position.set(0, -0.1, 0);
    upperMesh.castShadow = true;
    upper.add(upperMesh);

    const lower = new THREE.Group();
    lower.position.set(0, -0.2, 0);
    upper.add(lower);

    const lowerMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.05, 0.13, 6, 10),
      mainMat
    );
    lowerMesh.position.set(0, -0.09, 0);
    lowerMesh.castShadow = true;
    lower.add(lowerMesh);

    const paw = new THREE.Mesh(
      new THREE.SphereGeometry(0.068, 12, 10),
      bellyMat
    );
    paw.scale.set(1.02, 0.62, 1.3);
    paw.position.set(0, -0.18, 0.035);
    paw.castShadow = true;
    lower.add(paw);

    parent.add(upper);
    return { upper, lower };
  };

  const limbFL = makeJointedLeg(-0.155, -0.06, 0.1, frontTorso);
  const limbFR = makeJointedLeg(0.155, -0.06, 0.1, frontTorso);
  const limbBL = makeJointedLeg(-0.165, -0.04, -0.06, hipTorso);
  const limbBR = makeJointedLeg(0.165, -0.04, -0.06, hipTorso);

  // 5-Segment Fluid Articulated Tail
  const tailSegments: THREE.Object3D[] = [];
  let parentObj: THREE.Object3D = hipTorso;
  for (let i = 0; i < 5; i++) {
    const pivot = new THREE.Group();
    if (i === 0) {
      pivot.position.set(0, 0.07, -0.22);
      pivot.rotation.x = -0.68;
    } else {
      pivot.position.set(0, 0.15, 0);
      pivot.rotation.x = 0.22;
    }
    const seg = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.045 - i * 0.005, 0.13, 6, 8),
      i === 4 ? bellyMat : mainMat
    );
    seg.position.set(0, 0.075, 0);
    seg.castShadow = true;
    pivot.add(seg);
    parentObj.add(pivot);
    tailSegments.push(pivot);
    parentObj = pivot;
  }

  return {
    spec,
    root,
    bodyGroup,
    frontTorso,
    hipTorso,
    headGroup,
    earL,
    earR,
    limbFL,
    limbFR,
    limbBL,
    limbBR,
    tailSegments,
  };
}

function buildBipedRig(spec: VideoActorSpec): RiggedActor {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const mainMat = new THREE.MeshStandardMaterial({
    color: spec.primaryColor,
    roughness: 0.42,
    metalness: 0.35,
  });
  const secMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    roughness: 0.58,
    metalness: 0.18,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 1.15,
    roughness: 0.12,
  });

  // Pelvis & Articulated Upper Torso
  const hipTorso = new THREE.Group();
  hipTorso.position.set(0, 0.72, 0);
  bodyGroup.add(hipTorso);

  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.24), secMat);
  pelvis.castShadow = true;
  hipTorso.add(pelvis);

  const frontTorso = new THREE.Group();
  frontTorso.position.set(0, 0.12, 0);
  hipTorso.add(frontTorso);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.28), mainMat);
  torso.position.set(0, 0.24, 0);
  torso.castShadow = true;
  frontTorso.add(torso);

  // Beveled chest plate + shoulder pauldrons
  const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.3, 0.32), secMat);
  chestPlate.position.set(0, 0.28, 0.02);
  chestPlate.castShadow = true;
  frontTorso.add(chestPlate);

  const chestCore = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.05, 16), visorMat);
  chestCore.rotation.x = Math.PI / 2;
  chestCore.position.set(0, 0.29, 0.175);
  frontTorso.add(chestCore);

  [-1, 1].forEach((side) => {
    const pauldron = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), mainMat);
    pauldron.scale.set(1.2, 0.78, 1.05);
    pauldron.position.set(side * 0.31, 0.44, 0);
    pauldron.castShadow = true;
    frontTorso.add(pauldron);
  });

  // Head + Visor + Crest
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.65, 0);
  frontTorso.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.175, 18, 16), mainMat);
  head.castShadow = true;
  headGroup.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.07, 0.09), visorMat);
  visor.position.set(0, 0.02, 0.135);
  headGroup.add(visor);

  const crest = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.24), visorMat);
  crest.position.set(0, 0.17, -0.02);
  headGroup.add(crest);

  // Two-Segment Arms
  const makeJointedArm = (side: number): JointedLimb => {
    const upper = new THREE.Group();
    upper.position.set(side * 0.31, 0.42, 0);
    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.18, 6, 10), secMat);
    upperArm.position.set(0, -0.12, 0);
    upperArm.castShadow = true;
    upper.add(upperArm);

    const lower = new THREE.Group();
    lower.position.set(0, -0.24, 0);
    upper.add(lower);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.18, 6, 10), mainMat);
    forearm.position.set(0, -0.11, 0);
    forearm.castShadow = true;
    lower.add(forearm);

    const fist = new THREE.Mesh(new THREE.SphereGeometry(0.078, 10, 8), visorMat);
    fist.position.set(0, -0.23, 0.02);
    lower.add(fist);

    frontTorso.add(upper);
    return { upper, lower };
  };

  // Two-Segment Legs
  const makeJointedLeg = (side: number): JointedLimb => {
    const upper = new THREE.Group();
    upper.position.set(side * 0.145, -0.05, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.22, 6, 10), secMat);
    thigh.position.set(0, -0.15, 0);
    thigh.castShadow = true;
    upper.add(thigh);

    const lower = new THREE.Group();
    lower.position.set(0, -0.31, 0);
    upper.add(lower);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.22, 6, 10), mainMat);
    shin.position.set(0, -0.15, 0);
    shin.castShadow = true;
    lower.add(shin);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.27), secMat);
    boot.position.set(0, -0.32, 0.05);
    boot.castShadow = true;
    lower.add(boot);

    hipTorso.add(upper);
    return { upper, lower };
  };

  const limbFL = makeJointedArm(-1);
  const limbFR = makeJointedArm(1);
  const limbBL = makeJointedLeg(-1);
  const limbBR = makeJointedLeg(1);

  return {
    spec,
    root,
    bodyGroup,
    frontTorso,
    hipTorso,
    headGroup,
    limbFL,
    limbFR,
    limbBL,
    limbBR,
  };
}

function buildVehicleRig(spec: VideoActorSpec): RiggedActor {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: spec.primaryColor,
    roughness: 0.18,
    metalness: 0.72,
    clearcoat: 0.95,
    clearcoatRoughness: 0.1,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: "#091122",
    roughness: 0.06,
    metalness: 0.35,
    clearcoat: 1.0,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: "#111827", roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    metalness: 0.85,
    roughness: 0.18,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 1.4,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: "#ef4444",
    emissive: "#ef4444",
    emissiveIntensity: 1.4,
  });

  // Extruded aerodynamic sports coupe silhouette
  const profile = new THREE.Shape();
  profile.moveTo(-1.05, 0.18);
  profile.lineTo(1.05, 0.18);
  profile.lineTo(1.08, 0.36);
  profile.lineTo(0.58, 0.52);
  profile.lineTo(0.18, 0.84);
  profile.lineTo(-0.48, 0.84);
  profile.lineTo(-0.98, 0.56);
  profile.lineTo(-1.08, 0.32);
  profile.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(profile, {
    depth: 0.96,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 3,
  });
  bodyGeo.center();
  bodyGeo.rotateY(Math.PI / 2);

  const chassis = new THREE.Mesh(bodyGeo, paintMat);
  chassis.position.set(0, 0.52, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.24, 0.88), glassMat);
  windshield.position.set(0, 0.72, -0.05);
  bodyGroup.add(windshield);

  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.05, 0.22), paintMat);
  spoiler.position.set(0, 0.78, -0.92);
  spoiler.castShadow = true;
  bodyGroup.add(spoiler);

  [-0.36, 0.36].forEach((hx) => {
    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 0.05), glowMat);
    headlight.position.set(hx, 0.38, 1.07);
    bodyGroup.add(headlight);
  });

  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.07, 0.05), tailMat);
  tailBar.position.set(0, 0.44, -1.07);
  bodyGroup.add(tailBar);

  const wheels: THREE.Object3D[] = [];
  const wheelPositions: Array<[number, number]> = [
    [-0.56, 0.65],
    [0.56, 0.65],
    [-0.56, -0.65],
    [0.56, -0.65],
  ];
  wheelPositions.forEach(([wx, wz]) => {
    const wGroup = new THREE.Group();
    wGroup.position.set(wx, 0.24, wz);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.17, 20), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    wGroup.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.18, 12), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    bodyGroup.add(wGroup);
    wheels.push(wGroup);
  });

  return { spec, root, bodyGroup, wheels };
}

function buildSpacecraftRig(spec: VideoActorSpec): RiggedActor {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const hullMat = new THREE.MeshStandardMaterial({
    color: spec.primaryColor,
    metalness: 0.78,
    roughness: 0.24,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    metalness: 0.55,
    roughness: 0.35,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: "#38bdf8",
    metalness: 0.25,
    roughness: 0.06,
    clearcoat: 1.0,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    color: spec.accentColor,
    transparent: true,
    opacity: 0.92,
  });

  const fuselage = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.9, 16), hullMat);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.castShadow = true;
  bodyGroup.add(fuselage);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 14), canopyMat);
  canopy.scale.set(0.84, 0.62, 1.85);
  canopy.position.set(0, 0.19, 0.14);
  bodyGroup.add(canopy);

  // Swept delta wing via ExtrudeGeometry
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0.36);
  wingShape.lineTo(1.12, -0.45);
  wingShape.lineTo(1.12, -0.62);
  wingShape.lineTo(0, -0.42);
  wingShape.lineTo(-1.12, -0.62);
  wingShape.lineTo(-1.12, -0.45);
  wingShape.closePath();

  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.05,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  wingGeo.rotateX(Math.PI / 2);
  const wing = new THREE.Mesh(wingGeo, trimMat);
  wing.position.set(0, 0.02, -0.08);
  wing.castShadow = true;
  bodyGroup.add(wing);

  const dorsalFin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.48), trimMat);
  dorsalFin.position.set(0, 0.22, -0.52);
  bodyGroup.add(dorsalFin);

  const thrusters: THREE.Mesh[] = [];
  [-0.38, 0.38].forEach((tx) => {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.135, 0.6, 14), hullMat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(tx, -0.02, -0.45);
    bodyGroup.add(pod);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.56, 12), flameMat);
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(tx, -0.02, -0.98);
    bodyGroup.add(flame);
    thrusters.push(flame);
  });

  return { spec, root, bodyGroup, thrusters };
}

function buildCelestialRig(spec: VideoActorSpec): RiggedActor {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const planetTex = createPlanetTexture(spec.primaryColor, spec.secondaryColor);
  const planetMat = new THREE.MeshStandardMaterial({
    map: planetTex,
    roughness: 0.68,
    metalness: 0.08,
  });
  const atmoMat = new THREE.MeshBasicMaterial({
    color: spec.accentColor,
    transparent: true,
    opacity: 0.16,
    side: THREE.BackSide,
  });
  const ringMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    roughness: 0.45,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.82,
  });
  const moonMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 0.22,
    roughness: 0.65,
  });

  const planet = new THREE.Mesh(new THREE.SphereGeometry(0.75, 36, 28), planetMat);
  planet.castShadow = true;
  planet.receiveShadow = true;
  bodyGroup.add(planet);

  const atmo = new THREE.Mesh(new THREE.SphereGeometry(0.84, 32, 24), atmoMat);
  bodyGroup.add(atmo);

  const ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.54, 48), ringMat);
  ring.rotation.x = Math.PI / 2.4;
  ring.rotation.y = 0.25;
  bodyGroup.add(ring);

  const orbitMoon = new THREE.Group();
  const moon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 18, 16), moonMat);
  moon.position.set(1.42, 0.26, 0);
  orbitMoon.add(moon);
  bodyGroup.add(orbitMoon);

  return { spec, root, bodyGroup, orbitMoon };
}

function buildCustomRig(spec: VideoActorSpec): RiggedActor {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const parts: VideoCustomPart[] =
    spec.customParts && spec.customParts.length > 0
      ? spec.customParts
      : [
          {
            shape: "capsule",
            position: [0, 0.6, 0],
            scale: [0.6, 0.9, 0.6],
            color: spec.primaryColor,
          },
          {
            shape: "sphere",
            position: [0, 1.25, 0],
            scale: [0.42, 0.42, 0.42],
            color: spec.secondaryColor,
          },
          {
            shape: "torus",
            position: [0, 0.9, 0],
            scale: [0.5, 0.5, 0.5],
            color: spec.accentColor,
            emissive: spec.accentColor,
          },
        ];

  parts.forEach((p) => {
    let geo: THREE.BufferGeometry;
    if (p.shape === "box") geo = new THREE.BoxGeometry(1, 1, 1);
    else if (p.shape === "cylinder") geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
    else if (p.shape === "cone") geo = new THREE.ConeGeometry(0.5, 1, 14);
    else if (p.shape === "torus") geo = new THREE.TorusGeometry(0.5, 0.16, 12, 24);
    else if (p.shape === "capsule") geo = new THREE.CapsuleGeometry(0.4, 0.8, 8, 14);
    else geo = new THREE.SphereGeometry(0.5, 18, 14);

    const mat = new THREE.MeshStandardMaterial({
      color: p.color,
      roughness: p.roughness ?? 0.42,
      metalness: p.metalness ?? 0.2,
      emissive: p.emissive ? p.color : "#000000",
      emissiveIntensity: p.emissive ? 0.75 : 0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(p.position[0], p.position[1], p.position[2]);
    mesh.scale.set(p.scale[0], p.scale[1], p.scale[2]);
    if (p.rotation) {
      mesh.rotation.set(p.rotation[0], p.rotation[1], p.rotation[2]);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bodyGroup.add(mesh);
  });

  return { spec, root, bodyGroup };
}

function buildActorRig(
  spec: VideoActorSpec,
  shadowTex: THREE.CanvasTexture
): RiggedActor {
  let rig: RiggedActor;
  if (spec.archetype === "quadruped") rig = buildQuadrupedRig(spec);
  else if (spec.archetype === "biped") rig = buildBipedRig(spec);
  else if (spec.archetype === "vehicle") rig = buildVehicleRig(spec);
  else if (spec.archetype === "spacecraft") rig = buildSpacecraftRig(spec);
  else if (spec.archetype === "celestial") rig = buildCelestialRig(spec);
  else rig = buildCustomRig(spec);

  rig.root.scale.setScalar(spec.scale || 1);

  if (spec.archetype !== "celestial") {
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    });
    const shadowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(1.45, 1.45),
      shadowMat
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.022;
    rig.shadowDisc = shadowDisc;
  }

  return rig;
}

function buildPropMesh(prop: VideoPropSpec): {
  object: THREE.Object3D;
  light?: THREE.PointLight;
} {
  const group = new THREE.Group();
  const s = prop.scale || 1;
  group.position.set(prop.position[0], prop.position[1], prop.position[2]);
  group.scale.setScalar(s);

  let attachedLight: THREE.PointLight | undefined;

  if (prop.kind === "crate") {
    const woodMat = new THREE.MeshStandardMaterial({ color: "#785134", roughness: 0.8 });
    const trimMat = new THREE.MeshStandardMaterial({ color: "#4b321e", roughness: 0.72 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.82, 0.9), woodMat);
    box.position.y = 0.41;
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);

    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.08, 0.94), trimMat);
    frameTop.position.y = 0.8;
    frameTop.castShadow = true;
    group.add(frameTop);
  } else if (prop.kind === "pillar") {
    const stoneMat = new THREE.MeshStandardMaterial({ color: "#475569", roughness: 0.72 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.24, 0.92), stoneMat);
    base.position.y = 0.12;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 2.8, 14), stoneMat);
    col.position.y = 1.52;
    col.castShadow = true;
    group.add(col);
  } else if (prop.kind === "tree") {
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.22, 1.45, 10),
      new THREE.MeshStandardMaterial({ color: "#5c3d2e", roughness: 0.88 })
    );
    trunk.position.y = 0.72;
    trunk.castShadow = true;
    group.add(trunk);

    const leafMat1 = new THREE.MeshStandardMaterial({ color: "#2d6a4f", roughness: 0.78 });
    const leafMat2 = new THREE.MeshStandardMaterial({ color: "#40916c", roughness: 0.74 });
    const tier1 = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.45, 10), leafMat1);
    tier1.position.y = 1.68;
    tier1.castShadow = true;
    group.add(tier1);

    const tier2 = new THREE.Mesh(new THREE.ConeGeometry(0.68, 1.15, 10), leafMat2);
    tier2.position.y = 2.38;
    tier2.castShadow = true;
    group.add(tier2);
  } else if (prop.kind === "lamp") {
    const ironMat = new THREE.MeshStandardMaterial({
      color: "#1e293b",
      metalness: 0.72,
      roughness: 0.35,
    });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 2.9, 12), ironMat);
    pole.position.y = 1.45;
    pole.castShadow = true;
    group.add(pole);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.16, 12), ironMat);
    cap.position.y = 2.96;
    group.add(cap);

    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 14, 12),
      new THREE.MeshStandardMaterial({
        color: "#fef3c7",
        emissive: "#f59e0b",
        emissiveIntensity: 1.8,
      })
    );
    bulb.position.y = 2.82;
    group.add(bulb);

    attachedLight = new THREE.PointLight("#fbbf24", 4.2, 11, 2);
    attachedLight.position.set(
      prop.position[0],
      prop.position[1] + 2.75 * s,
      prop.position[2]
    );
  } else if (prop.kind === "fence") {
    const metalMat = new THREE.MeshStandardMaterial({ color: "#334155", roughness: 0.65, metalness: 0.4 });
    const railTop = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.09, 0.12), metalMat);
    railTop.position.y = 0.82;
    railTop.castShadow = true;
    group.add(railTop);
    const railMid = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.08, 0.1), metalMat);
    railMid.position.y = 0.42;
    group.add(railMid);
    [-1.25, 0, 1.25].forEach((px) => {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.96, 0.14), metalMat);
      post.position.set(px, 0.48, 0);
      post.castShadow = true;
      group.add(post);
    });
  } else if (prop.kind === "ring") {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.15, 0.08, 12, 32),
      new THREE.MeshStandardMaterial({
        color: "#38bdf8",
        emissive: "#38bdf8",
        emissiveIntensity: 0.95,
      })
    );
    ring.position.y = 1.25;
    group.add(ring);
  } else {
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.56, 1),
      new THREE.MeshStandardMaterial({ color: "#475569", roughness: 0.9 })
    );
    rock.scale.set(1.15, 0.85, 1.0);
    rock.position.y = 0.36;
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
  }

  return { object: group, light: attachedLight };
}

function buildEnvironmentBackdrop(scene: THREE.Scene, env: VideoEnvironment) {
  if (env === "moonlit_alley") {
    const wallMat = new THREE.MeshStandardMaterial({
      color: "#1e293b",
      roughness: 0.88,
      metalness: 0.05,
    });
    const litWindowMat = new THREE.MeshStandardMaterial({
      color: "#fde68a",
      emissive: "#f59e0b",
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    const darkWindowMat = new THREE.MeshStandardMaterial({
      color: "#0b1120",
      roughness: 0.15,
      metalness: 0.5,
    });

    // Distant alley buildings framing the background (outside playable arena)
    const buildings = [
      { x: -7.2, z: -9.5, w: 6.2, h: 6.8, d: 3.4 },
      { x: 0.4, z: -10.5, w: 7.4, h: 5.5, d: 3.2 },
      { x: 7.6, z: -9.2, w: 5.8, h: 7.2, d: 3.6 },
    ];
    buildings.forEach((b, idx) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), wallMat);
      mesh.position.set(b.x, b.h / 2, b.z);
      mesh.receiveShadow = true;
      scene.add(mesh);

      for (let wx = -1; wx <= 1; wx++) {
        for (let wy = 0; wy < 2; wy++) {
          const isLit = (idx + wx + wy) % 3 === 0;
          const win = new THREE.Mesh(
            new THREE.PlaneGeometry(0.75, 1.05),
            isLit ? litWindowMat : darkWindowMat
          );
          win.position.set(b.x + wx * 1.45, 2.2 + wy * 1.8, b.z + b.d / 2 + 0.02);
          scene.add(win);
        }
      }
    });

    // Specular wet alley puddle (offset by 0.012 above Y=0 so zero Z-fighting)
    const puddleMat = new THREE.MeshPhysicalMaterial({
      color: "#0f172a",
      roughness: 0.06,
      metalness: 0.45,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.72,
    });
    const puddle = new THREE.Mesh(new THREE.CircleGeometry(2.1, 28), puddleMat);
    puddle.rotation.x = -Math.PI / 2;
    puddle.scale.set(1.35, 0.78, 1);
    puddle.position.set(0.5, 0.012, 0.6);
    scene.add(puddle);
  } else if (env === "dojo_arena") {
    const woodMat = new THREE.MeshStandardMaterial({ color: "#3b2314", roughness: 0.75 });
    const lanternGlow = new THREE.MeshStandardMaterial({
      color: "#ffedd5",
      emissive: "#f97316",
      emissiveIntensity: 1.3,
    });
    // Raised octagonal platform border
    const stage = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 7.1, 0.14, 8), woodMat);
    stage.position.set(0, -0.055, 0);
    stage.receiveShadow = true;
    scene.add(stage);

    // Torii-inspired background gate + paper lanterns
    [-3.4, 3.4].forEach((gx) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 4.6, 12), woodMat);
      col.position.set(gx, 2.3, -6.8);
      col.castShadow = true;
      scene.add(col);

      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 12), lanternGlow);
      lantern.scale.set(0.85, 1.2, 0.85);
      lantern.position.set(gx, 3.2, -6.2);
      scene.add(lantern);
    });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.36, 0.45), woodMat);
    beam.position.set(0, 4.5, -6.8);
    scene.add(beam);
  } else if (env === "neon_city") {
    const towerMat = new THREE.MeshStandardMaterial({
      color: "#091020",
      roughness: 0.4,
      metalness: 0.65,
    });
    const cyanStrip = new THREE.MeshStandardMaterial({
      color: "#38bdf8",
      emissive: "#38bdf8",
      emissiveIntensity: 1.5,
    });
    const copperStrip = new THREE.MeshStandardMaterial({
      color: "#fb923c",
      emissive: "#c96a3d",
      emissiveIntensity: 1.4,
    });
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const h = 4.5 + ((Math.abs(i) * 2.3) % 5);
      const tx = i * 3.1;
      const tz = -10.5 - (Math.abs(i) % 2) * 2.2;
      const tower = new THREE.Mesh(new THREE.BoxGeometry(2.1, h, 2.1), towerMat);
      tower.position.set(tx, h / 2, tz);
      scene.add(tower);

      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(2.14, 0.14, 2.14),
        i % 2 === 0 ? cyanStrip : copperStrip
      );
      strip.position.set(tx, h - 0.65, tz);
      scene.add(strip);
    }
  } else if (env === "outdoor_park") {
    const hillMat = new THREE.MeshStandardMaterial({ color: "#1e4631", roughness: 0.92 });
    [
      [-9, -11, 5.2],
      [0, -13, 6.4],
      [9.5, -11, 5.0],
    ].forEach(([hx, hz, hr]) => {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(hr, 18, 12), hillMat);
      hill.scale.set(1.4, 0.55, 1.0);
      hill.position.set(hx, 0, hz);
      scene.add(hill);
    });
  }
}

function shortestAngleLerp(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function easeInOut(u: number): number {
  return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
}

function sampleActorKeyframe(
  keyframes: VideoActorKeyframe[],
  t: number,
  outPos: THREE.Vector3
): {
  rotationY: number;
  pose: VideoPose;
  poseProgress: number;
  scale: number;
  speed: number;
} {
  if (keyframes.length === 0) {
    outPos.set(0, 0, 0);
    return { rotationY: 0, pose: "idle", poseProgress: 0, scale: 1, speed: 0 };
  }
  if (keyframes.length === 1 || t <= keyframes[0].t) {
    const k = keyframes[0];
    outPos.set(k.position[0], k.position[1], k.position[2]);
    return {
      rotationY: k.rotationY,
      pose: k.pose,
      poseProgress: 0,
      scale: k.scale ?? 1,
      speed: 0,
    };
  }
  const last = keyframes[keyframes.length - 1];
  if (t >= last.t) {
    outPos.set(last.position[0], last.position[1], last.position[2]);
    return {
      rotationY: last.rotationY,
      pose: last.pose,
      poseProgress: 1,
      scale: last.scale ?? 1,
      speed: 0,
    };
  }

  let i = 0;
  while (i < keyframes.length - 2 && t > keyframes[i + 1].t) {
    i++;
  }
  const k0 = keyframes[i];
  const k1 = keyframes[i + 1];
  const span = Math.max(0.001, k1.t - k0.t);
  const rawU = Math.min(1, Math.max(0, (t - k0.t) / span));
  const u = easeInOut(rawU);

  _vA.set(k0.position[0], k0.position[1], k0.position[2]);
  _vB.set(k1.position[0], k1.position[1], k1.position[2]);
  outPos.copy(_vA).lerp(_vB, u);
  const speed = _vA.distanceTo(_vB) / span;

  return {
    rotationY: shortestAngleLerp(k0.rotationY, k1.rotationY, u),
    pose: rawU > 0.35 ? k1.pose : k0.pose,
    poseProgress: rawU,
    scale: (k0.scale ?? 1) + ((k1.scale ?? 1) - (k0.scale ?? 1)) * u,
    speed,
  };
}

function animateRigPose(
  rig: RiggedActor,
  pose: VideoPose,
  t: number,
  speed: number,
  actorIdx: number
) {
  const phase = t * 10.0 + actorIdx * 1.4;
  rig.bodyGroup.position.set(0, 0, 0);
  rig.bodyGroup.rotation.set(0, 0, 0);

  if (rig.spec.archetype === "quadruped") {
    const stride =
      pose === "run" ? 0.72 : pose === "walk" ? 0.44 : speed > 0.4 ? 0.42 : 0.05;

    if (rig.limbFL && rig.limbFR && rig.limbBL && rig.limbBR) {
      const fl = Math.sin(phase) * stride;
      const fr = -Math.sin(phase) * stride;
      rig.limbFL.upper.rotation.set(fl, 0, 0);
      rig.limbFL.lower.rotation.set(Math.max(0, -fl) * 0.85, 0, 0);

      rig.limbFR.upper.rotation.set(fr, 0, 0);
      rig.limbFR.lower.rotation.set(Math.max(0, -fr) * 0.85, 0, 0);

      rig.limbBL.upper.rotation.set(fr, 0, 0);
      rig.limbBL.lower.rotation.set(-Math.max(0, fr) * 0.75, 0, 0);

      rig.limbBR.upper.rotation.set(fl, 0, 0);
      rig.limbBR.lower.rotation.set(-Math.max(0, fl) * 0.75, 0, 0);
    }

    if (rig.frontTorso && rig.hipTorso) {
      rig.frontTorso.rotation.set(0, 0, 0);
      rig.hipTorso.rotation.set(0, 0, 0);
    }

    if (pose === "pounce") {
      rig.bodyGroup.rotation.x = -0.36;
      rig.bodyGroup.position.y = 0.09 + Math.abs(Math.sin(t * 10)) * 0.09;
      if (rig.frontTorso && rig.hipTorso) {
        rig.frontTorso.rotation.x = -0.18;
        rig.hipTorso.rotation.x = 0.24;
      }
      if (rig.limbFL && rig.limbFR) {
        rig.limbFL.upper.rotation.x = -0.95;
        rig.limbFL.lower.rotation.x = 0.35;
        rig.limbFR.upper.rotation.x = -0.95;
        rig.limbFR.lower.rotation.x = 0.35;
      }
      if (rig.limbBL && rig.limbBR) {
        rig.limbBL.upper.rotation.x = 0.62;
        rig.limbBL.lower.rotation.x = -0.45;
        rig.limbBR.upper.rotation.x = 0.62;
        rig.limbBR.lower.rotation.x = -0.45;
      }
    } else if (pose === "swipe") {
      const slash = Math.sin(t * 17) * 0.95;
      rig.bodyGroup.rotation.x = -0.24;
      rig.bodyGroup.rotation.z = Math.sin(t * 11) * 0.14;
      if (rig.frontTorso) {
        rig.frontTorso.rotation.y = slash * 0.22;
      }
      if (rig.limbFR) {
        rig.limbFR.upper.rotation.x = -1.25 + slash * 0.52;
        rig.limbFR.upper.rotation.z = -0.35 + slash * 0.35;
        rig.limbFR.lower.rotation.x = -0.45 + Math.abs(slash) * 0.35;
      }
      if (rig.limbFL) {
        rig.limbFL.upper.rotation.x = -0.78 - slash * 0.35;
        rig.limbFL.lower.rotation.x = 0.4;
      }
    } else if (pose === "dodge") {
      rig.bodyGroup.position.y = -0.06;
      rig.bodyGroup.rotation.z = 0.3 * (actorIdx % 2 === 0 ? 1 : -1);
      rig.bodyGroup.rotation.x = 0.16;
      if (rig.frontTorso) rig.frontTorso.rotation.x = 0.2;
    } else if (pose === "recoil") {
      rig.bodyGroup.rotation.x = 0.28;
      rig.bodyGroup.rotation.z = Math.sin(t * 18) * 0.12;
      if (rig.headGroup) rig.headGroup.rotation.x = -0.26;
    } else if (pose === "spin") {
      rig.bodyGroup.rotation.y = t * 7.5;
    } else if (pose === "celebrate") {
      rig.bodyGroup.position.y = Math.abs(Math.sin(t * 8)) * 0.24;
      rig.bodyGroup.rotation.x = -0.24;
    } else {
      rig.bodyGroup.position.y =
        Math.abs(Math.sin(phase)) * (speed > 0.2 ? 0.045 : 0.012);
    }

    if (rig.headGroup && pose !== "recoil") {
      rig.headGroup.rotation.y = Math.sin(t * 4.2 + actorIdx) * 0.16;
      rig.headGroup.rotation.z = pose === "swipe" ? Math.sin(t * 12) * 0.18 : 0;
    }

    // Flattened combat ears during pounce/swipe/recoil
    if (rig.earL && rig.earR) {
      const combatTilt =
        pose === "pounce" || pose === "swipe" || pose === "recoil" ? -0.42 : 0;
      rig.earL.rotation.x = combatTilt;
      rig.earR.rotation.x = combatTilt;
    }

    if (rig.tailSegments) {
      const whipAmp = pose === "pounce" || pose === "swipe" ? 0.38 : 0.18;
      rig.tailSegments.forEach((seg, idx) => {
        seg.rotation.z = Math.sin(t * 10 + idx * 0.8 + actorIdx) * whipAmp;
      });
    }
  } else if (rig.spec.archetype === "biped") {
    const stride = pose === "run" ? 0.78 : pose === "walk" ? 0.45 : 0.05;
    if (rig.limbFL && rig.limbFR && rig.limbBL && rig.limbBR) {
      const lSwing = Math.sin(phase) * stride;
      const rSwing = -Math.sin(phase) * stride;
      rig.limbBL.upper.rotation.x = lSwing;
      rig.limbBL.lower.rotation.x = Math.max(0, -lSwing) * 0.9;
      rig.limbBR.upper.rotation.x = rSwing;
      rig.limbBR.lower.rotation.x = Math.max(0, -rSwing) * 0.9;

      rig.limbFL.upper.rotation.x = rSwing;
      rig.limbFL.lower.rotation.x = -0.25 - Math.max(0, rSwing) * 0.45;
      rig.limbFR.upper.rotation.x = lSwing;
      rig.limbFR.lower.rotation.x = -0.25 - Math.max(0, lSwing) * 0.45;
    }
    if (rig.frontTorso) {
      rig.frontTorso.rotation.set(0, 0, 0);
    }
    if (pose === "swipe" || pose === "pounce") {
      if (rig.limbFR) {
        rig.limbFR.upper.rotation.x = -1.45 + Math.sin(t * 16) * 0.6;
        rig.limbFR.lower.rotation.x = -0.45;
      }
      if (rig.limbFL) {
        rig.limbFL.upper.rotation.x = -0.65;
        rig.limbFL.lower.rotation.x = -0.8;
      }
      if (rig.frontTorso) rig.frontTorso.rotation.x = 0.22;
    } else if (pose === "recoil") {
      rig.bodyGroup.rotation.x = -0.26;
    } else if (pose === "spin") {
      rig.bodyGroup.rotation.y = t * 7.5;
    } else if (pose === "celebrate") {
      if (rig.limbFL) {
        rig.limbFL.upper.rotation.z = -2.3;
        rig.limbFL.lower.rotation.x = -0.3;
      }
      if (rig.limbFR) {
        rig.limbFR.upper.rotation.z = 2.3;
        rig.limbFR.lower.rotation.x = -0.3;
      }
      rig.bodyGroup.position.y = Math.abs(Math.sin(t * 7)) * 0.22;
    }
  } else if (rig.spec.archetype === "vehicle") {
    rig.wheels?.forEach((w) => {
      w.rotation.x += 0.3 + speed * 0.14;
    });
    rig.bodyGroup.position.y = Math.sin(t * 18) * 0.014;
    rig.bodyGroup.rotation.z = pose === "dodge" ? Math.sin(t * 8) * 0.08 : 0;
    if (pose === "spin") rig.bodyGroup.rotation.y = t * 5;
  } else if (rig.spec.archetype === "spacecraft") {
    rig.bodyGroup.rotation.z = Math.sin(t * 2.6 + actorIdx) * 0.24;
    rig.thrusters?.forEach((fl, i) => {
      fl.scale.y = 0.85 + Math.sin(t * 30 + i) * 0.38;
    });
  } else if (rig.spec.archetype === "celestial") {
    rig.bodyGroup.rotation.y = t * 0.45;
    if (rig.orbitMoon) rig.orbitMoon.rotation.y = t * 1.45;
  } else {
    rig.bodyGroup.rotation.y = t * (pose === "spin" ? 5 : 0.6);
    rig.bodyGroup.position.y = Math.sin(t * 4) * 0.08;
  }
}

export async function renderThreeSceneTo8sVideo(
  options: ThreeVideoRenderOptions
): Promise<ThreeVideoRenderResult> {
  const { sceneSpec, onProgress, onCanvasMount, signal } = options;
  const durationSec = 8;
  const width = 1280;
  const height = 720;

  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("WebGL video rendering is only available in the browser.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.className = "w-full h-full block object-cover";

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
  } catch {
    throw new Error("Could not initialize WebGL context in this browser.");
  }

  const isSoftwareGl = detectSoftwareWebGL(renderer);
  // Keep pixelRatio = 1 so the WebGL canvas stays exactly 1280x720 for H.264 WebCodecs
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  if (onCanvasMount) {
    onCanvasMount(canvas);
  }

  const scene = new THREE.Scene();
  const { texture: skyTex, horizonHex } = createProceduralSkyTexture(
    sceneSpec.environment,
    sceneSpec.skyColor
  );
  scene.background = new THREE.Color(sceneSpec.skyColor);
  scene.fog = new THREE.FogExp2(
    horizonHex,
    sceneSpec.environment === "deep_space" ? 0.008 : 0.021
  );

  // Procedural Sky Dome
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(52, 32, 20),
    new THREE.MeshBasicMaterial({
      map: skyTex,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  scene.add(skyDome);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = sceneSpec.environment === "deep_space" ? 0.65 : 0.92;

  // 3-Point Studio / Cinematic Lighting + Dynamic Impact Flash Light
  const hemi = new THREE.HemisphereLight("#dbeafe", sceneSpec.groundColor, 0.78);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(sceneSpec.keyLightColor, 2.5);
  keyLight.position.set(6.5, 11.0, 6.5);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(isSoftwareGl ? 1024 : 2048, isSoftwareGl ? 1024 : 2048);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 32;
  keyLight.shadow.camera.left = -10;
  keyLight.shadow.camera.right = 10;
  keyLight.shadow.camera.top = 10;
  keyLight.shadow.camera.bottom = -10;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.02;
  keyLight.shadow.radius = 3;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight("#93c5fd", 1.05);
  rimLight.position.set(-7, 6, -7);
  scene.add(rimLight);

  const impactLight = new THREE.PointLight("#fbbf24", 0, 12, 2);
  scene.add(impactLight);

  // Ground plane or Deep Space starfield
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
  if (sceneSpec.environment === "deep_space") {
    const starCount = 520;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      positions[i * 3] = ((i * 73) % 52) - 26;
      positions[i * 3 + 1] = ((i * 41) % 30) - 8;
      positions[i * 3 + 2] = -((i * 29) % 36) - 2;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const starMat = new THREE.PointsMaterial({ color: "#f1f5f9", size: 0.11 });
    scene.add(new THREE.Points(starGeo, starMat));
  } else {
    const groundTex = createProceduralGroundTexture(
      sceneSpec.environment,
      sceneSpec.groundColor,
      anisotropy
    );
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(58, 58),
      new THREE.MeshStandardMaterial({
        map: groundTex,
        roughness:
          sceneSpec.environment === "neon_city"
            ? 0.25
            : sceneSpec.environment === "moonlit_alley"
            ? 0.62
            : 0.84,
        metalness: sceneSpec.environment === "neon_city" ? 0.35 : 0.08,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
  }

  buildEnvironmentBackdrop(scene, sceneSpec.environment);

  // Props + attached lamp point lights
  (sceneSpec.props || []).forEach((p) => {
    const built = buildPropMesh(p);
    scene.add(built.object);
    if (built.light) {
      scene.add(built.light);
    }
  });

  // Actors
  const shadowTex = createContactShadowTexture();
  const rigs: RiggedActor[] = sceneSpec.actors.map((actor) => {
    const rig = buildActorRig(actor, shadowTex);
    scene.add(rig.root);
    if (rig.shadowDisc) {
      scene.add(rig.shadowDisc);
    }
    return rig;
  });

  // Impact Effects
  const bursts: ActiveBurst[] = (sceneSpec.effects || []).map((fx) => {
    const group = new THREE.Group();
    group.position.set(fx.position[0], fx.position[1], fx.position[2]);
    group.visible = false;

    const fxMat = new THREE.MeshBasicMaterial({
      color: fx.color,
      transparent: true,
      opacity: 0.95,
    });

    const flashCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 12, 10),
      new THREE.MeshBasicMaterial({
        color: "#ffffff",
        transparent: true,
        opacity: 0.9,
      })
    );
    group.add(flashCore);

    const ring =
      fx.kind === "shockwave" || fx.kind === "sparks"
        ? new THREE.Mesh(new THREE.RingGeometry(0.18, 0.38, 28), fxMat.clone())
        : undefined;
    if (ring) {
      ring.rotation.x = -Math.PI / 2;
      group.add(ring);
    }

    const particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; spin: number }> = [];
    const pCount = fx.kind === "shockwave" ? 12 : 18;
    for (let i = 0; i < pCount; i++) {
      const mesh = new THREE.Mesh(
        fx.kind === "dust"
          ? new THREE.SphereGeometry(0.095, 8, 6)
          : new THREE.OctahedronGeometry(0.068, 0),
        fxMat.clone()
      );
      const angle = (i / pCount) * Math.PI * 2;
      const spd = 1.6 + (i % 4) * 0.72;
      particles.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * spd,
          1.35 + (i % 5) * 0.42,
          Math.sin(angle) * spd
        ),
        spin: (i % 2 === 0 ? 1 : -1) * (5 + i),
      });
      group.add(mesh);
    }

    scene.add(group);
    return { fx, group, flashCore, ring, particles };
  });

  const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 110);
  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  let prevTime = 0;

  const renderFrameAtTime = (t: number) => {
    const dt = t <= prevTime ? 1 / 30 : Math.min(0.1, t - prevTime);
    prevTime = t;

    _focusCenter.set(0, 0, 0);
    let peakActorSpeed = 0;

    for (let idx = 0; idx < rigs.length; idx++) {
      const rig = rigs[idx];
      const sample = sampleActorKeyframe(rig.spec.keyframes, t, _sampledPos);
      rig.root.position.copy(_sampledPos);
      rig.root.rotation.y = sample.rotationY;
      rig.root.scale.setScalar((rig.spec.scale || 1) * sample.scale);
      animateRigPose(rig, sample.pose, t, sample.speed, idx);

      if (sample.speed > peakActorSpeed) {
        peakActorSpeed = sample.speed;
      }

      if (rig.shadowDisc) {
        rig.shadowDisc.position.set(_sampledPos.x, 0.022, _sampledPos.z);
        const hScale = Math.max(0.5, 1 - _sampledPos.y * 0.22);
        rig.shadowDisc.scale.setScalar(hScale);
      }

      _focusCenter.add(_sampledPos);
    }

    if (rigs.length > 0) {
      _focusCenter.divideScalar(rigs.length);
    }
    _focusCenter.y = Math.max(0.58, _focusCenter.y + 0.52);

    if (t === 0) {
      _smoothedFocus.copy(_focusCenter);
    } else {
      _smoothedFocus.x = THREE.MathUtils.damp(_smoothedFocus.x, _focusCenter.x, 7.5, dt);
      _smoothedFocus.y = THREE.MathUtils.damp(_smoothedFocus.y, _focusCenter.y, 7.5, dt);
      _smoothedFocus.z = THREE.MathUtils.damp(_smoothedFocus.z, _focusCenter.z, 7.5, dt);
    }

    // Impact effects & dynamic impact point light
    let shakeAmt = 0;
    let bestImpactIntensity = 0;

    for (let bIdx = 0; bIdx < bursts.length; bIdx++) {
      const b = bursts[bIdx];
      const age = t - b.fx.t;
      if (age >= 0 && age <= 0.85) {
        b.group.visible = true;
        const fade = Math.max(0, 1 - age / 0.85);
        if (age < 0.25) {
          const punch = 1 - age / 0.25;
          shakeAmt = Math.max(shakeAmt, punch * 0.085);
          const intensity = punch * 11;
          if (intensity > bestImpactIntensity) {
            bestImpactIntensity = intensity;
            impactLight.position.set(b.fx.position[0], b.fx.position[1] + 0.35, b.fx.position[2]);
            impactLight.color.set(b.fx.color);
          }
        }
        if (b.flashCore) {
          const coreFade = Math.max(0, 1 - age / 0.18);
          b.flashCore.visible = coreFade > 0.02;
          b.flashCore.scale.setScalar(0.6 + age * 4.5);
          (b.flashCore.material as THREE.MeshBasicMaterial).opacity = coreFade;
        }
        if (b.ring) {
          b.ring.scale.setScalar(1 + age * 5.6);
          (b.ring.material as THREE.MeshBasicMaterial).opacity = fade * 0.82;
        }
        for (let pIdx = 0; pIdx < b.particles.length; pIdx++) {
          const p = b.particles[pIdx];
          p.mesh.position.set(
            p.vel.x * age,
            Math.max(0, p.vel.y * age - 2.6 * age * age),
            p.vel.z * age
          );
          p.mesh.rotation.set(age * p.spin, age * p.spin * 0.7, 0);
          p.mesh.scale.setScalar(Math.max(0.05, fade));
          (p.mesh.material as THREE.MeshBasicMaterial).opacity = fade;
        }
      } else {
        b.group.visible = false;
      }
    }
    impactLight.intensity = bestImpactIntensity;

    // Cinematic Camera Framing + FOV Punch
    const dist = sceneSpec.cameraDistance || 6.4;
    const heightBase = sceneSpec.cameraHeight || 2.3;
    let angle = 0;
    let camRadius = dist;
    let camY = heightBase;
    let targetFov = 44;

    if (sceneSpec.cameraStyle === "orbit") {
      angle = (t / durationSec) * Math.PI * 1.15 - 0.55;
      targetFov = 43 + Math.sin(t * 0.6) * 2;
    } else if (sceneSpec.cameraStyle === "action_cuts") {
      const segment = Math.floor(t / 2);
      const cutAngles = [-0.48, 0.62, -0.92, 0.28];
      angle = cutAngles[segment % cutAngles.length] + (t % 2) * 0.16;
      camRadius = segment % 2 === 1 ? dist * 0.8 : dist * 0.96;
      camY = segment === 2 ? heightBase * 0.78 : heightBase;
      targetFov = segment % 2 === 1 ? 41 : 45;
    } else if (sceneSpec.cameraStyle === "dramatic_pan") {
      angle = -0.68 + (t / durationSec) * 1.36;
      camY = heightBase + Math.sin((t / durationSec) * Math.PI) * 0.55;
      targetFov = 42;
    } else {
      angle = Math.sin(t * 0.48) * 0.42;
      targetFov = 44 + Math.min(5, peakActorSpeed * 0.9);
    }

    _desiredCamPos.set(
      _smoothedFocus.x + Math.sin(angle) * camRadius + (shakeAmt ? Math.sin(t * 72) * shakeAmt : 0),
      camY + (shakeAmt ? Math.cos(t * 68) * shakeAmt : 0),
      _smoothedFocus.z + Math.cos(angle) * camRadius
    );

    if (t === 0 || (sceneSpec.cameraStyle === "action_cuts" && Math.abs((t % 2) - 0) < 0.04)) {
      camera.position.copy(_desiredCamPos);
      camera.fov = targetFov;
    } else {
      camera.position.x = THREE.MathUtils.damp(camera.position.x, _desiredCamPos.x, 8.5, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, _desiredCamPos.y, 8.5, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, _desiredCamPos.z, 8.5, dt);
      camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 6.0, dt);
    }

    camera.updateProjectionMatrix();
    camera.lookAt(_smoothedFocus);

    renderer.render(scene, camera);
  };

  renderFrameAtTime(0);

  function disposeScene() {
    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => {
          if ((m as any).map) (m as any).map.dispose();
          m.dispose();
        });
      } else if (mat) {
        if ((mat as any).map) (mat as any).map.dispose();
        mat.dispose();
      }
    });
    skyTex.dispose();
    shadowTex.dispose();
    envRT.dispose();
    pmremGenerator.dispose();
    renderer.dispose();
  }

  const fps = 30;
  const totalFrames = durationSec * fps;

  const throwIfAborted = () => {
    if (signal?.aborted) {
      const err: any = new Error("Video rendering cancelled");
      err.name = "AbortError";
      throw err;
    }
  };

  // Tier 1: In-browser 1280x720 H.264 MP4 via WebCodecs + mp4-muxer
  const encodeWebCodecsMp4 = async (): Promise<ThreeVideoRenderResult | null> => {
    const encoderConfig = await findSupportedH264Config(width, height, fps);
    if (!encoderConfig) return null;
    throwIfAborted();

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: "avc",
        width,
        height,
        frameRate: fps,
      },
      fastStart: "in-memory",
    });

    let asyncEncoderError: unknown = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: (err) => {
        asyncEncoderError = err;
      },
    });

    try {
      encoder.configure(encoderConfig);
      const frameDurationUs = Math.round(1_000_000 / fps);

      for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
        throwIfAborted();
        if (asyncEncoderError) {
          throw asyncEncoderError;
        }

        const t = frameIdx / fps;
        renderFrameAtTime(t);

        const frame = new VideoFrame(canvas, {
          timestamp: frameIdx * frameDurationUs,
          duration: frameDurationUs,
        });
        try {
          encoder.encode(frame, { keyFrame: frameIdx % fps === 0 });
        } finally {
          frame.close();
        }

        const pct = Math.min(98, Math.round(((frameIdx + 1) / totalFrames) * 98));
        onProgress?.(pct, Math.min(durationSec, t));

        if (encoder.encodeQueueSize > 8) {
          await encoder.flush();
        } else if (frameIdx % 3 === 0) {
          await waitPaintOrTick();
        }
      }

      throwIfAborted();
      if (asyncEncoderError) throw asyncEncoderError;

      await encoder.flush();
      if (asyncEncoderError) throw asyncEncoderError;

      muxer.finalize();
      if (!target.buffer || target.buffer.byteLength === 0) {
        throw new Error("MP4 muxer produced an empty buffer.");
      }

      const blob = new Blob([target.buffer], { type: "video/mp4" });
      const videoUrl = URL.createObjectURL(blob);
      onProgress?.(100, durationSec);
      return {
        videoUrl,
        mimeType: "video/mp4",
        durationSec,
      };
    } finally {
      try {
        if (encoder.state !== "closed") {
          encoder.close();
        }
      } catch {
        // ignore
      }
    }
  };

  // Tier 2 / 3: MediaRecorder fallback
  const recordWithMediaRecorder = (): Promise<ThreeVideoRenderResult> => {
    const mimeType = pickSupportedRecorderMimeType();
    const stream =
      typeof canvas.captureStream === "function"
        ? canvas.captureStream(fps)
        : null;

    if (!stream || typeof MediaRecorder === "undefined") {
      throw new Error("Browser MediaRecorder or canvas.captureStream is unavailable.");
    }

    const recorder = mimeType
      ? new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: 4_000_000,
        })
      : new MediaRecorder(stream);

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    const cleanupFns: Array<() => void> = [];

    return new Promise<ThreeVideoRenderResult>((resolve, reject) => {
      let rafId = 0;
      let finished = false;
      const startMs = performance.now();
      const totalMs = durationSec * 1000;

      const abortHandler = () => {
        if (finished) return;
        finished = true;
        cancelAnimationFrame(rafId);
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {
          // ignore
        }
        stream.getTracks().forEach((tr) => tr.stop());
        const err: any = new Error("Video rendering cancelled");
        err.name = "AbortError";
        reject(err);
      };

      if (signal) {
        if (signal.aborted) {
          abortHandler();
          return;
        }
        signal.addEventListener("abort", abortHandler, { once: true });
        cleanupFns.push(() => signal.removeEventListener("abort", abortHandler));
      }

      recorder.onerror = () => {
        if (finished) return;
        finished = true;
        cancelAnimationFrame(rafId);
        cleanupFns.forEach((fn) => fn());
        stream.getTracks().forEach((tr) => tr.stop());
        reject(new Error("MediaRecorder failed while encoding video."));
      };

      recorder.onstop = () => {
        if (finished) return;
        finished = true;
        cancelAnimationFrame(rafId);
        cleanupFns.forEach((fn) => fn());
        stream.getTracks().forEach((tr) => tr.stop());

        const resolvedType = recorder.mimeType || mimeType || "video/webm";
        const blob = new Blob(chunks, { type: resolvedType });
        const videoUrl = URL.createObjectURL(blob);
        onProgress?.(100, durationSec);
        resolve({
          videoUrl,
          mimeType: resolvedType,
          durationSec,
        });
      };

      recorder.start(250);

      const tick = () => {
        if (finished) return;
        const elapsedMs = performance.now() - startMs;
        const elapsedSec = Math.min(durationSec, elapsedMs / 1000);
        renderFrameAtTime(elapsedSec);
        const pct = Math.min(99, Math.round((elapsedMs / totalMs) * 100));
        onProgress?.(pct, elapsedSec);

        if (elapsedMs >= totalMs) {
          try {
            if (recorder.state !== "inactive") {
              recorder.stop();
            }
          } catch (err) {
            if (!finished) {
              finished = true;
              cleanupFns.forEach((fn) => fn());
              stream.getTracks().forEach((tr) => tr.stop());
              reject(err);
            }
          }
          return;
        }
        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
    });
  };

  try {
    try {
      const mp4Result = await encodeWebCodecsMp4();
      if (mp4Result) {
        return mp4Result;
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || signal?.aborted) {
        throw err;
      }
      console.warn(
        "[Imbris Video] WebCodecs MP4 encoding unavailable, falling back to MediaRecorder:",
        err
      );
    }

    throwIfAborted();
    return await recordWithMediaRecorder();
  } finally {
    disposeScene();
  }
}

export function downloadVideoBlob(
  videoUrl: string,
  title: string,
  mimeType?: string
): void {
  const ext = mimeType && mimeType.includes("mp4") ? "mp4" : "webm";
  const safeBase =
    (title || "imbris-3d-video")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "imbris-3d-video";
  const a = document.createElement("a");
  a.href = videoUrl;
  a.download = `${safeBase}-8s.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function downloadBlenderScript(
  blenderScript: string,
  title: string
): void {
  const safeBase =
    (title || "imbris-scene")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "imbris-scene";
  const blob = new Blob([blenderScript], { type: "text/x-python;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeBase}.py`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
