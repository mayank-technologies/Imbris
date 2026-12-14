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

interface RiggedActor {
  spec: VideoActorSpec;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup?: THREE.Group;
  limbFL?: THREE.Object3D;
  limbFR?: THREE.Object3D;
  limbBL?: THREE.Object3D;
  limbBR?: THREE.Object3D;
  tailSegments?: THREE.Object3D[];
  wheels?: THREE.Object3D[];
  thrusters?: THREE.Mesh[];
  orbitMoon?: THREE.Object3D;
  shadowDisc?: THREE.Mesh;
}

interface ActiveBurst {
  fx: VideoImpactFx;
  group: THREE.Group;
  ring?: THREE.Mesh;
  particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }>;
  triggered: boolean;
}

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

  const codecs = [
    "avc1.42001f",
    "avc1.4d001f",
    "avc1.64001f",
    "avc1.42E01E",
  ];

  for (const codec of codecs) {
    const candidate: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: 2_800_000,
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

function createProceduralGroundTexture(
  env: VideoEnvironment,
  groundHex: string,
  anisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = groundHex;
  ctx.fillRect(0, 0, 512, 512);

  if (env === "moonlit_alley") {
    // Cobblestone tile pattern
    ctx.strokeStyle = "rgba(15, 23, 42, 0.45)";
    ctx.lineWidth = 3;
    const rows = 8;
    const cols = 8;
    const rw = 512 / cols;
    const rh = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (rw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const shade = ((r * 7 + c * 13) % 18) - 9;
        ctx.fillStyle = `rgba(${255}, ${255}, ${255}, ${shade > 0 ? 0.04 : 0.0})`;
        ctx.fillRect(c * rw + offset + 2, r * rh + 2, rw - 4, rh - 4);
        ctx.strokeRect(c * rw + offset, r * rh, rw, rh);
      }
    }
  } else if (env === "dojo_arena") {
    // Tatami weave & ring boundary
    ctx.strokeStyle = "rgba(120, 82, 45, 0.35)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(201, 106, 61, 0.45)";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(256, 256, 200, 0, Math.PI * 2);
    ctx.stroke();
  } else if (env === "neon_city") {
    ctx.strokeStyle = "rgba(56, 189, 248, 0.28)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  } else if (env === "outdoor_park") {
    for (let i = 0; i < 650; i++) {
      const x = (i * 97) % 512;
      const y = (i * 53) % 512;
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.08)";
      ctx.fillRect(x, y, 4, 8);
    }
  } else {
    // Subtle studio/space radial grid
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(env === "dojo_arena" ? 1 : 6, env === "dojo_arena" ? 1 : 6);
  tex.anisotropy = anisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.55)");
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
  const isCat = variant.includes("cat") || variant.includes("tiger") || variant.includes("lion") || variant.includes("panther") || variant.includes("kitten");
  const isTabbyOrTiger = variant.includes("tiger") || variant.includes("tabby") || spec.primaryColor.toLowerCase() === "#d97736";

  const mainMat = new THREE.MeshStandardMaterial({
    color: spec.primaryColor,
    roughness: 0.62,
    metalness: 0.06,
  });
  const bellyMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    roughness: 0.72,
    metalness: 0.04,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 0.9,
    roughness: 0.15,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: "#0f172a",
    roughness: 0.4,
  });
  const pinkNoseMat = new THREE.MeshStandardMaterial({
    color: "#fb7185",
    roughness: 0.35,
  });

  // Torso (spine along Z, facing +Z)
  const torso = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.24, 0.56, 8, 16),
    mainMat
  );
  torso.rotation.x = Math.PI / 2;
  torso.position.set(0, 0.46, 0);
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyGroup.add(torso);

  // Chest tuft / underbelly
  const chest = new THREE.Mesh(
    new THREE.SphereGeometry(0.23, 14, 12),
    bellyMat
  );
  chest.scale.set(0.92, 0.96, 1.05);
  chest.position.set(0, 0.47, 0.22);
  chest.castShadow = true;
  bodyGroup.add(chest);

  // Dorsal stripes for tabby/tiger/cats
  if (isTabbyOrTiger) {
    for (let s = -1; s <= 1; s++) {
      const stripe = new THREE.Mesh(
        new THREE.TorusGeometry(0.235, 0.022, 6, 16, Math.PI * 1.15),
        darkMat
      );
      stripe.position.set(0, 0.46, s * 0.16);
      stripe.rotation.z = -Math.PI * 0.075;
      bodyGroup.add(stripe);
    }
  }

  // Neck + Head Group
  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.16, 0.22, 12),
    mainMat
  );
  neck.position.set(0, 0.62, 0.32);
  neck.rotation.x = 0.35;
  neck.castShadow = true;
  bodyGroup.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.74, 0.41);
  bodyGroup.add(headGroup);

  const cranium = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 16, 14),
    mainMat
  );
  cranium.scale.set(1.06, 0.94, 0.98);
  cranium.castShadow = true;
  headGroup.add(cranium);

  // Muzzle
  const muzzle = new THREE.Mesh(
    new THREE.SphereGeometry(isCat ? 0.11 : 0.14, 12, 10),
    bellyMat
  );
  muzzle.scale.set(1.15, 0.85, isCat ? 0.9 : 1.35);
  muzzle.position.set(0, -0.05, isCat ? 0.17 : 0.2);
  headGroup.add(muzzle);

  // Nose
  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.038, 0.04, 3),
    isCat ? pinkNoseMat : darkMat
  );
  nose.rotation.x = Math.PI / 2;
  nose.rotation.z = Math.PI;
  nose.position.set(0, -0.015, isCat ? 0.27 : 0.34);
  headGroup.add(nose);

  // Eyes + slit pupils
  [-1, 1].forEach((side) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), eyeMat);
    eye.position.set(side * 0.095, 0.045, 0.175);
    headGroup.add(eye);

    const pupil = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.048, 0.02),
      darkMat
    );
    pupil.position.set(side * 0.098, 0.045, 0.212);
    headGroup.add(pupil);

    // Ears
    if (isCat) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.16, 4), mainMat);
      ear.position.set(side * 0.135, 0.2, 0.02);
      ear.rotation.z = -side * 0.26;
      ear.rotation.y = side * 0.25;
      ear.castShadow = true;
      headGroup.add(ear);

      const innerEar = new THREE.Mesh(
        new THREE.ConeGeometry(0.042, 0.1, 4),
        pinkNoseMat
      );
      innerEar.position.set(side * 0.135, 0.19, 0.04);
      innerEar.rotation.z = -side * 0.26;
      innerEar.rotation.y = side * 0.25;
      headGroup.add(innerEar);
    } else {
      const floppyEar = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.045, 0.12, 4, 8),
        bellyMat
      );
      floppyEar.position.set(side * 0.2, 0.03, 0);
      floppyEar.rotation.z = side * 0.35;
      headGroup.add(floppyEar);
    }
  });

  // Cat whiskers
  if (isCat) {
    [-1, 1].forEach((side) => {
      [-0.03, -0.06].forEach((wy) => {
        const whisker = new THREE.Mesh(
          new THREE.CylinderGeometry(0.004, 0.004, 0.2, 6),
          bellyMat
        );
        whisker.rotation.z = Math.PI / 2 + side * (wy * 1.4);
        whisker.position.set(side * 0.18, wy, 0.18);
        headGroup.add(whisker);
      });
    });
  }

  // 4 Articulated Legs + Paws
  const makeLeg = (x: number, z: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(x, 0.38, z);

    const limb = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.068, 0.22, 6, 10),
      mainMat
    );
    limb.position.set(0, -0.17, 0);
    limb.castShadow = true;
    legPivot.add(limb);

    const paw = new THREE.Mesh(
      new THREE.SphereGeometry(0.078, 10, 8),
      bellyMat
    );
    paw.scale.set(1, 0.65, 1.25);
    paw.position.set(0, -0.33, 0.03);
    paw.castShadow = true;
    legPivot.add(paw);

    bodyGroup.add(legPivot);
    return legPivot;
  };

  const limbFL = makeLeg(-0.15, 0.26);
  const limbFR = makeLeg(0.15, 0.26);
  const limbBL = makeLeg(-0.16, -0.27);
  const limbBR = makeLeg(0.16, -0.27);

  // 3-Segment Articulated Tail
  const tailSegments: THREE.Object3D[] = [];
  let parentObj: THREE.Object3D = bodyGroup;
  for (let i = 0; i < 3; i++) {
    const pivot = new THREE.Group();
    if (i === 0) {
      pivot.position.set(0, 0.52, -0.37);
      pivot.rotation.x = -0.65;
    } else {
      pivot.position.set(0, 0.22, 0);
      pivot.rotation.x = 0.28;
    }
    const seg = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.048 - i * 0.008, 0.2, 6, 8),
      i === 2 ? bellyMat : mainMat
    );
    seg.position.set(0, 0.11, 0);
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
    headGroup,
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
    roughness: 0.45,
    metalness: 0.25,
  });
  const secMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    roughness: 0.55,
    metalness: 0.2,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 0.85,
    roughness: 0.15,
  });

  // Pelvis & Torso
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.24), secMat);
  pelvis.position.set(0, 0.72, 0);
  pelvis.castShadow = true;
  bodyGroup.add(pelvis);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.28), mainMat);
  torso.position.set(0, 1.07, 0);
  torso.castShadow = true;
  bodyGroup.add(torso);

  const chestCore = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16), visorMat);
  chestCore.rotation.x = Math.PI / 2;
  chestCore.position.set(0, 1.12, 0.145);
  bodyGroup.add(chestCore);

  // Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.5, 0);
  bodyGroup.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 14), mainMat);
  head.castShadow = true;
  headGroup.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.075, 0.08), visorMat);
  visor.position.set(0, 0.02, 0.14);
  headGroup.add(visor);

  // Arms
  const makeArm = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.31, 1.26, 0);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.38, 6, 10), secMat);
    arm.position.set(0, -0.22, 0);
    arm.castShadow = true;
    pivot.add(arm);
    const fist = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), mainMat);
    fist.position.set(0, -0.45, 0.03);
    pivot.add(fist);
    bodyGroup.add(pivot);
    return pivot;
  };

  // Legs
  const makeLeg = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.14, 0.68, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.44, 6, 10), secMat);
    leg.position.set(0, -0.28, 0);
    leg.castShadow = true;
    pivot.add(leg);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.26), mainMat);
    boot.position.set(0, -0.62, 0.05);
    boot.castShadow = true;
    pivot.add(boot);
    bodyGroup.add(pivot);
    return pivot;
  };

  const limbFL = makeArm(-1);
  const limbFR = makeArm(1);
  const limbBL = makeLeg(-1);
  const limbBR = makeLeg(1);

  return {
    spec,
    root,
    bodyGroup,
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
    roughness: 0.22,
    metalness: 0.65,
    clearcoat: 0.9,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: "#0f172a",
    roughness: 0.08,
    metalness: 0.2,
    transmission: 0.35,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: "#111827", roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: spec.secondaryColor, metalness: 0.8, roughness: 0.2 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 1.2,
  });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.36, 2.1), paintMat);
  chassis.position.set(0, 0.36, 0);
  chassis.castShadow = true;
  bodyGroup.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.32, 1.05), glassMat);
  cabin.position.set(0, 0.68, -0.1);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.22), paintMat);
  spoiler.position.set(0, 0.66, -0.92);
  bodyGroup.add(spoiler);

  [-0.36, 0.36].forEach((hx) => {
    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.05), glowMat);
    headlight.position.set(hx, 0.38, 1.05);
    bodyGroup.add(headlight);
  });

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
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 18), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    wGroup.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.17, 12), rimMat);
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
    metalness: 0.72,
    roughness: 0.28,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    metalness: 0.5,
    roughness: 0.4,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: "#38bdf8",
    metalness: 0.2,
    roughness: 0.08,
    transmission: 0.5,
  });
  const flameMat = new THREE.MeshBasicMaterial({ color: spec.accentColor });

  const fuselage = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.8, 12), hullMat);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.castShadow = true;
  bodyGroup.add(fuselage);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 12), canopyMat);
  canopy.scale.set(0.85, 0.65, 1.8);
  canopy.position.set(0, 0.2, 0.1);
  bodyGroup.add(canopy);

  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.06, 0.55), trimMat);
  wing.position.set(0, 0, -0.22);
  wing.castShadow = true;
  bodyGroup.add(wing);

  const thrusters: THREE.Mesh[] = [];
  [-0.36, 0.36].forEach((tx) => {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.55, 12), hullMat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(tx, -0.02, -0.45);
    bodyGroup.add(pod);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.48, 10), flameMat);
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(tx, -0.02, -0.94);
    bodyGroup.add(flame);
    thrusters.push(flame);
  });

  return { spec, root, bodyGroup, thrusters };
}

function buildCelestialRig(spec: VideoActorSpec): RiggedActor {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const planetMat = new THREE.MeshStandardMaterial({
    color: spec.primaryColor,
    roughness: 0.65,
    metalness: 0.1,
  });
  const ringMat = new THREE.MeshStandardMaterial({
    color: spec.secondaryColor,
    roughness: 0.5,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.8,
  });
  const moonMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    emissive: spec.accentColor,
    emissiveIntensity: 0.25,
    roughness: 0.6,
  });

  const planet = new THREE.Mesh(new THREE.SphereGeometry(0.75, 28, 24), planetMat);
  planet.castShadow = true;
  planet.receiveShadow = true;
  bodyGroup.add(planet);

  const ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.48, 36), ringMat);
  ring.rotation.x = Math.PI / 2.4;
  ring.rotation.y = 0.25;
  bodyGroup.add(ring);

  const orbitMoon = new THREE.Group();
  const moon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 14), moonMat);
  moon.position.set(1.35, 0.25, 0);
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
    else if (p.shape === "torus") geo = new THREE.TorusGeometry(0.5, 0.16, 10, 20);
    else if (p.shape === "capsule") geo = new THREE.CapsuleGeometry(0.4, 0.8, 8, 14);
    else geo = new THREE.SphereGeometry(0.5, 16, 14);

    const mat = new THREE.MeshStandardMaterial({
      color: p.color,
      roughness: 0.42,
      metalness: 0.2,
      emissive: p.emissive ? p.color : "#000000",
      emissiveIntensity: p.emissive ? 0.7 : 0,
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
      opacity: 0.72,
    });
    const shadowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(1.35, 1.35),
      shadowMat
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.015;
    rig.shadowDisc = shadowDisc;
  }

  return rig;
}

function buildPropMesh(prop: VideoPropSpec): THREE.Object3D {
  const group = new THREE.Group();
  const s = prop.scale || 1;
  group.position.set(prop.position[0], prop.position[1], prop.position[2]);
  group.scale.setScalar(s);

  if (prop.kind === "crate") {
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.85, 0.9),
      new THREE.MeshStandardMaterial({ color: "#785134", roughness: 0.78 })
    );
    box.position.y = 0.425;
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);
  } else if (prop.kind === "pillar") {
    const col = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.34, 2.8, 12),
      new THREE.MeshStandardMaterial({ color: "#64748b", roughness: 0.72 })
    );
    col.position.y = 1.4;
    col.castShadow = true;
    group.add(col);
  } else if (prop.kind === "tree") {
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.2, 1.4, 8),
      new THREE.MeshStandardMaterial({ color: "#5c3d2e", roughness: 0.85 })
    );
    trunk.position.y = 0.7;
    trunk.castShadow = true;
    group.add(trunk);
    const leaves = new THREE.Mesh(
      new THREE.ConeGeometry(0.85, 1.7, 9),
      new THREE.MeshStandardMaterial({ color: "#2d6a4f", roughness: 0.75 })
    );
    leaves.position.y = 1.9;
    leaves.castShadow = true;
    group.add(leaves);
  } else if (prop.kind === "lamp") {
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.08, 2.8, 10),
      new THREE.MeshStandardMaterial({ color: "#1e293b", metalness: 0.6, roughness: 0.4 })
    );
    pole.position.y = 1.4;
    group.add(pole);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 12, 10),
      new THREE.MeshStandardMaterial({
        color: "#fde68a",
        emissive: "#fbbf24",
        emissiveIntensity: 1.4,
      })
    );
    bulb.position.y = 2.85;
    group.add(bulb);
  } else if (prop.kind === "fence") {
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.9, 0.14),
      new THREE.MeshStandardMaterial({ color: "#475569", roughness: 0.7 })
    );
    rail.position.y = 0.45;
    rail.castShadow = true;
    group.add(rail);
  } else if (prop.kind === "ring") {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.07, 10, 28),
      new THREE.MeshStandardMaterial({
        color: "#38bdf8",
        emissive: "#38bdf8",
        emissiveIntensity: 0.6,
      })
    );
    ring.position.y = 1.2;
    group.add(ring);
  } else {
    // rock / asteroid
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.55, 0),
      new THREE.MeshStandardMaterial({ color: "#475569", roughness: 0.9 })
    );
    rock.position.y = 0.38;
    rock.castShadow = true;
    group.add(rock);
  }

  return group;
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
  t: number
): {
  position: THREE.Vector3;
  rotationY: number;
  pose: VideoPose;
  poseProgress: number;
  scale: number;
  speed: number;
} {
  if (keyframes.length === 0) {
    return {
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      pose: "idle",
      poseProgress: 0,
      scale: 1,
      speed: 0,
    };
  }
  if (keyframes.length === 1 || t <= keyframes[0].t) {
    const k = keyframes[0];
    return {
      position: new THREE.Vector3(...k.position),
      rotationY: k.rotationY,
      pose: k.pose,
      poseProgress: 0,
      scale: k.scale ?? 1,
      speed: 0,
    };
  }
  const last = keyframes[keyframes.length - 1];
  if (t >= last.t) {
    return {
      position: new THREE.Vector3(...last.position),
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

  const p0 = new THREE.Vector3(...k0.position);
  const p1 = new THREE.Vector3(...k1.position);
  const pos = p0.clone().lerp(p1, u);
  const dist = p0.distanceTo(p1);
  const speed = dist / span;

  return {
    position: pos,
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
  const phase = t * 9.5 + actorIdx * 1.4;
  rig.bodyGroup.position.set(0, 0, 0);
  rig.bodyGroup.rotation.set(0, 0, 0);

  if (rig.spec.archetype === "quadruped") {
    const stride = pose === "run" ? 0.65 : pose === "walk" ? 0.42 : speed > 0.4 ? 0.4 : 0.06;
    if (rig.limbFL && rig.limbFR && rig.limbBL && rig.limbBR) {
      rig.limbFL.rotation.set(Math.sin(phase) * stride, 0, 0);
      rig.limbFR.rotation.set(-Math.sin(phase) * stride, 0, 0);
      rig.limbBL.rotation.set(-Math.sin(phase) * stride, 0, 0);
      rig.limbBR.rotation.set(Math.sin(phase) * stride, 0, 0);
    }

    if (pose === "pounce") {
      rig.bodyGroup.rotation.x = -0.34;
      rig.bodyGroup.position.y = 0.08 + Math.abs(Math.sin(t * 10)) * 0.08;
      if (rig.limbFL && rig.limbFR) {
        rig.limbFL.rotation.x = -0.85;
        rig.limbFR.rotation.x = -0.85;
      }
      if (rig.limbBL && rig.limbBR) {
        rig.limbBL.rotation.x = 0.55;
        rig.limbBR.rotation.x = 0.55;
      }
    } else if (pose === "swipe") {
      const slash = Math.sin(t * 16) * 0.9;
      rig.bodyGroup.rotation.x = -0.22;
      rig.bodyGroup.rotation.z = Math.sin(t * 11) * 0.14;
      if (rig.limbFR) {
        rig.limbFR.rotation.x = -1.2 + slash * 0.5;
        rig.limbFR.rotation.z = -0.35 + slash * 0.35;
      }
      if (rig.limbFL) {
        rig.limbFL.rotation.x = -0.75 - slash * 0.35;
      }
    } else if (pose === "dodge") {
      rig.bodyGroup.position.y = -0.07;
      rig.bodyGroup.rotation.z = 0.28 * (actorIdx % 2 === 0 ? 1 : -1);
      rig.bodyGroup.rotation.x = 0.15;
    } else if (pose === "recoil") {
      rig.bodyGroup.rotation.x = 0.28;
      rig.bodyGroup.rotation.z = Math.sin(t * 18) * 0.12;
      if (rig.headGroup) rig.headGroup.rotation.x = -0.25;
    } else if (pose === "spin") {
      rig.bodyGroup.rotation.y = t * 7.5;
    } else if (pose === "celebrate") {
      rig.bodyGroup.position.y = Math.abs(Math.sin(t * 8)) * 0.22;
      rig.bodyGroup.rotation.x = -0.24;
    } else {
      // Idle/walk breath & head alertness
      rig.bodyGroup.position.y = Math.abs(Math.sin(phase)) * (speed > 0.2 ? 0.045 : 0.01);
    }

    if (rig.headGroup && pose !== "recoil") {
      rig.headGroup.rotation.y = Math.sin(t * 4.2 + actorIdx) * 0.14;
      rig.headGroup.rotation.z = pose === "swipe" ? Math.sin(t * 12) * 0.16 : 0;
    }

    if (rig.tailSegments) {
      rig.tailSegments.forEach((seg, idx) => {
        seg.rotation.z = Math.sin(t * 9.5 + idx * 0.9 + actorIdx) * (pose === "pounce" || pose === "swipe" ? 0.42 : 0.2);
      });
    }
  } else if (rig.spec.archetype === "biped") {
    const stride = pose === "run" ? 0.72 : pose === "walk" ? 0.44 : 0.05;
    if (rig.limbFL && rig.limbFR && rig.limbBL && rig.limbBR) {
      rig.limbBL.rotation.x = Math.sin(phase) * stride;
      rig.limbBR.rotation.x = -Math.sin(phase) * stride;
      rig.limbFL.rotation.x = -Math.sin(phase) * stride;
      rig.limbFR.rotation.x = Math.sin(phase) * stride;
    }
    if (pose === "swipe" || pose === "pounce") {
      if (rig.limbFR) rig.limbFR.rotation.x = -1.45 + Math.sin(t * 16) * 0.6;
      if (rig.limbFL) rig.limbFL.rotation.x = -0.6;
      rig.bodyGroup.rotation.x = 0.18;
    } else if (pose === "recoil") {
      rig.bodyGroup.rotation.x = -0.26;
    } else if (pose === "spin") {
      rig.bodyGroup.rotation.y = t * 7.5;
    } else if (pose === "celebrate") {
      if (rig.limbFL) rig.limbFL.rotation.z = -2.4;
      if (rig.limbFR) rig.limbFR.rotation.z = 2.4;
      rig.bodyGroup.position.y = Math.abs(Math.sin(t * 7)) * 0.2;
    }
  } else if (rig.spec.archetype === "vehicle") {
    rig.wheels?.forEach((w) => {
      w.rotation.x += 0.28 + speed * 0.12;
    });
    rig.bodyGroup.position.y = Math.sin(t * 18) * 0.012;
    if (pose === "spin") rig.bodyGroup.rotation.y = t * 5;
  } else if (rig.spec.archetype === "spacecraft") {
    rig.bodyGroup.rotation.z = Math.sin(t * 2.5 + actorIdx) * 0.22;
    rig.thrusters?.forEach((fl, i) => {
      fl.scale.y = 0.8 + Math.sin(t * 28 + i) * 0.35;
    });
  } else if (rig.spec.archetype === "celestial") {
    rig.bodyGroup.rotation.y = t * 0.45;
    if (rig.orbitMoon) rig.orbitMoon.rotation.y = t * 1.4;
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
  const width = 960;
  const height = 540;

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
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  if (onCanvasMount) {
    onCanvasMount(canvas);
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(sceneSpec.skyColor);
  scene.fog = new THREE.Fog(sceneSpec.skyColor, 14, 34);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = sceneSpec.environment === "deep_space" ? 0.55 : 0.85;

  // Lighting
  const hemi = new THREE.HemisphereLight("#dbeafe", sceneSpec.groundColor, 0.72);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(sceneSpec.keyLightColor, 2.3);
  keyLight.position.set(5.5, 9.5, 6.0);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 28;
  keyLight.shadow.camera.left = -8;
  keyLight.shadow.camera.right = 8;
  keyLight.shadow.camera.top = 8;
  keyLight.shadow.camera.bottom = -8;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight("#93c5fd", 0.9);
  rimLight.position.set(-6, 5, -6);
  scene.add(rimLight);

  // Ground plane (skip solid floor in deep_space, show subtle starfield instead)
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy() || 1);
  if (sceneSpec.environment === "deep_space") {
    const starCount = 320;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      positions[i * 3] = ((i * 73) % 40) - 20;
      positions[i * 3 + 1] = ((i * 41) % 24) - 6;
      positions[i * 3 + 2] = -((i * 29) % 30) - 2;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const starMat = new THREE.PointsMaterial({ color: "#e2e8f0", size: 0.1 });
    scene.add(new THREE.Points(starGeo, starMat));
  } else {
    const groundTex = createProceduralGroundTexture(
      sceneSpec.environment,
      sceneSpec.groundColor,
      anisotropy
    );
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(42, 42),
      new THREE.MeshStandardMaterial({
        map: groundTex,
        roughness: sceneSpec.environment === "neon_city" ? 0.35 : 0.88,
        metalness: sceneSpec.environment === "neon_city" ? 0.25 : 0.05,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // Props
  (sceneSpec.props || []).forEach((p) => {
    scene.add(buildPropMesh(p));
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

    const ring =
      fx.kind === "shockwave"
        ? new THREE.Mesh(new THREE.RingGeometry(0.18, 0.34, 24), fxMat.clone())
        : undefined;
    if (ring) {
      ring.rotation.x = -Math.PI / 2;
      group.add(ring);
    }

    const particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
    const pCount = fx.kind === "shockwave" ? 8 : 14;
    for (let i = 0; i < pCount; i++) {
      const mesh = new THREE.Mesh(
        fx.kind === "dust"
          ? new THREE.SphereGeometry(0.09, 6, 6)
          : new THREE.OctahedronGeometry(0.06, 0),
        fxMat.clone()
      );
      const angle = (i / pCount) * Math.PI * 2;
      const speed = 1.4 + (i % 3) * 0.7;
      particles.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * speed,
          1.2 + (i % 4) * 0.45,
          Math.sin(angle) * speed
        ),
      });
      group.add(mesh);
    }

    scene.add(group);
    return { fx, group, ring, particles, triggered: false };
  });

  const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 80);

  const renderFrameAtTime = (t: number) => {
    const focusCenter = new THREE.Vector3();

    rigs.forEach((rig, idx) => {
      const sample = sampleActorKeyframe(rig.spec.keyframes, t);
      rig.root.position.copy(sample.position);
      rig.root.rotation.y = sample.rotationY;
      rig.root.scale.setScalar((rig.spec.scale || 1) * sample.scale);
      animateRigPose(rig, sample.pose, t, sample.speed, idx);

      if (rig.shadowDisc) {
        rig.shadowDisc.position.set(sample.position.x, 0.015, sample.position.z);
        const hScale = Math.max(0.5, 1 - sample.position.y * 0.22);
        rig.shadowDisc.scale.setScalar(hScale);
      }

      focusCenter.add(sample.position);
    });

    if (rigs.length > 0) {
      focusCenter.divideScalar(rigs.length);
    }
    focusCenter.y = Math.max(0.55, focusCenter.y + 0.5);

    // Impact effects
    let shakeAmt = 0;
    bursts.forEach((b) => {
      const age = t - b.fx.t;
      if (age >= 0 && age <= 0.75) {
        b.group.visible = true;
        const fade = Math.max(0, 1 - age / 0.75);
        if (age < 0.25) {
          shakeAmt = Math.max(shakeAmt, (1 - age / 0.25) * 0.08);
        }
        if (b.ring) {
          b.ring.scale.setScalar(1 + age * 5.2);
          (b.ring.material as THREE.MeshBasicMaterial).opacity = fade * 0.85;
        }
        b.particles.forEach((p) => {
          p.mesh.position.set(
            p.vel.x * age,
            Math.max(0, p.vel.y * age - 2.4 * age * age),
            p.vel.z * age
          );
          p.mesh.scale.setScalar(Math.max(0.05, fade));
          (p.mesh.material as THREE.MeshBasicMaterial).opacity = fade;
        });
      } else {
        b.group.visible = false;
      }
    });

    // Dynamic camera framing
    const dist = sceneSpec.cameraDistance || 5.8;
    const heightBase = sceneSpec.cameraHeight || 2.1;
    let angle = 0;
    let camRadius = dist;
    let camY = heightBase;

    if (sceneSpec.cameraStyle === "orbit") {
      angle = (t / durationSec) * Math.PI * 1.15 - 0.55;
    } else if (sceneSpec.cameraStyle === "action_cuts") {
      const segment = Math.floor(t / 2);
      const cutAngles = [-0.45, 0.55, -0.85, 0.25];
      angle = cutAngles[segment % cutAngles.length] + (t % 2) * 0.14;
      camRadius = segment % 2 === 1 ? dist * 0.82 : dist;
      camY = segment === 2 ? heightBase * 0.8 : heightBase;
    } else if (sceneSpec.cameraStyle === "dramatic_pan") {
      angle = -0.65 + (t / durationSec) * 1.3;
      camY = heightBase + Math.sin((t / durationSec) * Math.PI) * 0.5;
    } else {
      // tracking
      angle = Math.sin(t * 0.45) * 0.35;
    }

    camera.position.set(
      focusCenter.x + Math.sin(angle) * camRadius + (shakeAmt ? Math.sin(t * 70) * shakeAmt : 0),
      camY + (shakeAmt ? Math.cos(t * 65) * shakeAmt : 0),
      focusCenter.z + Math.cos(angle) * camRadius
    );
    camera.lookAt(focusCenter);

    renderer.render(scene, camera);
  };

  // Render frame 0 immediately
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

  // Tier 1: Universal in-browser H.264 MP4 via WebCodecs + mp4-muxer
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

  // Tier 2 / 3: MediaRecorder fallback (native MP4 if supported, otherwise WebM)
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
          videoBitsPerSecond: 2_600_000,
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
