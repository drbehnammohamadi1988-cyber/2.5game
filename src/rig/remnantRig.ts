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
  centerOffsetX: number;
  centerOffsetZ: number;
}

export interface SpearRigMount {
  gripMount: THREE.Group;
  orientPivot: THREE.Group;
  leftHandTarget: THREE.Object3D;
  spearScale: number;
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
  'index_02_l',
  'index_03_l',
  'middle_01_l',
  'middle_02_l',
  'middle_03_l',
  'ring_01_l',
  'ring_02_l',
  'ring_03_l',
  'pinky_01_l',
  'pinky_02_l',
  'pinky_03_l',
  'thumb_01_l',
  'thumb_02_l',
  'thumb_03_l',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
  // Separated & re-rigged dynamic cloak bone chains
  'cloak_wing_0',
  'cloak_wing_1',
  'cloak_wing_2',
  'cloak_wing_3',
  'cloak_back_0',
  'cloak_back_1',
  'cloak_skirt_l',
  'cloak_skirt_r',
] as const;

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpWorldDelta = new THREE.Quaternion();
const _tmpWorldRot = new THREE.Quaternion();
const _tmpParentInv = new THREE.Quaternion();

const _ikShoulder = new THREE.Vector3();
const _ikElbow = new THREE.Vector3();
const _ikWrist = new THREE.Vector3();
const _ikTarget = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikU = new THREE.Vector3();
const _ikV = new THREE.Vector3();
const _ikAxis = new THREE.Vector3();
const _ikQuat = new THREE.Quaternion();
const _ikParentWorld = new THREE.Quaternion();
const _ikWorldBind = new THREE.Quaternion();
const _ikRefDir = new THREE.Vector3();
const _ikWantedDir = new THREE.Vector3();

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

  // Center character horizontally on spine/pelvis instead of geometric wing width
  const pelvisPos = new THREE.Vector3();
  const pelvisBone = bones.get('pelvis');
  if (pelvisBone) {
    pelvisBone.getWorldPosition(pelvisPos);
  }
  const centerOffsetX = -pelvisPos.x * baseScale;
  const centerOffsetZ = -pelvisPos.z * baseScale;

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
    centerOffsetX,
    centerOffsetZ,
  };
}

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
      if (lower.includes('cloak')) {
        std.roughness = Math.max(std.roughness ?? 0.65, 0.58);
        std.metalness = Math.min(std.metalness ?? 0.15, 0.18);
        std.envMapIntensity = 1.15;
      } else {
        std.roughness = Math.min(Math.max(std.roughness ?? 0.5, 0.34), 0.78);
        std.envMapIntensity = 1.28;
      }
      std.needsUpdate = true;
    }
  });
}

export function enhanceSpearMaterials(spearRoot: THREE.Object3D): void {
  spearRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) continue;
      std.side = THREE.DoubleSide;
      std.roughness = Math.min(std.roughness ?? 0.38, 0.32);
      std.metalness = Math.max(std.metalness ?? 0.25, 0.38);
      std.envMapIntensity = 1.5;
      std.needsUpdate = true;
    }
  });
}

export function measureCharacterDiagnostics(
  baseRoot: THREE.Object3D,
  spearRoot: THREE.Object3D,
  bonesCount: number,
): Box3Diagnostics {
  const prevScale = baseRoot.scale.x;
  baseRoot.scale.setScalar(1);
  baseRoot.updateMatrixWorld(true);
  const bBox = new THREE.Box3().setFromObject(baseRoot, true);
  baseRoot.scale.setScalar(prevScale);
  baseRoot.updateMatrixWorld(true);

  const sBox = new THREE.Box3().setFromObject(spearRoot, true);
  const bSize = bBox.getSize(new THREE.Vector3());
  const sSize = sBox.getSize(new THREE.Vector3());

  // Spear raw span along X is 2.00; scale to ~0.72 inside raw char (~1.44 units = sleek lance)
  const rawLength = Math.max(sSize.x, sSize.y, 0.1);
  const spearScale = THREE.MathUtils.clamp((bSize.y * 0.72) / rawLength, 0.62, 0.80);

  return {
    baseSize: [bSize.x, bSize.y, bSize.z],
    spearSize: [sSize.x, sSize.y, sSize.z],
    spearScale,
    cloakJoints: bonesCount,
  };
}

/**
 * Mounts remnant_spear.glb into hand_r's palm tunnel:
 * - Raw spear nib lies along -X, pommel along +X, shaft centerline at Y = +0.120.
 * - Shifting spear by (-0.18, -0.120, 0) puts the lower-mid shaft right in hand_r's palm,
 *   while attaching `leftHandTarget` further toward the nib (-X) so heavy two-handed
 *   slashes clamp `hand_l` cleanly onto the upper grip shaft via 2-bone IK!
 */
export function mountSpearToRightHand(
  baseCache: BaseBoneCache,
  spearRoot: THREE.Object3D,
  spearScale: number,
): SpearRigMount {
  const handR = baseCache.bones.get('hand_r');
  const existing = handR?.getObjectByName('RemnantSpearGripMount');
  if (existing && existing.parent) {
    existing.parent.remove(existing);
  }

  const gripMount = new THREE.Group();
  gripMount.name = 'RemnantSpearGripMount';
  // Exact hand_r local palm tunnel center
  gripMount.position.set(-0.002, 0.058, 0.017);

  const orientPivot = new THREE.Group();
  orientPivot.name = 'RemnantSpearOrientPivot';
  // Rotate raw spear (-X = nib, +X = butt) so +Z local = forward/nib and -Z = butt
  orientPivot.rotation.set(0, Math.PI * 0.5, 0);

  const scaledRoot = new THREE.Group();
  scaledRoot.scale.setScalar(spearScale);
  // Shift along spear X so grip point (+0.16) sits squarely in hand_r palm;
  // align shaft cylinder centerline (Y = +0.120, Z = -0.004) to pivot (0,0,0)
  spearRoot.position.set(-0.16, -0.12, 0.004);
  spearRoot.rotation.set(0, 0, 0);
  spearRoot.scale.setScalar(1);

  // Target node for two-handed heavy cleave left hand grip (~0.24 units ahead of hand_r on shaft)
  const leftHandTarget = new THREE.Object3D();
  leftHandTarget.name = 'LeftHandSpearGripTarget';
  leftHandTarget.position.set(-0.16, 0.12, -0.004);
  spearRoot.add(leftHandTarget);

  scaledRoot.add(spearRoot);
  orientPivot.add(scaledRoot);
  gripMount.add(orientPivot);

  if (handR) {
    handR.add(gripMount);
  } else {
    baseCache.root.add(gripMount);
  }

  return {
    gripMount,
    orientPivot,
    leftHandTarget,
    spearScale,
  };
}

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

function applyRightHandGrip(cache: BaseBoneCache, tightness = 1.0): void {
  const s = tightness;
  for (const f of ['index', 'middle', 'ring', 'pinky'] as const) {
    setCharBone(cache, `${f}_01_r`, -0.05 * s, 0.12 * s, 0.85 * s);
    setCharBone(cache, `${f}_02_r`, -0.04 * s, 0.10 * s, 1.05 * s);
    setCharBone(cache, `${f}_03_r`, -0.03 * s, 0.08 * s, 0.85 * s);
  }
  setCharBone(cache, 'thumb_01_r', -0.32 * s, -0.22 * s, -0.45 * s);
  setCharBone(cache, 'thumb_02_r', -0.38 * s, -0.18 * s, -0.52 * s);
  setCharBone(cache, 'thumb_03_r', -0.28 * s, -0.12 * s, -0.44 * s);
}

function applyLeftHandGrip(cache: BaseBoneCache, gripBlend: number): void {
  if (gripBlend <= 0.05) {
    // Relaxed natural gothic drape on open left hand
    setCharBone(cache, 'index_01_l', 0, 0, -0.22);
    setCharBone(cache, 'middle_01_l', 0, 0, -0.28);
    setCharBone(cache, 'ring_01_l', 0, 0, -0.34);
    setCharBone(cache, 'pinky_01_l', 0, 0, -0.38);
    return;
  }
  const s = gripBlend;
  for (const f of ['index', 'middle', 'ring', 'pinky'] as const) {
    setCharBone(cache, `${f}_01_l`, -0.05 * s, -0.12 * s, -0.88 * s);
    setCharBone(cache, `${f}_02_l`, -0.04 * s, -0.10 * s, -1.06 * s);
    setCharBone(cache, `${f}_03_l`, -0.03 * s, -0.08 * s, -0.86 * s);
  }
  setCharBone(cache, 'thumb_01_l', -0.32 * s, 0.22 * s, 0.45 * s);
  setCharBone(cache, 'thumb_02_l', -0.38 * s, 0.18 * s, 0.52 * s);
  setCharBone(cache, 'thumb_03_l', -0.28 * s, 0.12 * s, 0.44 * s);
}

/**
 * Two-bone analytical IK for the left arm (`upperarm_l` -> `lowerarm_l` -> `hand_l`)
 * so `hand_l` clamps directly onto the spear shaft during the Heavy 2H Attack.
 */
function solveLeftArmTwoBoneIK(
  cache: BaseBoneCache,
  spearMount: SpearRigMount,
  palmTargetOffsetWorld: number,
): void {
  const upper = cache.bones.get('upperarm_l');
  const lower = cache.bones.get('lowerarm_l');
  const hand = cache.bones.get('hand_l');
  const handR = cache.bones.get('hand_r');
  if (!upper || !lower || !hand || !handR) return;

  cache.root.updateMatrixWorld(true);
  upper.getWorldPosition(_ikShoulder);
  lower.getWorldPosition(_ikElbow);
  hand.getWorldPosition(_ikWrist);
  spearMount.leftHandTarget.getWorldPosition(_ikTarget);

  // Pull wrist target slightly back along forearm/elbow offset so palm (0.05m past wrist) lands on shaft
  const len1 = _ikShoulder.distanceTo(_ikElbow);
  const len2 = _ikElbow.distanceTo(_ikWrist);
  if (len1 < 0.01 || len2 < 0.01) return;

  const totalMax = (len1 + len2) * 0.992;
  _ikU.subVectors(_ikTarget, _ikShoulder);
  let dist = _ikU.length();
  if (dist > totalMax) {
    _ikTarget.copy(_ikShoulder).addScaledVector(_ikU.normalize(), totalMax);
    dist = totalMax;
  }
  dist = Math.max(Math.abs(len1 - len2) + 0.01, dist);

  // Pole vector drives left elbow comfortably down/outward (+X, -Y, -Z back)
  _ikPole.set(_ikShoulder.x + 0.28, _ikShoulder.y - 0.32, _ikShoulder.z - 0.18);

  // Law of cosines for upperarm angle
  const cosAngle = THREE.MathUtils.clamp(
    (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist),
    -1,
    1,
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  const dirST = _ikU.subVectors(_ikTarget, _ikShoulder).normalize();
  // Bend plane perpendicular projected onto pole
  const toPole = _ikV.subVectors(_ikPole, _ikShoulder);
  toPole.addScaledVector(dirST, -toPole.dot(dirST));
  if (toPole.lengthSq() < 1e-6) toPole.set(1, -1, 0);
  toPole.normalize();

  // Solved world elbow position
  _ikElbow
    .copy(_ikShoulder)
    .addScaledVector(dirST, len1 * cosAngle)
    .addScaledVector(toPole, len1 * sinAngle);

  // Aim upperarm_l -> solved elbow (+Y bone axis points distally along arm!)
  cache.root.updateMatrixWorld(true);
  upper.parent?.getWorldQuaternion(_ikParentWorld);
  const bindUpperWorld = cache.bindWorldQuats.get('upperarm_l');
  if (bindUpperWorld) {
    _ikRefDir.set(0, 1, 0).applyQuaternion(bindUpperWorld).normalize();
    _ikWantedDir.subVectors(_ikElbow, _ikShoulder).normalize();
    _ikQuat.setFromUnitVectors(_ikRefDir, _ikWantedDir);
    _ikWorldBind.copy(_ikQuat).multiply(bindUpperWorld);
    upper.quaternion.copy(_ikParentWorld.invert().multiply(_ikWorldBind));
  }

  // Aim lowerarm_l -> target wrist (offset slightly back from shaft center by palm radius)
  cache.root.updateMatrixWorld(true);
  lower.getWorldPosition(_ikElbow);
  const wristAim = _ikTarget
    .clone()
    .addScaledVector(
      _ikAxis.subVectors(_ikElbow, _ikTarget).normalize(),
      palmTargetOffsetWorld,
    );

  lower.parent?.getWorldQuaternion(_ikParentWorld);
  const bindLowerWorld = cache.bindWorldQuats.get('lowerarm_l');
  if (bindLowerWorld) {
    _ikRefDir.set(0, 1, 0).applyQuaternion(bindLowerWorld).normalize();
    _ikWantedDir.subVectors(wristAim, _ikElbow).normalize();
    _ikQuat.setFromUnitVectors(_ikRefDir, _ikWantedDir);
    _ikWorldBind.copy(_ikQuat).multiply(bindLowerWorld);
    lower.quaternion.copy(_ikParentWorld.invert().multiply(_ikWorldBind));
  }

  // Align hand_l gently inline with forearm & curl palm inward onto spear shaft
  cache.root.updateMatrixWorld(true);
  hand.parent?.getWorldQuaternion(_ikParentWorld);
  const bindHandWorld = cache.bindWorldQuats.get('hand_l');
  if (bindHandWorld) {
    _ikRefDir.set(0, 1, 0).applyQuaternion(bindHandWorld).normalize();
    _ikWantedDir.subVectors(_ikTarget, _ikElbow).normalize();
    _ikQuat.setFromUnitVectors(_ikRefDir, _ikWantedDir);
    _ikWorldBind.copy(_ikQuat).multiply(bindHandWorld);
    hand.quaternion.copy(_ikParentWorld.invert().multiply(_ikWorldBind));
  }
}

export function applyCharacterPose(
  cache: BaseBoneCache,
  spearMount: SpearRigMount,
  animState: AnimState,
  time: number,
  slashProgress: number,
  slashDirection: SlashDirection,
): void {
  resetCharPose(cache);
  applyRightHandGrip(cache, 1.0);
  applyLeftHandGrip(cache, animState === 'Heavy 2H' ? 1.0 : 0.0);

  // Default spear grip orientation: sleek forward/down diagonal guard (+Z forward, slight downward pitch)
  spearMount.orientPivot.rotation.set(-0.24, Math.PI * 0.5, 0.05);

  if (animState === 'Idle') {
    const breath = Math.sin(time * 2.0);
    const sway = Math.sin(time * 1.15);

    setCharBone(cache, 'pelvis', 0.02, sway * 0.03, 0.0);
    setCharBone(cache, 'spine_01', 0.02 + breath * 0.012, 0, 0);
    setCharBone(cache, 'spine_02', 0.025 + breath * 0.014, 0, 0);
    setCharBone(cache, 'spine_03', 0.02 + breath * 0.016, 0, 0);
    setCharBone(cache, 'neck_01', -0.02, -sway * 0.025, 0);
    setCharBone(cache, 'head', 0.04 + breath * 0.01, -0.05 + sway * 0.03, 0.02);

    // Narrow poised stance (pull out splayed right thigh slightly inward toward midline)
    setCharBone(cache, 'thigh_l', -0.06, 0.04, -0.065);
    setCharBone(cache, 'calf_l', 0.10, 0, 0.055);
    setCharBone(cache, 'foot_l', -0.04, 0, 0);

    setCharBone(cache, 'thigh_r', 0.05, -0.04, 0.075);
    setCharBone(cache, 'calf_r', 0.08, 0, -0.045);
    setCharBone(cache, 'foot_r', -0.10, 0, 0);

    // Poised arms holding calligraphy spear at right hip, left hand relaxed
    setCharBone(cache, 'clavicle_l', 0, 0, -0.04);
    setCharBone(cache, 'upperarm_l', 0.06 + breath * 0.015, 0.10, -0.05);
    setCharBone(cache, 'lowerarm_l', -0.26 - breath * 0.02, 0, 0);
    setCharBone(cache, 'hand_l', 0, 0, 0.05);

    setCharBone(cache, 'clavicle_r', 0, 0, 0.04);
    setCharBone(cache, 'upperarm_r', 0.16 - breath * 0.015, -0.12, 0.04);
    setCharBone(cache, 'lowerarm_r', -0.66 + breath * 0.02, 0.10, 0.04);
    setCharBone(cache, 'hand_r', -0.08, -0.14, 0.06);
    spearMount.orientPivot.rotation.set(-0.18, Math.PI * 0.46, 0.14);
    return;
  }

  if (animState === 'Walk') {
    // Sleek narrow gothic catwalk/stalking stride ("نه گشاد گشاد"):
    // legs stay tightly adducted in sagittal Z-Y lane with fluid knee/ankle roll.
    const w = time * 6.0;
    const s = Math.sin(w);
    const c = Math.cos(w);

    setCharBone(cache, 'pelvis', 0.05, s * 0.11, c * 0.02);
    setCharBone(cache, 'spine_01', 0.05, -s * 0.07, 0);
    setCharBone(cache, 'spine_02', 0.05, -s * 0.08, 0);
    setCharBone(cache, 'spine_03', 0.04, -s * 0.09, 0);
    setCharBone(cache, 'neck_01', -0.04, s * 0.07, 0);
    setCharBone(cache, 'head', -0.04, s * 0.05, 0);

    // Narrow thigh adduction (-0.085 on L, +0.095 on R) keeps ankles close to midline!
    const thighL = -s * 0.52;
    const calfL = Math.max(0, c) * 0.68 + 0.14;
    const thighR = s * 0.52;
    const calfR = Math.max(0, -c) * 0.68 + 0.14;

    setCharBone(cache, 'thigh_l', thighL, 0.02, -0.085);
    setCharBone(cache, 'calf_l', calfL, 0, 0.065);
    setCharBone(cache, 'foot_l', -thighL * 0.48 - calfL * 0.36, 0, 0);

    setCharBone(cache, 'thigh_r', thighR, -0.02, 0.095);
    setCharBone(cache, 'calf_r', calfR, 0, -0.055);
    setCharBone(cache, 'foot_r', -thighR * 0.48 - calfR * 0.36, 0, 0);

    // Natural slim counter-swing (arms stay tucked close to flanks, zero elbow flaring)
    setCharBone(cache, 'clavicle_l', 0, -s * 0.04, -0.04);
    setCharBone(cache, 'upperarm_l', s * 0.38 + 0.04, 0.08, -0.06);
    setCharBone(cache, 'lowerarm_l', -0.34 - Math.max(0, s) * 0.24, 0, 0);

    setCharBone(cache, 'clavicle_r', 0, s * 0.04, 0.04);
    setCharBone(cache, 'upperarm_r', -s * 0.28 + 0.14, -0.10, 0.04);
    setCharBone(cache, 'lowerarm_r', -0.62 - Math.max(0, -s) * 0.18, 0.10, 0.04);
    setCharBone(cache, 'hand_r', -0.06, -0.14, 0.06);
    spearMount.orientPivot.rotation.set(-0.14, Math.PI * 0.46, 0.16);
    return;
  }

  if (animState === 'Dash') {
    const hover = Math.sin(time * 18.0) * 0.035;

    // Compact aerodynamic forward dash without stretching the neck out of cowl
    setCharBone(cache, 'pelvis', 0.24 + hover, -0.14, 0.03);
    setCharBone(cache, 'spine_01', 0.14, 0.06, 0);
    setCharBone(cache, 'spine_02', 0.12, 0.06, 0);
    setCharBone(cache, 'spine_03', 0.08, 0.05, 0);
    setCharBone(cache, 'neck_01', 0.02, -0.05, 0);
    setCharBone(cache, 'head', -0.24, -0.04, 0);

    // Narrow tucked dragoon dash legs
    setCharBone(cache, 'thigh_l', -0.68, 0.02, -0.075);
    setCharBone(cache, 'calf_l', 1.08, 0, 0.05);
    setCharBone(cache, 'foot_l', 0.25, 0, 0);

    setCharBone(cache, 'thigh_r', 0.56, -0.02, 0.075);
    setCharBone(cache, 'calf_r', 0.36, 0, -0.04);
    setCharBone(cache, 'foot_r', 0.32, 0, 0);

    setCharBone(cache, 'clavicle_l', 0, -0.10, -0.04);
    setCharBone(cache, 'upperarm_l', 0.82, 0.14, 0.10);
    setCharBone(cache, 'lowerarm_l', -0.26, 0, 0);

    // Right arm swept back holding spear streamlined horizontally/backward behind flank
    setCharBone(cache, 'clavicle_r', 0, 0.08, 0.05);
    setCharBone(cache, 'upperarm_r', 0.78, -0.14, -0.10);
    setCharBone(cache, 'lowerarm_r', -0.26, 0.08, 0.08);
    setCharBone(cache, 'hand_r', -0.58, -0.12, 0.06);
    spearMount.orientPivot.rotation.set(0.38, Math.PI * 0.48, 0.04);
    return;
  }

  if (animState === 'Heavy 2H') {
    // Flagship Heavy Two-Handed Attack ("دو دستی میگیره نیزه قلمی رو"):
    // Broad, sweeping horizontal-diagonal two-handed spear cleave across the front chest plane!
    const p = slashProgress;
    let k: number;
    if (p < 0.30) {
      k = -THREE.MathUtils.smoothstep(p, 0, 0.30);
    } else if (p < 0.62) {
      const s = THREE.MathUtils.smoothstep(p, 0.30, 0.62);
      k = -1 + s * 2;
    } else {
      const f = THREE.MathUtils.smoothstep(p, 0.62, 1.0);
      k = 1.0 - f * 0.20;
    }

    const torsoYaw = k * 0.62;
    const torsoPitch = 0.10 + Math.max(0, k) * 0.20 - Math.max(0, -k) * 0.04;

    setCharBone(cache, 'pelvis', torsoPitch * 0.5, torsoYaw * 0.35, 0);
    setCharBone(cache, 'spine_01', torsoPitch * 0.4, torsoYaw * 0.30, 0);
    setCharBone(cache, 'spine_02', torsoPitch * 0.4, torsoYaw * 0.28, 0);
    setCharBone(cache, 'spine_03', torsoPitch * 0.4, torsoYaw * 0.24, 0);
    setCharBone(cache, 'neck_01', -torsoPitch * 0.35, -torsoYaw * 0.55, 0);
    setCharBone(cache, 'head', -torsoPitch * 0.2, -torsoYaw * 0.40, 0);

    // Braced warrior lunge stance
    setCharBone(cache, 'thigh_l', -0.46 - Math.max(0, k) * 0.14, 0.04, -0.06);
    setCharBone(cache, 'calf_l', 0.64 + Math.max(0, k) * 0.18, 0, 0.045);
    setCharBone(cache, 'foot_l', -0.18, 0, 0);

    setCharBone(cache, 'thigh_r', 0.38 + Math.max(0, k) * 0.10, -0.04, 0.065);
    setCharBone(cache, 'calf_r', 0.24, 0, -0.04);
    setCharBone(cache, 'foot_r', -0.22, 0, 0);

    // Sweeps horizontally-diagonally across chest/waist height so spear cleaves broad & cinematic!
    const armRX = -0.58 - Math.sin(k * Math.PI * 0.5) * 0.18;
    const armRY = 0.08 + k * 0.62;
    const armRZ = 0.24 + k * 0.18;

    setCharBone(cache, 'clavicle_r', 0.06, 0.18 + k * 0.18, 0.06);
    setCharBone(cache, 'upperarm_r', armRX, armRY, armRZ);
    setCharBone(cache, 'lowerarm_r', -0.78 + Math.max(0, k) * 0.22, 0.28, 0.14);
    setCharBone(cache, 'hand_r', -0.06, 0.18 + k * 0.42, 0.12);

    // Horizontal-diagonal sweep pitch: windup aimed right/up -> cleave sweeps flat across front!
    spearMount.orientPivot.rotation.set(
      0.16 - k * 0.14,
      Math.PI * 0.24 + k * 0.54,
      0.18 - k * 0.38,
    );

    // Left clavicle leans forward-inward & analytical IK locks hand_l tightly to spear shaft!
    setCharBone(cache, 'clavicle_l', 0.12, -0.26 + Math.max(0, k) * 0.20, -0.06);
    solveLeftArmTwoBoneIK(cache, spearMount, 0.052);
    return;
  }

  // Light 'Slash' (4-directional calligraphic thrust/cut)
  const p = slashProgress;
  const k = p < 0.22 ? -p / 0.22 : Math.min(1, (p - 0.22) / 0.32);

  let torsoYaw = 0;
  let torsoPitch = 0;
  let armSwingX = 0;
  let armSwingY = 0;
  let armSwingZ = 0;
  let forearmX = -0.6;
  let wristTilt = 0;

  if (slashDirection === 'Right' || slashDirection === 'Left') {
    torsoYaw = k * 0.54;
    torsoPitch = 0.12 + Math.max(0, k) * 0.12;
    armSwingX = -0.35 - k * 0.90;
    armSwingY = -0.50 + k * 1.35;
    armSwingZ = -0.35 + k * 0.26;
    forearmX = -0.72 + Math.max(0, k) * 0.45;
    wristTilt = k * 0.38;
  } else if (slashDirection === 'Up') {
    torsoYaw = k * 0.22;
    torsoPitch = -0.10 - Math.max(0, k) * 0.12;
    armSwingX = 0.22 - k * 2.05;
    armSwingY = -0.20 + k * 0.32;
    armSwingZ = -0.22 - Math.max(0, k) * 0.18;
    forearmX = -0.58 + Math.max(0, k) * 0.32;
    wristTilt = -0.22;
  } else {
    torsoYaw = k * 0.18;
    torsoPitch = 0.26 + Math.max(0, k) * 0.20;
    armSwingX = -1.20 + k * 1.75;
    armSwingY = -0.12 + k * 0.20;
    armSwingZ = -0.18;
    forearmX = -0.44;
    wristTilt = 0.48;
  }

  setCharBone(cache, 'pelvis', torsoPitch * 0.5, torsoYaw * 0.35, 0);
  setCharBone(cache, 'spine_01', torsoPitch * 0.4, torsoYaw * 0.35, 0);
  setCharBone(cache, 'spine_02', torsoPitch * 0.3, torsoYaw * 0.30, 0);
  setCharBone(cache, 'spine_03', torsoPitch * 0.3, torsoYaw * 0.25, 0);
  setCharBone(cache, 'neck_01', -torsoPitch * 0.3, -torsoYaw * 0.5, 0);
  setCharBone(cache, 'head', -torsoPitch * 0.25, -torsoYaw * 0.35, 0);

  setCharBone(cache, 'clavicle_l', 0, -0.14, -0.05);
  setCharBone(cache, 'upperarm_l', 0.42, -0.18, 0.18);
  setCharBone(cache, 'lowerarm_l', -0.40, 0, 0);

  setCharBone(cache, 'clavicle_r', 0, 0.12, 0.06);
  setCharBone(cache, 'upperarm_r', armSwingX, armSwingY, armSwingZ);
  setCharBone(cache, 'lowerarm_r', forearmX, 0.12, 0.08);
  setCharBone(cache, 'hand_r', -0.10 + wristTilt, -0.15, 0.10);

  setCharBone(cache, 'thigh_l', -0.26, 0.04, -0.06);
  setCharBone(cache, 'calf_l', 0.42, 0, 0.05);
  setCharBone(cache, 'foot_l', -0.16, 0, 0);

  setCharBone(cache, 'thigh_r', 0.20, -0.04, 0.06);
  setCharBone(cache, 'calf_r', 0.28, 0, -0.04);
  setCharBone(cache, 'foot_r', -0.22, 0, 0);
}

/**
 * Animates the 8 newly-rigged independent cloak bone chains (`cloak_wing_0..3`,
 * `cloak_back_0..1`, `cloak_skirt_l`, `cloak_skirt_r`) cleanly in world-aligned frames
 * so the flowing cloak trails dynamically in Walk, Dash, Slash, Heavy 2H, and Wind.
 */
export function animateSeparatedCloakBones(
  cache: BaseBoneCache,
  animState: AnimState,
  time: number,
  windIntensity: number,
  slashProgress: number,
): void {
  const isDash = animState === 'Dash';
  const isWalk = animState === 'Walk';
  const isHeavy = animState === 'Heavy 2H';
  const isSlash = animState === 'Slash' || isHeavy;

  const energy = isDash ? 2.6 : isHeavy ? 2.1 : isSlash ? 1.6 : isWalk ? 1.35 : 0.72;
  const w = Math.max(0.12, windIntensity) * energy;
  const freq = isDash ? 9.5 : isWalk ? 6.0 : isHeavy ? 5.2 : 2.6;

  // Sweep (+Y rot on cloak_wing_* rotates +X wing backward toward -Z!)
  const whip = isHeavy
    ? Math.sin(Math.max(0, slashProgress - 0.28) * Math.PI * 1.4) * 0.34
    : isSlash
      ? Math.sin(slashProgress * Math.PI) * 0.22
      : 0;

  for (let i = 0; i <= 3; i++) {
    const phase = time * freq - i * 0.68;
    const distWeight = (i + 1) / 4; // root gentle -> tip dramatic wave!
    // In Idle, relax cloak wing downward & softly behind torso under gravity;
    // In Walk/Dash/Heavy, stream dramatically backward (-Z) with undulating wave!
    const gravityDroop = animState === 'Idle' ? -0.10 * distWeight : isWalk ? -0.03 * distWeight : 0.08 * distWeight;
    const sweepBack =
      (isDash ? 0.20 : isWalk ? 0.10 : 0.08) * (0.55 + windIntensity * 0.4) +
      whip * distWeight * 0.42;
    const yawWave = sweepBack + Math.sin(phase) * 0.075 * distWeight * w;
    const rollLift =
      gravityDroop +
      (isDash ? 0.12 : isWalk ? 0.05 : 0.0) * distWeight +
      Math.cos(phase * 0.85) * 0.065 * distWeight * w;
    const pitchTwist = Math.sin(phase * 1.15) * 0.05 * distWeight * w;

    setCharBone(cache, `cloak_wing_${i}`, pitchTwist, yawWave, rollLift);
  }

  // Back mantle chain (+X rotation swings downward tail -Y cleanly BACKWARD -Z without spiking upper collar)
  for (let i = 0; i <= 1; i++) {
    const phase = time * freq - i * 0.85 + 0.6;
    const k = i === 0 ? 0.36 : 1.0;
    const backLift =
      (isDash ? 0.44 : isWalk ? 0.15 : 0.03) * (0.5 + windIntensity * 0.45) * k +
      Math.abs(whip) * 0.35 * k;
    const flutterX = backLift + Math.sin(phase) * 0.075 * k * w;
    const flutterZ = Math.cos(phase * 0.8) * 0.045 * k * w;
    setCharBone(cache, `cloak_back_${i}`, flutterX, whip * 0.35 * k, flutterZ);
  }

  // Left/Right tattered coat tails flare subtly with leg stride so boots clear cleanly
  const strideWave = isWalk ? Math.sin(time * 6.0) : 0;
  const skirtLift = isDash ? 0.34 : isHeavy ? 0.16 : isWalk ? 0.08 : 0.025;
  setCharBone(
    cache,
    'cloak_skirt_l',
    skirtLift + Math.max(0, -strideWave) * 0.14 + Math.sin(time * freq) * 0.035 * w,
    0,
    -0.06 - windIntensity * 0.03,
  );
  setCharBone(
    cache,
    'cloak_skirt_r',
    skirtLift + Math.max(0, strideWave) * 0.14 + Math.cos(time * freq) * 0.035 * w,
    0,
    0.06 + windIntensity * 0.03,
  );
}
