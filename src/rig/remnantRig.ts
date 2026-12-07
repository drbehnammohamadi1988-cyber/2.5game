import * as THREE from 'three';
import type { LocomotionAnim } from '../store/useGameStore';

export const TARGET_PLAYER_HEIGHT = 1.72;

export interface BaseBoneCache {
  root: THREE.Object3D;
  bones: Map<string, THREE.Bone>;
  restQuats: Map<string, THREE.Quaternion>;
  bindWorldQuats: Map<string, THREE.Quaternion>;
  bindParentWorldQuats: Map<string, THREE.Quaternion>;
  baseScale: number;
  groundOffsetY: number;
  centerOffsetX: number;
  centerOffsetZ: number;
  baseSize: [number, number, number];
}

const CHAR_BONES = [
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'index_01_l',
  'middle_01_l',
  'ring_01_l',
  'pinky_01_l',
  'thumb_01_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'index_01_r',
  'middle_01_r',
  'ring_01_r',
  'pinky_01_r',
  'thumb_01_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
  // Separated scarf & clothing bone chains
  'scarf_a0',
  'scarf_a1',
  'scarf_a2',
  'scarf_a3',
  'scarf_b0',
  'scarf_b1',
  'scarf_b2',
  'scarf_b3',
  'coat_back_0',
  'coat_back_1',
  'coat_back_2',
  'coat_skirt_l',
  'coat_skirt_r',
  'coat_front',
] as const;

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpWorldDelta = new THREE.Quaternion();
const _tmpWorldRot = new THREE.Quaternion();
const _tmpParentInv = new THREE.Quaternion();

export function buildBaseBoneCache(baseRoot: THREE.Object3D): BaseBoneCache {
  baseRoot.scale.setScalar(1);
  baseRoot.position.set(0, 0, 0);
  baseRoot.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(baseRoot, true);
  const size = box.getSize(new THREE.Vector3());
  const baseScale = size.y > 0.01 ? TARGET_PLAYER_HEIGHT / size.y : 1.0;
  const groundOffsetY = -box.min.y * baseScale;

  const bones = new Map<string, THREE.Bone>();
  baseRoot.traverse((obj) => {
    if ((obj as THREE.Bone).isBone && !bones.has(obj.name)) {
      bones.set(obj.name, obj as THREE.Bone);
    }
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
    }
  });

  const pelvisPos = new THREE.Vector3();
  const pelvisBone = bones.get('pelvis');
  if (pelvisBone) {
    pelvisBone.getWorldPosition(pelvisPos);
  }

  baseRoot.scale.setScalar(baseScale);
  baseRoot.position.set(0, 0, 0);
  baseRoot.updateMatrixWorld(true);

  const restQuats = new Map<string, THREE.Quaternion>();
  const bindWorldQuats = new Map<string, THREE.Quaternion>();
  const bindParentWorldQuats = new Map<string, THREE.Quaternion>();

  for (const [name, bone] of bones) {
    restQuats.set(name, bone.quaternion.clone());
    const wq = new THREE.Quaternion();
    bone.getWorldQuaternion(wq);
    bindWorldQuats.set(name, wq);

    const pq = new THREE.Quaternion();
    if (bone.parent) {
      bone.parent.getWorldQuaternion(pq);
    }
    bindParentWorldQuats.set(name, pq);
  }

  return {
    root: baseRoot,
    bones,
    restQuats,
    bindWorldQuats,
    bindParentWorldQuats,
    baseScale,
    groundOffsetY,
    centerOffsetX: -pelvisPos.x * baseScale,
    centerOffsetZ: -pelvisPos.z * baseScale,
    baseSize: [size.x, size.y, size.z],
  };
}

/**
 * Sets matte, softly lit painterly material properties on the character body
 * and separated scarf/coat cloth without harsh metallic specular glare.
 */
export function enhanceCharacterMaterials(baseRoot: THREE.Object3D): void {
  baseRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) continue;
      std.side = THREE.DoubleSide;
      const lower = (std.name || '').toLowerCase();
      if (lower.includes('cloth')) {
        std.roughness = Math.max(std.roughness ?? 0.8, 0.82);
        std.metalness = Math.min(std.metalness ?? 0.05, 0.04);
        std.envMapIntensity = 0.22;
      } else {
        std.roughness = Math.max(std.roughness ?? 0.65, 0.68);
        std.metalness = Math.min(std.metalness ?? 0.12, 0.10);
        std.envMapIntensity = 0.28;
      }
      std.needsUpdate = true;
    }
  });
}

function setCharBone(
  cache: BaseBoneCache,
  name: string,
  rx: number,
  ry: number,
  rz: number,
): void {
  const bone = cache.bones.get(name);
  const restQ = cache.restQuats.get(name);
  const bindWorldQ = cache.bindWorldQuats.get(name);
  const parentWorldQ = cache.bindParentWorldQuats.get(name);
  if (!bone || !restQ || !bindWorldQ || !parentWorldQ) return;

  _tmpEuler.set(rx, ry, rz, 'YXZ');
  _tmpWorldDelta.setFromEuler(_tmpEuler);
  _tmpWorldRot.copy(_tmpWorldDelta).multiply(bindWorldQ);
  _tmpParentInv.copy(parentWorldQ).invert();
  bone.quaternion.copy(_tmpParentInv.multiply(_tmpWorldRot));
}

function resetCharPose(cache: BaseBoneCache): void {
  for (const name of CHAR_BONES) {
    const bone = cache.bones.get(name);
    const restQ = cache.restQuats.get(name);
    if (bone && restQ) bone.quaternion.copy(restQ);
  }
}

function applyNaturalRelaxedHands(cache: BaseBoneCache, time: number, curlScale = 1.0): void {
  const fingerSway = Math.sin(time * 2.6) * 0.04;
  for (const [f, base] of [
    ['index', 0.24],
    ['middle', 0.30],
    ['ring', 0.36],
    ['pinky', 0.42],
  ] as const) {
    setCharBone(cache, `${f}_01_l`, 0, 0, -(base + fingerSway) * curlScale);
    setCharBone(cache, `${f}_01_r`, 0, 0, (base - fingerSway) * curlScale);
  }
  setCharBone(cache, 'thumb_01_l', -0.14, 0, 0.18 * curlScale);
  setCharBone(cache, 'thumb_01_r', -0.14, 0, -0.18 * curlScale);
}

/**
 * Pure Locomotion Procedural Animation Rig (Idle, Walk, Run, Jump, Dash)
 * with subtle organic breathing, narrow natural gait, and landing squash.
 */
export function applyLocomotionPose(
  cache: BaseBoneCache,
  anim: LocomotionAnim,
  time: number,
  vx: number,
  vy: number,
  landSquash: number,
): void {
  resetCharPose(cache);
  applyNaturalRelaxedHands(cache, time, anim === 'Run' || anim === 'Dash' ? 1.45 : 1.0);

  // Subtle landing knee absorption overlay
  const sq = THREE.MathUtils.clamp(landSquash, 0, 1);

  if (anim === 'Idle') {
    const breath = Math.sin(time * 2.1);
    const slowSway = Math.sin(time * 1.05);
    const headLook = Math.sin(time * 0.85);

    setCharBone(cache, 'pelvis', 0.02 + sq * 0.08, slowSway * 0.035, Math.cos(time * 1.05) * 0.014);
    setCharBone(cache, 'spine_01', 0.02 + breath * 0.015 + sq * 0.05, 0, 0);
    setCharBone(cache, 'spine_02', 0.02 + breath * 0.018, 0, 0);
    setCharBone(cache, 'spine_03', 0.015 + breath * 0.020, 0, 0);
    setCharBone(cache, 'neck_01', -0.02 - breath * 0.012, headLook * 0.04, 0);
    setCharBone(cache, 'head', 0.03 + breath * 0.014, headLook * 0.075, Math.sin(time * 0.65) * 0.025);

    // Narrow natural standing alignment (pulls flared A-pose thigh_l inward cleanly)
    setCharBone(cache, 'thigh_l', -0.06 - sq * 0.18, 0.04, -0.135);
    setCharBone(cache, 'calf_l', 0.10 + sq * 0.36, 0, 0.09);
    setCharBone(cache, 'foot_l', -0.04 - sq * 0.16, 0, 0);

    setCharBone(cache, 'thigh_r', 0.05 - sq * 0.16, -0.04, 0.065);
    setCharBone(cache, 'calf_r', 0.08 + sq * 0.34, 0, -0.045);
    setCharBone(cache, 'foot_r', -0.10 - sq * 0.16, 0, 0);

    // Arms hanging relaxed closely by sides with delicate wrist/elbow life
    setCharBone(cache, 'clavicle_l', 0, 0, -0.06 + breath * 0.015);
    setCharBone(cache, 'upperarm_l', 0.06 + breath * 0.025, 0.06, -0.14);
    setCharBone(cache, 'lowerarm_l', -0.22 - breath * 0.035, 0, 0);
    setCharBone(cache, 'hand_l', 0.04 * breath, 0, 0.08);

    setCharBone(cache, 'clavicle_r', 0, 0, 0.06 - breath * 0.015);
    setCharBone(cache, 'upperarm_r', 0.08 - breath * 0.025, -0.06, 0.10);
    setCharBone(cache, 'lowerarm_r', -0.24 - breath * 0.035, 0, 0);
    setCharBone(cache, 'hand_r', -0.04 * breath, 0, -0.08);
    return;
  }

  if (anim === 'Walk') {
    const w = time * 5.6;
    const s = Math.sin(w);
    const c = Math.cos(w);

    setCharBone(cache, 'pelvis', 0.05, s * 0.09, c * 0.022);
    setCharBone(cache, 'spine_01', 0.04, -s * 0.06, 0);
    setCharBone(cache, 'spine_02', 0.04, -s * 0.07, 0);
    setCharBone(cache, 'spine_03', 0.035, -s * 0.08, 0);
    setCharBone(cache, 'neck_01', -0.03, s * 0.06, 0);
    setCharBone(cache, 'head', -0.03, s * 0.05, Math.cos(w * 0.5) * 0.015);

    const thighL = -s * 0.44;
    const calfL = Math.max(0, c) * 0.62 + 0.12;
    const thighR = s * 0.44;
    const calfR = Math.max(0, -c) * 0.62 + 0.12;

    // Narrow parallel stride (no wide-legged splay!)
    setCharBone(cache, 'thigh_l', thighL, 0.02, -0.145);
    setCharBone(cache, 'calf_l', calfL, 0, 0.10);
    setCharBone(cache, 'foot_l', -thighL * 0.45 - calfL * 0.36, 0, 0);

    setCharBone(cache, 'thigh_r', thighR, -0.02, 0.065);
    setCharBone(cache, 'calf_r', calfR, 0, -0.045);
    setCharBone(cache, 'foot_r', -thighR * 0.45 - calfR * 0.36, 0, 0);

    // Natural slim shoulder/arm counter-swing
    setCharBone(cache, 'clavicle_l', 0, -s * 0.05, -0.06);
    setCharBone(cache, 'upperarm_l', s * 0.36 + 0.05, 0.05, -0.13);
    setCharBone(cache, 'lowerarm_l', -0.28 - Math.max(0, s) * 0.22, 0, 0);

    setCharBone(cache, 'clavicle_r', 0, s * 0.05, 0.06);
    setCharBone(cache, 'upperarm_r', -s * 0.36 + 0.05, -0.05, 0.10);
    setCharBone(cache, 'lowerarm_r', -0.28 - Math.max(0, -s) * 0.22, 0, 0);
    return;
  }

  if (anim === 'Run') {
    const r = time * 10.8;
    const s = Math.sin(r);
    const c = Math.cos(r);

    // Distinct athletic sprint lean + snappy hip drive
    setCharBone(cache, 'pelvis', 0.20, s * 0.14, c * 0.032);
    setCharBone(cache, 'spine_01', 0.08, -s * 0.10, 0);
    setCharBone(cache, 'spine_02', 0.07, -s * 0.11, 0);
    setCharBone(cache, 'spine_03', 0.06, -s * 0.12, 0);
    setCharBone(cache, 'neck_01', -0.10, s * 0.10, 0);
    setCharBone(cache, 'head', -0.16, s * 0.07, 0);

    const thighL = -s * 0.78 - 0.10;
    const calfL = Math.max(0, c) * 1.15 + 0.16;
    const thighR = s * 0.78 - 0.10;
    const calfR = Math.max(0, -c) * 1.15 + 0.16;

    setCharBone(cache, 'thigh_l', thighL, 0.02, -0.14);
    setCharBone(cache, 'calf_l', calfL, 0, 0.10);
    setCharBone(cache, 'foot_l', -thighL * 0.35 - calfL * 0.32 + 0.10, 0, 0);

    setCharBone(cache, 'thigh_r', thighR, -0.02, 0.07);
    setCharBone(cache, 'calf_r', calfR, 0, -0.05);
    setCharBone(cache, 'foot_r', -thighR * 0.35 - calfR * 0.32 + 0.10, 0, 0);

    // Bent runner arms pumping tightly fore/aft beside torso
    setCharBone(cache, 'clavicle_l', 0, -s * 0.10, -0.05);
    setCharBone(cache, 'upperarm_l', s * 0.72 + 0.12, 0.08, -0.12);
    setCharBone(cache, 'lowerarm_l', -1.08 - Math.max(0, -s) * 0.28, 0, 0);

    setCharBone(cache, 'clavicle_r', 0, s * 0.10, 0.05);
    setCharBone(cache, 'upperarm_r', -s * 0.72 + 0.12, -0.08, 0.09);
    setCharBone(cache, 'lowerarm_r', -1.08 - Math.max(0, s) * 0.28, 0, 0);
    return;
  }

  if (anim === 'Jump') {
    // When vy ~ 0 in static preview override, animate smooth rhythmic airborne hover-arc
    const effVy = Math.abs(vy) > 0.05 ? vy : Math.cos(time * 2.8) * 10.0;
    const rise = THREE.MathUtils.clamp(effVy / 14.0, -1, 1); // +1 up, -1 down
    const sway = Math.sin(time * 4.5) * 0.04;

    setCharBone(cache, 'pelvis', rise > 0 ? -0.04 : 0.14, 0.06, sway * 0.5);
    setCharBone(cache, 'spine_01', rise > 0 ? -0.04 : 0.06, 0, 0);
    setCharBone(cache, 'spine_02', rise > 0 ? -0.03 : 0.05, 0, 0);
    setCharBone(cache, 'spine_03', 0.02, 0, 0);
    setCharBone(cache, 'neck_01', rise > 0 ? 0.02 : -0.08, 0, 0);
    setCharBone(cache, 'head', rise > 0 ? -0.08 : 0.10, 0, 0);

    // Ascending: high tucked knee + trailing leg. Falling: knees lower ready for impact
    const tuck = THREE.MathUtils.clamp((rise + 1) * 0.5, 0, 1);
    setCharBone(cache, 'thigh_l', THREE.MathUtils.lerp(-0.34, -0.82, tuck), 0.04, -0.13);
    setCharBone(cache, 'calf_l', THREE.MathUtils.lerp(0.52, 1.24, tuck), 0, 0.09);
    setCharBone(cache, 'foot_l', 0.26, 0, 0);

    setCharBone(cache, 'thigh_r', THREE.MathUtils.lerp(0.16, 0.34, tuck), -0.04, 0.06);
    setCharBone(cache, 'calf_r', THREE.MathUtils.lerp(0.32, 0.54, tuck), 0, -0.04);
    setCharBone(cache, 'foot_r', 0.34, 0, 0);

    // Arms lift out gently for airborne poise
    const armOut = THREE.MathUtils.lerp(-0.38, -0.22, tuck);
    setCharBone(cache, 'clavicle_l', 0, 0, -0.10);
    setCharBone(cache, 'upperarm_l', 0.24 + sway, 0.10, armOut);
    setCharBone(cache, 'lowerarm_l', -0.48, 0, 0);

    setCharBone(cache, 'clavicle_r', 0, 0, 0.10);
    setCharBone(cache, 'upperarm_r', 0.20 - sway, -0.10, -armOut);
    setCharBone(cache, 'lowerarm_r', -0.45, 0, 0);
    return;
  }

  // 'Dash'
  const hover = Math.sin(time * 22.0) * 0.025;
  setCharBone(cache, 'pelvis', 0.34 + hover, -0.10, 0.02);
  setCharBone(cache, 'spine_01', 0.14, 0.05, 0);
  setCharBone(cache, 'spine_02', 0.12, 0.05, 0);
  setCharBone(cache, 'spine_03', 0.08, 0.04, 0);
  setCharBone(cache, 'neck_01', -0.06, -0.04, 0);
  setCharBone(cache, 'head', -0.26, -0.03, 0);

  setCharBone(cache, 'thigh_l', -0.86, 0.02, -0.13);
  setCharBone(cache, 'calf_l', 1.28, 0, 0.09);
  setCharBone(cache, 'foot_l', 0.32, 0, 0);

  setCharBone(cache, 'thigh_r', 0.72, -0.02, 0.06);
  setCharBone(cache, 'calf_r', 0.28, 0, -0.04);
  setCharBone(cache, 'foot_r', 0.44, 0, 0);

  setCharBone(cache, 'clavicle_l', 0, -0.10, -0.06);
  setCharBone(cache, 'upperarm_l', 0.88, 0.14, 0.06);
  setCharBone(cache, 'lowerarm_l', -0.24, 0, 0);

  setCharBone(cache, 'clavicle_r', 0, 0.10, 0.06);
  setCharBone(cache, 'upperarm_r', 0.90, -0.14, -0.06);
  setCharBone(cache, 'lowerarm_r', -0.24, 0, 0);

  void vx;
}

/**
 * Triple-layered procedural micro-motion for the 14 newly rigged Scarf (`scarf_a0..3`,
 * `scarf_b0..3`) and Clothing (`coat_back_0..2`, `coat_skirt_l/r`, `coat_front`) chains.
 * Combines velocity aerodynamic drag, traveling S-wave ripples, and high-frequency silk flutter.
 */
export function animateScarfAndCloth(
  cache: BaseBoneCache,
  anim: LocomotionAnim,
  time: number,
  windIntensity: number,
  vx: number,
  vy: number,
): void {
  const speedRatio =
    anim === 'Dash'
      ? 1.85
      : anim === 'Run'
        ? 1.25
        : anim === 'Jump'
          ? 0.95
          : anim === 'Walk'
            ? 0.62
            : Math.min(1.4, Math.abs(vx) / 5.31 + 0.28);

  const effWind = Math.max(0.25, windIntensity) * (0.48 + speedRatio * 0.85);
  const baseFreq = anim === 'Dash' ? 12.5 : anim === 'Run' ? 9.4 : anim === 'Walk' ? 5.8 : 2.8;
  const microFreq = baseFreq * 2.35;

  const effVy = anim === 'Jump' && Math.abs(vy) < 0.05 ? Math.cos(time * 2.8) * 10 : vy;
  const airUpLift = THREE.MathUtils.clamp(-effVy * 0.025, -0.26, 0.42);
  const strideBob =
    anim === 'Run'
      ? Math.abs(Math.sin(time * 10.8)) * 0.08
      : anim === 'Walk'
        ? Math.abs(Math.sin(time * 5.6)) * 0.045
        : 0;

  // 1) Upper & Lower Scarf Chains (`scarf_a0..3` & `scarf_b0..3`) — fine organic waves!
  for (let chain = 0; chain < 2; chain++) {
    const prefix = chain === 0 ? 'scarf_a' : 'scarf_b';
    const phaseShift = chain * 0.95;

    for (let i = 0; i <= 3; i++) {
      const k = (i + 1) / 4; // root delicate -> tail tip rich micro-motion
      const phase = time * baseFreq - i * 0.72 + phaseShift;
      const finePhase = time * microFreq - i * 1.15 + phaseShift * 1.7;

      // Primary aerodynamic sweep backward (-Z via +Y rotation) & gravity droop/lift
      const gravityHang = anim === 'Idle' ? -0.04 * k : anim === 'Walk' ? 0.03 * k : 0.12 * k;
      const sweepYaw =
        (anim === 'Dash' ? 0.28 : anim === 'Run' ? 0.18 : anim === 'Walk' ? 0.10 : 0.05) * k +
        effWind * 0.055 * k +
        Math.sin(phase) * 0.085 * k * effWind +
        Math.sin(finePhase) * 0.030 * k * effWind;

      const liftRoll =
        gravityHang +
        airUpLift * 0.38 * k +
        strideBob * k * 0.62 +
        Math.cos(phase * 0.88) * 0.082 * k * effWind +
        Math.cos(finePhase * 1.12) * 0.034 * k * effWind;

      const flutterPitch =
        Math.sin(phase * 1.18) * 0.060 * k * effWind +
        Math.sin(finePhase * 1.37) * 0.026 * k * effWind;

      setCharBone(cache, `${prefix}${i}`, flutterPitch, sweepYaw, liftRoll);
    }
  }

  // 2) Coat Back Mantle (`coat_back_0..2`)
  for (let i = 0; i <= 2; i++) {
    const k = i === 0 ? 0.32 : i === 1 ? 0.72 : 1.0;
    const phase = time * baseFreq - i * 0.82 + 0.4;
    const fine = time * microFreq - i * 1.25;

    const dragLift =
      (anim === 'Dash' ? 0.38 : anim === 'Run' ? 0.24 : anim === 'Walk' ? 0.10 : 0.02) * k +
      Math.max(-0.08, airUpLift * 0.55) * k +
      strideBob * k;

    const pitchBack =
      dragLift +
      Math.sin(phase) * 0.055 * k * effWind +
      Math.sin(fine) * 0.022 * k * effWind;
    const yawSway = Math.cos(phase * 0.85) * 0.036 * k * effWind;
    const rollRipple = Math.sin(fine * 0.92) * 0.018 * k * effWind;

    setCharBone(cache, `coat_back_${i}`, pitchBack, yawSway, rollRipple);
  }

  // 3) Side & Front Coat Skirts (`coat_skirt_l`, `coat_skirt_r`, `coat_front`) — clear moving knees cleanly!
  const gaitClock = anim === 'Run' ? time * 10.8 : anim === 'Walk' ? time * 5.6 : time * 2.4;
  const strideSin = anim === 'Run' || anim === 'Walk' ? Math.sin(gaitClock) : 0;
  const baseSkirtBack =
    anim === 'Dash' ? 0.30 : anim === 'Run' ? 0.16 : anim === 'Walk' ? 0.07 : 0.02;

  const microRippleA = Math.sin(time * microFreq) * 0.018 * effWind;
  const microRippleB = Math.cos(time * microFreq * 1.15) * 0.018 * effWind;

  setCharBone(
    cache,
    'coat_skirt_l',
    baseSkirtBack + Math.max(0, -strideSin) * 0.18 + Math.max(0, airUpLift * 0.3) + microRippleA,
    0,
    -0.05 - Math.max(0, airUpLift * 0.2) - Math.abs(microRippleB),
  );
  setCharBone(
    cache,
    'coat_skirt_r',
    baseSkirtBack + Math.max(0, strideSin) * 0.18 + Math.max(0, airUpLift * 0.3) + microRippleB,
    0,
    0.05 + Math.max(0, airUpLift * 0.2) + Math.abs(microRippleA),
  );
  setCharBone(
    cache,
    'coat_front',
    -0.03 - strideBob * 0.6 - Math.max(0, airUpLift * 0.25) + microRippleA * 0.8,
    strideSin * 0.04,
    0,
  );
}
