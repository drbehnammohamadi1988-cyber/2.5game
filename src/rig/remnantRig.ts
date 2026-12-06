import * as THREE from 'three';
import type { AnimState, Box3Diagnostics, SlashDirection } from '../store/useGameStore';

export const TARGET_PLAYER_HEIGHT = 1.72;

export interface BaseBoneCache {
  root: THREE.Object3D;
  bones: Map<string, THREE.Bone>;
  restQuats: Map<string, THREE.Quaternion>;
  bindWorldQuats: Map<string, THREE.Quaternion>;
  bindParentWorldQuats: Map<string, THREE.Quaternion>;
  baseScale: number;
  groundOffsetY: number;
}

export interface CloakBoneCache {
  root: THREE.Object3D;
  collarPivot: THREE.Group;
  bones: Map<string, THREE.Bone>;
  restQuats: Map<string, THREE.Quaternion>;
  baseScale: number;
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
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'index_01_r',
  'index_02_r',
  'index_03_r',
  'middle_01_r',
  'middle_02_r',
  'middle_03_r',
  'ring_01_r',
  'ring_02_r',
  'ring_03_r',
  'pinky_01_r',
  'pinky_02_r',
  'pinky_03_r',
  'thumb_01_r',
  'thumb_02_r',
  'thumb_03_r',
  'index_01_l',
  'middle_01_l',
  'ring_01_l',
  'pinky_01_l',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
] as const;

const CLOAK_ROW_NODES = [
  'row_1_1',
  'row_1_2',
  'row_1_3',
  'row_1_4',
  'row_1_tip',
  'row_2_1',
  'row_2_2',
  'row_2_3',
  'row_2_4',
  'row_2_tip',
  'row_3_1',
  'row_3_2',
  'row_3_3',
  'row_3_4',
  'row_3_tip',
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

  baseRoot.scale.setScalar(baseScale);
  baseRoot.position.set(0, 0, 0);
  baseRoot.updateMatrixWorld(true);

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

  const restQuats = new Map<string, THREE.Quaternion>();
  const bindWorldQuats = new Map<string, THREE.Quaternion>();
  const bindParentWorldQuats = new Map<string, THREE.Quaternion>();

  baseRoot.updateMatrixWorld(true);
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
  };
}

export function enhanceBaseMaterials(baseRoot: THREE.Object3D): void {
  baseRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) continue;
      const lower = (std.name || '').toLowerCase();
      if (lower.includes('mask') || lower.includes('ivory') || lower.includes('porcelain')) {
        std.roughness = Math.min(std.roughness ?? 0.5, 0.34);
        std.metalness = Math.max(std.metalness ?? 0, 0.08);
        std.envMapIntensity = 1.45;
      } else {
        std.roughness = Math.min(Math.max(std.roughness ?? 0.5, 0.32), 0.78);
        std.envMapIntensity = 1.25;
      }
      std.needsUpdate = true;
    }
  });
}

export function enhanceCloakMaterials(cloakRoot: THREE.Object3D): void {
  cloakRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) continue;
      // DoubleSide eliminates inner/backface culling through tattered folds & chest cowl
      std.side = THREE.DoubleSide;
      std.roughness = Math.max(std.roughness ?? 0.65, 0.62);
      std.metalness = Math.min(std.metalness ?? 0.1, 0.14);
      std.envMapIntensity = 1.2;
      std.needsUpdate = true;
    }
  });
}

export function enhanceStylusMaterials(stylusRoot: THREE.Object3D): void {
  stylusRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) continue;
      std.roughness = Math.min(std.roughness ?? 0.35, 0.28);
      std.metalness = Math.max(std.metalness ?? 0.25, 0.45);
      std.envMapIntensity = 1.6;
      std.needsUpdate = true;
    }
  });
}

export function measureAssetDiagnostics(
  baseRoot: THREE.Object3D,
  cloakRoot: THREE.Object3D,
  stylusRoot: THREE.Object3D,
): Box3Diagnostics {
  const prevBaseScale = baseRoot.scale.x;
  const prevBasePos = baseRoot.position.y;
  baseRoot.scale.setScalar(1);
  baseRoot.position.set(0, 0, 0);
  baseRoot.updateMatrixWorld(true);

  const bBox = new THREE.Box3().setFromObject(baseRoot, true);
  const cBox = new THREE.Box3().setFromObject(cloakRoot, true);
  const sBox = new THREE.Box3().setFromObject(stylusRoot, true);

  baseRoot.scale.setScalar(prevBaseScale);
  baseRoot.position.y = prevBasePos;
  baseRoot.updateMatrixWorld(true);

  const bSize = bBox.getSize(new THREE.Vector3());
  const cSize = cBox.getSize(new THREE.Vector3());
  const sSize = sBox.getSize(new THREE.Vector3());

  // Proportional cloak scale relative to measured Box3 torso height & shoulder span
  const heightRatio = cSize.y > 0.01 ? bSize.y / cSize.y : 2.0;
  const cloakScale = THREE.MathUtils.clamp(heightRatio * 0.64, 1.18, 1.34);

  // Proportional stylus scale (~0.56m balanced gothic reverse dagger)
  const stylusHeightRatio = sSize.y > 0.01 ? bSize.y / sSize.y : 2.0;
  const stylusScale = THREE.MathUtils.clamp(stylusHeightRatio * 0.295, 0.50, 0.66);

  return {
    baseSize: [bSize.x, bSize.y, bSize.z],
    cloakSize: [cSize.x, cSize.y, cSize.z],
    stylusSize: [sSize.x, sSize.y, sSize.z],
    cloakScale,
    stylusScale,
  };
}

/**
 * Mounts remnant_cloak.glb inside a true collar-origin pivot parented to spine_03.
 * Compensates for both spine_03's bind backward pitch (-0.219 rad) and the cloak's
 * off-center raw collar cavity ((-0.064, +0.295, +0.104)) so chest, clavicles, and
 * shoulders have zero mesh clipping while the cowl frames the mask cleanly.
 */
export function mountCloakToSpine(
  baseCache: BaseBoneCache,
  cloakRoot: THREE.Object3D,
  cloakScale: number,
): CloakBoneCache {
  const spine03 = baseCache.bones.get('spine_03');
  const existing = spine03?.getObjectByName('RemnantCloakAttachment');
  if (existing && existing.parent) {
    existing.parent.remove(existing);
  }

  const spineStabilizer = new THREE.Group();
  spineStabilizer.name = 'RemnantCloakAttachment';
  // spine_03 bind pose tilts backward by ~-12.5 deg (-0.219 rad around X).
  // Counter-pitch by +0.17 rad so the cloak sits plumb over the sternum and back.
  spineStabilizer.rotation.set(0.17, 0, 0);

  const collarPivot = new THREE.Group();
  collarPivot.name = 'RemnantCloakCollarPivot';
  // Anchor collar ring cleanly around lower neck_01 / clavicle level relative to stabilized spine_03
  collarPivot.position.set(0.0, 0.122, -0.014);
  // Subtle lateral/depth mantle expansion encloses shoulder deltoids completely cleanly
  collarPivot.scale.set(cloakScale * 1.09, cloakScale * 0.96, cloakScale * 1.07);

  // Shift cloak mesh inside collarPivot so the inner collar hole centers over spine/deltoids
  cloakRoot.position.set(0.052, -0.292, -0.114);
  cloakRoot.rotation.set(0, 0, 0);
  cloakRoot.scale.setScalar(1);

  collarPivot.add(cloakRoot);
  spineStabilizer.add(collarPivot);

  if (spine03) {
    spine03.add(spineStabilizer);
  } else {
    baseCache.root.add(spineStabilizer);
  }

  const cloakBones = new Map<string, THREE.Bone>();
  const cloakRestQuats = new Map<string, THREE.Quaternion>();
  cloakRoot.traverse((obj) => {
    if ((obj as THREE.Bone).isBone || obj.name.startsWith('row_') || obj.name.startsWith('spine_')) {
      cloakBones.set(obj.name, obj as THREE.Bone);
      cloakRestQuats.set(obj.name, obj.quaternion.clone());
    }
  });

  return {
    root: cloakRoot,
    collarPivot,
    bones: cloakBones,
    restQuats: cloakRestQuats,
    baseScale: cloakScale,
  };
}

/**
 * Mounts remnant_stylus.glb inside hand_r in a clean reverse dagger (icepick) grip:
 * - Bronze cylindrical mid-shaft (Y ≈ +0.145) is seated directly inside the palm tunnel
 *   between the curled fingers and opposing thumb.
 * - Handle butt points forward-outward past the thumb web (~95 deg off forearm),
 *   so the butt NEVER intersects lowerarm_r.
 * - Engraving nib points downward & backward for crisp Metroidvania combat slashes.
 */
export function mountStylusToRightHand(
  baseCache: BaseBoneCache,
  stylusRoot: THREE.Object3D,
  stylusScale: number,
): THREE.Group {
  const handR = baseCache.bones.get('hand_r');
  const existing = handR?.getObjectByName('RemnantStylusGripMount');
  if (existing && existing.parent) {
    existing.parent.remove(existing);
  }

  const gripMount = new THREE.Group();
  gripMount.name = 'RemnantStylusGripMount';
  // Palm tunnel center in hand_r bind basis: seated snugly between curled fingers & thumb
  gripMount.position.set(-0.017, 0.068, 0.032);
  // Reverse dagger angle: ivory butt forward-upward clear of forearm, nib downward-back clear of cape
  gripMount.rotation.set(Math.PI * 0.30, 0.14, -0.20);

  const bladeTwistPivot = new THREE.Group();
  bladeTwistPivot.name = 'RemnantStylusTwist';
  bladeTwistPivot.rotation.set(0, Math.PI * 0.44, 0);

  stylusRoot.scale.setScalar(stylusScale);
  // Center the dark bronze cylindrical collar/grip shaft directly inside the clenched palm
  stylusRoot.position.set(0, -0.115 * stylusScale, 0);
  stylusRoot.rotation.set(0, 0, 0);

  bladeTwistPivot.add(stylusRoot);
  gripMount.add(bladeTwistPivot);

  if (handR) {
    handR.add(gripMount);
  } else {
    baseCache.root.add(gripMount);
  }

  return gripMount;
}

/**
 * Applies a world-space Euler offset relative to each bone's bind orientation,
 * allowing predictable anatomical posing across mismatched rig axis conventions.
 */
function setCharBone(
  cache: BaseBoneCache,
  name: string,
  rx: number,
  ry: number,
  rz: number,
  blend = 1,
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
  const targetLocalQ = _tmpParentInv.multiply(_tmpWorldRot);

  if (blend >= 0.999) {
    bone.quaternion.copy(targetLocalQ);
  } else {
    bone.quaternion.slerp(targetLocalQ, blend);
  }
}

function resetCharPose(cache: BaseBoneCache): void {
  for (const name of CHAR_BONES) {
    const bone = cache.bones.get(name);
    const restQ = cache.restQuats.get(name);
    if (bone && restQ) bone.quaternion.copy(restQ);
  }
}

/**
 * Anatomically curls all right-hand finger bones inward around the cylindrical
 * stylus shaft (+Z / slightly +X in bind frame closes fingers toward palm, while
 * negative Z/X closes thumb across the front of the shaft & index finger).
 */
function applyStylusFingerGrip(cache: BaseBoneCache, tightness = 1.0): void {
  const s = tightness;
  // Main 438-vertex finger block (middle_01..03_r): curl inward (+Z & subtle +Y/-X wrap)
  setCharBone(cache, 'middle_01_r', -0.08 * s, 0.14 * s, 0.78 * s);
  setCharBone(cache, 'middle_02_r', -0.06 * s, 0.12 * s, 0.96 * s);
  setCharBone(cache, 'middle_03_r', -0.04 * s, 0.10 * s, 0.82 * s);

  // Auxiliary edge finger bones weighted along palm outer ridge
  setCharBone(cache, 'index_01_r', -0.08 * s, 0.18 * s, 0.72 * s);
  setCharBone(cache, 'index_02_r', -0.06 * s, 0.16 * s, 0.88 * s);
  setCharBone(cache, 'index_03_r', -0.04 * s, 0.12 * s, 0.75 * s);

  setCharBone(cache, 'ring_01_r', -0.08 * s, 0.14 * s, 0.82 * s);
  setCharBone(cache, 'ring_02_r', -0.06 * s, 0.12 * s, 0.96 * s);
  setCharBone(cache, 'ring_03_r', -0.04 * s, 0.10 * s, 0.80 * s);

  setCharBone(cache, 'pinky_01_r', -0.08 * s, 0.10 * s, 0.84 * s);
  setCharBone(cache, 'pinky_02_r', -0.06 * s, 0.08 * s, 0.92 * s);
  setCharBone(cache, 'pinky_03_r', -0.04 * s, 0.06 * s, 0.78 * s);

  // Opposing thumb wraps across front (-X/-Z) to brace the shaft firmly against palm
  setCharBone(cache, 'thumb_01_r', -0.24 * s, -0.34 * s, -0.38 * s);
  setCharBone(cache, 'thumb_02_r', -0.34 * s, -0.22 * s, -0.46 * s);
  setCharBone(cache, 'thumb_03_r', -0.28 * s, -0.16 * s, -0.42 * s);
}

function applyRelaxedLeftFingers(cache: BaseBoneCache): void {
  setCharBone(cache, 'index_01_l', 0, 0, -0.26);
  setCharBone(cache, 'middle_01_l', 0, 0, -0.32);
  setCharBone(cache, 'ring_01_l', 0, 0, -0.36);
  setCharBone(cache, 'pinky_01_l', 0, 0, -0.40);
}

export function applyCharacterPose(
  cache: BaseBoneCache,
  animState: AnimState,
  time: number,
  slashProgress: number,
  slashDirection: SlashDirection,
): void {
  resetCharPose(cache);
  applyStylusFingerGrip(cache, 1.0);
  applyRelaxedLeftFingers(cache);

  if (animState === 'Idle') {
    const breath = Math.sin(time * 2.0);
    const sway = Math.sin(time * 1.15);

    setCharBone(cache, 'pelvis', 0.02, sway * 0.035, 0.0);
    setCharBone(cache, 'spine_01', 0.03 + breath * 0.014, 0, 0);
    setCharBone(cache, 'spine_02', 0.035 + breath * 0.016, 0, 0);
    setCharBone(cache, 'spine_03', 0.025 + breath * 0.018, 0, 0);
    setCharBone(cache, 'neck_01', -0.02, -sway * 0.03, 0);
    setCharBone(cache, 'head', 0.04 + breath * 0.012, -0.06 + sway * 0.04, 0.02);

    // Slight inward adduction keeps shoulders tucked gracefully beneath the cloak drape
    setCharBone(cache, 'clavicle_l', 0, 0, -0.07);
    setCharBone(cache, 'upperarm_l', 0.06 + breath * 0.02, 0.12, 0.12);
    setCharBone(cache, 'lowerarm_l', -0.26 - breath * 0.03, 0, 0);
    setCharBone(cache, 'hand_l', 0, 0, 0.08);

    // Poised gothic reverse-dagger readiness on right arm (shoulder sits cleanly under cape mantle)
    setCharBone(cache, 'clavicle_r', 0, 0, 0.04);
    setCharBone(cache, 'upperarm_r', 0.06 - breath * 0.02, -0.12, -0.10);
    setCharBone(cache, 'lowerarm_r', -0.78 + breath * 0.03, 0.12, 0.08);
    setCharBone(cache, 'hand_r', -0.12, -0.18, 0.08);

    // Balanced asymmetrical stance
    setCharBone(cache, 'thigh_l', -0.08, 0.08, -0.03);
    setCharBone(cache, 'calf_l', 0.12, 0, 0);
    setCharBone(cache, 'foot_l', -0.04, 0, 0);

    setCharBone(cache, 'thigh_r', 0.06, -0.08, 0.03);
    setCharBone(cache, 'calf_r', 0.08, 0, 0);
    setCharBone(cache, 'foot_r', -0.10, 0, 0);
    return;
  }

  if (animState === 'Walk') {
    const w = time * 6.2;
    const s = Math.sin(w);
    const c = Math.cos(w);

    setCharBone(cache, 'pelvis', 0.05, s * 0.14, c * 0.04);
    setCharBone(cache, 'spine_01', 0.08, -s * 0.08, 0);
    setCharBone(cache, 'spine_02', 0.07, -s * 0.09, 0);
    setCharBone(cache, 'spine_03', 0.05, -s * 0.10, 0);
    setCharBone(cache, 'neck_01', -0.05, s * 0.08, 0);
    setCharBone(cache, 'head', -0.04, s * 0.06, 0);

    // Left arm natural swing
    setCharBone(cache, 'clavicle_l', 0, -s * 0.05, -0.06);
    setCharBone(cache, 'upperarm_l', s * 0.42 + 0.06, 0.12, 0.18);
    setCharBone(cache, 'lowerarm_l', -0.35 - Math.max(0, s) * 0.28, 0, 0);

    // Right stylus arm counter-swing while holding weapon clear of cape hem & shoulder
    setCharBone(cache, 'clavicle_r', 0, s * 0.04, 0.04);
    setCharBone(cache, 'upperarm_r', -s * 0.30 + 0.08, -0.14, -0.12);
    setCharBone(cache, 'lowerarm_r', -0.74 - Math.max(0, -s) * 0.22, 0.12, 0.08);
    setCharBone(cache, 'hand_r', -0.12, -0.18, 0.08);

    // Left & Right stride cycle
    const thighL = -s * 0.48;
    const calfL = Math.max(0, c) * 0.68 + 0.10;
    const thighR = s * 0.48;
    const calfR = Math.max(0, -c) * 0.68 + 0.10;

    setCharBone(cache, 'thigh_l', thighL, 0.04, -0.02);
    setCharBone(cache, 'calf_l', calfL, 0, 0);
    setCharBone(cache, 'foot_l', -thighL * 0.45 - calfL * 0.35, 0, 0);

    setCharBone(cache, 'thigh_r', thighR, -0.04, 0.02);
    setCharBone(cache, 'calf_r', calfR, 0, 0);
    setCharBone(cache, 'foot_r', -thighR * 0.45 - calfR * 0.35, 0, 0);
    return;
  }

  if (animState === 'Dash') {
    const hover = Math.sin(time * 18.0) * 0.04;

    setCharBone(cache, 'pelvis', 0.36 + hover, -0.16, 0.05);
    setCharBone(cache, 'spine_01', 0.22, 0.08, 0);
    setCharBone(cache, 'spine_02', 0.20, 0.08, 0);
    setCharBone(cache, 'spine_03', 0.18, 0.06, 0);
    setCharBone(cache, 'neck_01', -0.22, -0.06, 0);
    setCharBone(cache, 'head', -0.28, -0.04, 0);

    // Trailing aerodynamic ink dash arms
    setCharBone(cache, 'clavicle_l', 0, -0.12, -0.05);
    setCharBone(cache, 'upperarm_l', 0.88, 0.18, 0.22);
    setCharBone(cache, 'lowerarm_l', -0.28, 0, 0);

    setCharBone(cache, 'clavicle_r', 0, 0.10, 0.06);
    setCharBone(cache, 'upperarm_r', 0.92, -0.16, -0.26);
    setCharBone(cache, 'lowerarm_r', -0.34, 0.10, 0.12);
    setCharBone(cache, 'hand_r', -0.26, -0.14, 0.08);

    // Tucked lead knee & trailing back leg
    setCharBone(cache, 'thigh_l', -0.78, 0.04, -0.04);
    setCharBone(cache, 'calf_l', 1.15, 0, 0);
    setCharBone(cache, 'foot_l', 0.25, 0, 0);

    setCharBone(cache, 'thigh_r', 0.56, -0.04, 0.04);
    setCharBone(cache, 'calf_r', 0.42, 0, 0);
    setCharBone(cache, 'foot_r', 0.32, 0, 0);
    return;
  }

  // 'Slash' (4-directional calligraphic arc: anticipation -> whip-strike -> follow-through)
  const p = slashProgress;
  let torsoYaw = 0;
  let torsoPitch = 0;
  let armSwingX = 0;
  let armSwingY = 0;
  let armSwingZ = 0;
  let forearmX = -0.6;
  let wristTilt = 0;

  // Compute anticipation vs active slash curve
  const k = p < 0.22 ? -p / 0.22 : Math.min(1, (p - 0.22) / 0.32);

  if (slashDirection === 'Right' || slashDirection === 'Left') {
    torsoYaw = k * 0.58;
    torsoPitch = 0.14 + Math.max(0, k) * 0.12;
    armSwingX = -0.35 + k * -0.95;
    armSwingY = -0.55 + k * 1.45;
    armSwingZ = -0.72 + k * 0.38;
    forearmX = -0.78 + Math.max(0, k) * 0.48;
    wristTilt = k * 0.45;
  } else if (slashDirection === 'Up') {
    torsoYaw = k * 0.24;
    torsoPitch = -0.10 - Math.max(0, k) * 0.14;
    armSwingX = 0.25 - k * 2.15;
    armSwingY = -0.22 + k * 0.36;
    armSwingZ = -0.45 - Math.max(0, k) * 0.24;
    forearmX = -0.64 + Math.max(0, k) * 0.36;
    wristTilt = -0.25;
  } else {
    // Downward pogo thrust
    torsoYaw = k * 0.20;
    torsoPitch = 0.28 + Math.max(0, k) * 0.22;
    armSwingX = -1.25 + k * 1.85;
    armSwingY = -0.12 + k * 0.22;
    armSwingZ = -0.32;
    forearmX = -0.45;
    wristTilt = 0.55;
  }

  setCharBone(cache, 'pelvis', torsoPitch * 0.5, torsoYaw * 0.35, 0);
  setCharBone(cache, 'spine_01', torsoPitch * 0.4, torsoYaw * 0.35, 0);
  setCharBone(cache, 'spine_02', torsoPitch * 0.3, torsoYaw * 0.30, 0);
  setCharBone(cache, 'spine_03', torsoPitch * 0.3, torsoYaw * 0.25, 0);
  setCharBone(cache, 'neck_01', -torsoPitch * 0.3, -torsoYaw * 0.5, 0);
  setCharBone(cache, 'head', -torsoPitch * 0.25, -torsoYaw * 0.35, 0);

  setCharBone(cache, 'clavicle_l', 0, -0.18, -0.06);
  setCharBone(cache, 'upperarm_l', 0.48, -0.22, 0.34);
  setCharBone(cache, 'lowerarm_l', -0.42, 0, 0);

  setCharBone(cache, 'clavicle_r', 0, 0.14, 0.08);
  setCharBone(cache, 'upperarm_r', armSwingX, armSwingY, armSwingZ);
  setCharBone(cache, 'lowerarm_r', forearmX, 0.14, 0.10);
  setCharBone(cache, 'hand_r', -0.12 + wristTilt, -0.18, 0.12);

  setCharBone(cache, 'thigh_l', -0.28, 0.08, -0.04);
  setCharBone(cache, 'calf_l', 0.46, 0, 0);
  setCharBone(cache, 'foot_l', -0.18, 0, 0);

  setCharBone(cache, 'thigh_r', 0.22, -0.08, 0.04);
  setCharBone(cache, 'calf_r', 0.32, 0, 0);
  setCharBone(cache, 'foot_r', -0.24, 0, 0);
}

/**
 * Animates the cloak collar pivot & 22 internal cloth bones (spine_1..3, row_1..3)
 * using layered traveling sine waves driven by wind intensity and animation state.
 * Collar origin stays anchored around the neck so billowing never pushes into chest.
 */
const _tmpInv = new THREE.Quaternion();

export function animateCloakBones(
  cloakCache: CloakBoneCache,
  animState: AnimState,
  time: number,
  windIntensity: number,
  slashProgress: number,
): void {
  const isDash = animState === 'Dash';
  const isWalk = animState === 'Walk';
  const isSlash = animState === 'Slash';

  const stateEnergy = isDash ? 2.2 : isSlash ? 1.65 : isWalk ? 1.35 : 0.75;
  const effWind = Math.max(0.12, windIntensity) * stateEnergy;
  const freq = isDash ? 8.2 : isWalk ? 5.2 : 2.8;

  // Keep collarPivot almost stationary at chest/clavicles (tiny sway only)
  const slashImpulse = isSlash ? Math.sin(slashProgress * Math.PI) : 0;
  cloakCache.collarPivot.rotation.set(
    THREE.MathUtils.clamp(0.015 + Math.sin(time * freq * 0.6) * 0.012 * windIntensity, -0.02, 0.045),
    slashImpulse * 0.06,
    Math.cos(time * freq * 0.52) * 0.015 * Math.min(1.5, windIntensity),
  );

  // Subtle upper-back fold wave on row_3_1, counter-rotated on row_3_2 so front chest cowl stays locked
  const r31 = cloakCache.bones.get('row_3_1');
  const r31Rest = cloakCache.restQuats.get('row_3_1');
  const r32 = cloakCache.bones.get('row_3_2');
  const r32Rest = cloakCache.restQuats.get('row_3_2');
  const backFoldAngle =
    (isDash ? 0.14 : isWalk ? 0.05 : 0.02) +
    Math.sin(time * freq * 0.9) * 0.035 * Math.min(2.0, effWind);
  if (r31 && r31Rest) {
    _tmpEuler.set(backFoldAngle, Math.cos(time * freq * 0.7) * 0.02 * effWind, 0);
    _tmpWorldDelta.setFromEuler(_tmpEuler);
    r31.quaternion.copy(r31Rest).multiply(_tmpWorldDelta);
    if (r32 && r32Rest) {
      _tmpInv.copy(_tmpWorldDelta).invert();
      r32.quaternion.copy(r32Rest).multiply(_tmpInv);
    }
  }

  // Keep row_3_3 and row_3_4 (91k front cowl verts) cleanly locked against torso chest
  for (const lockedName of ['row_3_3', 'row_3_4'] as const) {
    const bone = cloakCache.bones.get(lockedName);
    const rest = cloakCache.restQuats.get(lockedName);
    if (bone && rest) bone.quaternion.copy(rest);
  }

  // Mid-back wing (row_2_1..4): coherent gentle wave prevents double-layer cloth pinch
  for (let col = 1; col <= 4; col++) {
    const name = `row_2_${col}`;
    const bone = cloakCache.bones.get(name);
    const rest = cloakCache.restQuats.get(name);
    if (!bone || !rest) continue;

    const phase = time * freq - col * 0.45;
    const sweepBack = (isDash ? 0.11 : isWalk ? 0.045 : 0.015) * (0.6 + windIntensity * 0.35);
    const pitchBack = sweepBack + Math.sin(phase) * 0.024 * effWind;
    const yawBack = col >= 3 ? sweepBack * 0.45 + Math.cos(phase * 0.85) * 0.02 * effWind : 0;
    const roll = Math.sin(phase * 1.1) * 0.016 * effWind;

    _tmpEuler.set(pitchBack, yawBack, roll);
    bone.quaternion.copy(rest).multiply(_tmpWorldDelta.setFromEuler(_tmpEuler));
  }

  // Bottom hem skirts (row_1_1..4): coherent traveling wave on lower cape hem
  for (let col = 1; col <= 4; col++) {
    const name = `row_1_${col}`;
    const bone = cloakCache.bones.get(name);
    const rest = cloakCache.restQuats.get(name);
    if (!bone || !rest) continue;

    const phase = time * freq - col * 0.55 + 1.1;
    const hemLift = (isDash ? 0.16 : isWalk ? 0.06 : 0.022) * (0.55 + windIntensity * 0.4);
    const pitchBack = hemLift + Math.sin(phase) * 0.04 * effWind + slashImpulse * 0.025;
    const dirSign = col <= 2 ? -1 : 1;
    const yawFlare = dirSign * (hemLift * 0.4 + Math.cos(phase * 0.9) * 0.024 * effWind);
    const roll = Math.sin(phase * 1.2) * 0.02 * effWind;

    _tmpEuler.set(pitchBack, yawFlare, roll);
    bone.quaternion.copy(rest).multiply(_tmpWorldDelta.setFromEuler(_tmpEuler));
  }

  // Keep spine_1..3 barely grazing so parent chest transform never dives into armor
  for (let i = 1; i <= 3; i++) {
    const bone = cloakCache.bones.get(`spine_${i}`);
    const rest = cloakCache.restQuats.get(`spine_${i}`);
    if (!bone || !rest) continue;
    const w = i === 1 ? 0.022 : 0.01;
    _tmpEuler.set(Math.sin(time * freq - i) * w * Math.min(2, effWind), 0, 0);
    bone.quaternion.copy(rest).multiply(_tmpWorldDelta.setFromEuler(_tmpEuler));
  }

  void CLOAK_ROW_NODES;
}
