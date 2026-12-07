import * as THREE from 'three';
import type { LocomotionAnim, SlashDirection } from '../store/useGameStore';

export const TARGET_PLAYER_HEIGHT = 1.72;

export interface ClothWaveUniforms {
  uTime: { value: number };
  uSpeedX: { value: number };
  uVelY: { value: number };
  uWind: { value: number };
}

export interface BaseBoneCache {
  root: THREE.Object3D;
  bones: Map<string, THREE.Bone>;
  restQuats: Map<string, THREE.Quaternion>;
  restPositions: Map<string, THREE.Vector3>;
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
const _tmpPelvisOffset = new THREE.Vector3();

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
  const restPositions = new Map<string, THREE.Vector3>();
  const bindWorldQuats = new Map<string, THREE.Quaternion>();
  const bindParentWorldQuats = new Map<string, THREE.Quaternion>();

  for (const [name, bone] of bones) {
    restQuats.set(name, bone.quaternion.clone());
    restPositions.set(name, bone.position.clone());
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
    restPositions,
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
 * Sets matte painterly PBR finishes on character body & cloth, and compiles
 * a live velocity-driven GLSL vertex wave shader (`onBeforeCompile`) onto
 * `RemnantClothMat` targeting the scarf tails and lower coat hem while locking core torso/collar.
 */
export function enhanceCharacterMaterials(baseRoot: THREE.Object3D): ClothWaveUniforms {
  const clothUniforms: ClothWaveUniforms = {
    uTime: { value: 0 },
    uSpeedX: { value: 0 },
    uVelY: { value: 0 },
    uWind: { value: 1.0 },
  };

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
        std.envMapIntensity = 0.24;

        std.customProgramCacheKey = () => 'remnant-cloth-wave-v2';
        std.onBeforeCompile = (shader) => {
          shader.uniforms.uTime = clothUniforms.uTime;
          shader.uniforms.uSpeedX = clothUniforms.uSpeedX;
          shader.uniforms.uVelY = clothUniforms.uVelY;
          shader.uniforms.uWind = clothUniforms.uWind;

          shader.vertexShader =
            `
            uniform float uTime;
            uniform float uSpeedX;
            uniform float uVelY;
            uniform float uWind;
            ` + shader.vertexShader;

          shader.vertexShader = shader.vertexShader.replace(
            '#include <begin_vertex>',
            `
            #include <begin_vertex>
            {
              // Core neck/collar & chest belt stay pinned (clothMask == 0).
              // Scarf ribbons trail out (+X > -0.04, -Z < +0.02); coat hem drops below waist (Y < +0.04).
              float scarfTailWeight = smoothstep(-0.04, 0.36, position.x)
                                    * smoothstep(0.02, -0.26, position.z)
                                    * smoothstep(-0.24, 0.32, position.y);
              float coatHemWeight = smoothstep(-0.06, -0.58, position.y)
                                  * smoothstep(0.32, -0.18, position.z);
              float skirtTipWeight = smoothstep(-0.36, -0.64, position.y) * 0.25;
              float clothMask = clamp(max(scarfTailWeight, coatHemWeight) + skirtTipWeight, 0.0, 1.0);

              float travelCoord = position.x * 7.2 - position.y * 5.0 + position.z * 5.8;
              float freq = 3.2 + min(uSpeedX, 6.5) * 1.25;
              float amp = (0.014 + min(uSpeedX, 6.5) * 0.0045) * max(0.35, uWind) * clothMask;

              float w1 = sin(uTime * freq - travelCoord);
              float w2 = cos(uTime * (freq * 1.85) - travelCoord * 1.7 + 1.3) * 0.45;
              float w3 = sin(uTime * (freq * 2.9) + position.y * 14.0) * 0.22;
              float wave = (w1 + w2 + w3) * amp;

              // Dynamic drag + vertical airflow: falling (uVelY < 0) billows ends upward; rising trails down.
              float speedPush = clamp(uSpeedX / 12.0, 0.0, 0.65) * clothMask;
              float vyLift = clamp(-uVelY * 0.011, -0.09, 0.14) * clothMask;

              transformed.z += wave * 1.1 - speedPush * 0.055;
              transformed.x += wave * 0.45 + speedPush * 0.065 * scarfTailWeight;
              transformed.y += vyLift + sin(uTime * freq * 1.28 - travelCoord * 0.9) * (amp * 0.6);
            }
            `,
          );
        };
      } else {
        std.roughness = Math.max(std.roughness ?? 0.65, 0.68);
        std.metalness = Math.min(std.metalness ?? 0.12, 0.10);
        std.envMapIntensity = 0.28;
      }
      std.needsUpdate = true;
    }
  });

  return clothUniforms;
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
      std.roughness = Math.max(std.roughness ?? 0.5, 0.42);
      std.metalness = Math.min(std.metalness ?? 0.6, 0.55);
      std.envMapIntensity = 0.42;
      std.needsUpdate = true;
    }
  });
}

/**
 * Mounts remnant_stylus.glb inside hand_r in a clenched reverse-dagger (icepick) grip:
 * - Cylindrical bronze grip section sits cleanly inside palm between curled fingers and opposing thumb.
 * - Ivory butt protrudes slightly above/forward clear of forearm (`lowerarm_r`).
 * - Sharp engraving nib points downward/backward ready for low reverse-guard carry and crisp slashes.
 */
export function mountStylusToRightHand(
  baseCache: BaseBoneCache,
  stylusRoot: THREE.Object3D,
): THREE.Group {
  const handR = baseCache.bones.get('hand_r');
  const existing = handR?.getObjectByName('RemnantStylusGripMount');
  if (existing && existing.parent) {
    existing.parent.remove(existing);
  }

  const stylusScale = 0.52;
  const gripMount = new THREE.Group();
  gripMount.name = 'RemnantStylusGripMount';
  // Seated cleanly in palm crease between curled fingers & opposing thumb
  gripMount.position.set(-0.010, 0.058, 0.030);
  // Reverse-dagger angle: ivory pommel forward-upward clear of forearm; nib back-downward clear of coat
  gripMount.rotation.set(Math.PI * 0.34, 0.18, -0.22);

  const bladeTwistPivot = new THREE.Group();
  bladeTwistPivot.name = 'RemnantStylusTwist';
  bladeTwistPivot.rotation.set(0, Math.PI * 0.44, 0);

  stylusRoot.scale.setScalar(stylusScale);
  // Shift grip section (y ≈ +0.115) cleanly to origin inside curled fingers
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

function setCharBone(
  cache: BaseBoneCache,
  name: string,
  rx: number,
  ry: number,
  rz: number,
  blend = 1.0,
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

/**
 * Translates pelvis vertically in character world Y (`deltaWorldY`), converted accurately into
 * `pelvis` parent local coordinates so breathing, run bounce, and 150ms landing squash displace weight realistically.
 */
function setPelvisWorldYOffset(cache: BaseBoneCache, deltaWorldY: number): void {
  const pelvis = cache.bones.get('pelvis');
  const restPos = cache.restPositions.get('pelvis');
  const parentQ = cache.bindParentWorldQuats.get('pelvis');
  if (!pelvis || !restPos || !parentQ) return;

  _tmpParentInv.copy(parentQ).invert();
  _tmpPelvisOffset.set(0, deltaWorldY / cache.baseScale, 0).applyQuaternion(_tmpParentInv);
  pelvis.position.copy(restPos).add(_tmpPelvisOffset);
}

function resetCharPose(cache: BaseBoneCache): void {
  for (const name of CHAR_BONES) {
    const bone = cache.bones.get(name);
    const restQ = cache.restQuats.get(name);
    if (bone && restQ) bone.quaternion.copy(restQ);
    const restP = cache.restPositions.get(name);
    if (bone && restP) bone.position.copy(restP);
  }
}

/**
 * Curls right-hand fingers snugly around the bronze stylus shaft while relaxing the left hand.
 */
function applyStylusFingerGrip(cache: BaseBoneCache, tightness = 1.0): void {
  const s = tightness;
  for (const [f, c1, c2, c3] of [
    ['index', 0.72, 0.88, 0.75],
    ['middle', 0.78, 0.96, 0.82],
    ['ring', 0.82, 0.96, 0.80],
    ['pinky', 0.84, 0.92, 0.78],
  ] as const) {
    setCharBone(cache, `${f}_01_r`, -0.08 * s, 0.14 * s, c1 * s);
    setCharBone(cache, `${f}_02_r`, -0.06 * s, 0.12 * s, c2 * s);
    setCharBone(cache, `${f}_03_r`, -0.04 * s, 0.10 * s, c3 * s);
  }
  setCharBone(cache, 'thumb_01_r', -0.24 * s, -0.34 * s, -0.38 * s);
  setCharBone(cache, 'thumb_02_r', -0.34 * s, -0.22 * s, -0.46 * s);
  setCharBone(cache, 'thumb_03_r', -0.28 * s, -0.16 * s, -0.42 * s);
}

function applyRelaxedLeftFingers(cache: BaseBoneCache, time: number, curlScale = 1.0): void {
  const fingerSway = Math.sin(time * 2.6) * 0.04;
  for (const [f, base] of [
    ['index', 0.24],
    ['middle', 0.30],
    ['ring', 0.36],
    ['pinky', 0.42],
  ] as const) {
    setCharBone(cache, `${f}_01_l`, 0, 0, -(base + fingerSway) * curlScale);
  }
  setCharBone(cache, 'thumb_01_l', -0.14, 0, 0.18 * curlScale);
}

/**
 * Sets right arm into a clean, coiled low reverse-dagger guard during Idle/Walk/Run
 * so the engraved stylus hovers clear behind/outside the hip ready to strike.
 */
function applyReverseDaggerGuard(
  cache: BaseBoneCache,
  bobX: number,
  counterYaw: number,
  extraRaise = 0,
): void {
  // Negative Z abducts upperarm_r outward (-X) cleanly away from the coat skirt & thigh!
  setCharBone(cache, 'clavicle_r', 0, -0.08 + counterYaw * 0.45, -0.10 - extraRaise * 0.14);
  setCharBone(cache, 'upperarm_r', 0.24 + bobX - extraRaise * 0.65, -0.22, -0.36 - extraRaise * 0.16);
  setCharBone(cache, 'lowerarm_r', -0.62 - bobX * 0.35 + extraRaise * 0.2, 0.18, -0.10);
  setCharBone(cache, 'hand_r', -0.22, -0.24, -0.14);
}

/**
 * Full procedural locomotion & combat animation rig:
 * 1) Moody gothic Idle breathing (`pelvis` Y dip + `spine_02/03` chest swell + head tilt)
 * 2) Speed-proportional Run lean (up to ~19 deg), synced footfall bounce, counter-twisted shoulders
 * 3) Distinct Jump Up (`vy > 0.5`), Hover Apex, Fall (`vy < -0.5`), and 150ms Landing Squash spring
 * 4) Smooth turn banking overlay (`turnBank`) + coiled reverse-dagger guard + 4-directional Slash
 */
export function applyLocomotionPose(
  cache: BaseBoneCache,
  anim: LocomotionAnim,
  time: number,
  vx: number,
  vy: number,
  landSquash: number,
  slashProgress = 0,
  slashDir: SlashDirection = 'Right',
  turnBank = 0,
): void {
  resetCharPose(cache);
  applyRelaxedLeftFingers(cache, time, anim === 'Run' || anim === 'Dash' ? 1.4 : 1.0);
  applyStylusFingerGrip(cache, anim === 'Slash' ? 1.15 : 1.0);

  // Subtle turn bank torso engagement
  const bankTwist = turnBank * 0.55;

  // Landing 150ms spring compression values (used across Idle / Walk / Run / Slash on ground touch)
  const sq = THREE.MathUtils.clamp(landSquash, 0, 1);
  const sqDropY = -sq * 0.15;

  if (anim === 'Slash') {
    const p = THREE.MathUtils.clamp(slashProgress, 0, 1);
    const windup = Math.sin(THREE.MathUtils.clamp(p / 0.20, 0, 1) * Math.PI);
    const strike = THREE.MathUtils.clamp((p - 0.16) / 0.48, 0, 1);
    const follow = p > 0.64 ? 1 - THREE.MathUtils.smoothstep(p, 0.64, 1.0) : 1.0;
    const sweepCurve = THREE.MathUtils.smoothstep(strike, 0, 1);

    if (slashDir === 'Up') {
      setPelvisWorldYOffset(cache, 0.02 * follow + sqDropY);
      setCharBone(cache, 'pelvis', -0.10 * follow, -0.24 + sweepCurve * 0.52, bankTwist);
      setCharBone(cache, 'spine_01', -0.06, -0.10 + sweepCurve * 0.25, 0);
      setCharBone(cache, 'spine_02', -0.08, -0.10 + sweepCurve * 0.32, 0);
      setCharBone(cache, 'spine_03', -0.08, -0.12 + sweepCurve * 0.36, 0);
      setCharBone(cache, 'neck_01', 0.06, 0, 0);
      setCharBone(cache, 'head', -0.22 * follow, 0.08, 0);

      setCharBone(cache, 'clavicle_r', 0, -0.22 + sweepCurve * 0.48, -0.16);
      setCharBone(cache, 'upperarm_r', 0.52 - sweepCurve * 2.45, -0.22, -0.38 - sweepCurve * 0.25);
      setCharBone(cache, 'lowerarm_r', -0.98 + sweepCurve * 0.68, 0.15, -0.08);
      setCharBone(cache, 'hand_r', -0.22 + sweepCurve * 0.55, -0.15, -0.12);
    } else if (slashDir === 'Down') {
      setPelvisWorldYOffset(cache, -0.04 * follow + sqDropY);
      setCharBone(cache, 'pelvis', 0.24 * follow, -0.22 + sweepCurve * 0.46, bankTwist);
      setCharBone(cache, 'spine_01', 0.12, 0.10, 0);
      setCharBone(cache, 'spine_02', 0.12, 0.12, 0);
      setCharBone(cache, 'spine_03', 0.10, 0.12, 0);
      setCharBone(cache, 'head', 0.24 * follow, 0, 0);

      setCharBone(cache, 'clavicle_r', 0, -0.18 + sweepCurve * 0.35, -0.14);
      setCharBone(cache, 'upperarm_r', -0.45 + sweepCurve * 1.85, 0.18, -0.36);
      setCharBone(cache, 'lowerarm_r', -0.74 + sweepCurve * 0.52, 0.10, -0.06);
      setCharBone(cache, 'hand_r', 0.25 + sweepCurve * 0.62, -0.12, -0.10);
    } else {
      // Forward horizontal ink crescent cleave (Left / Right matched cleanly via yaw orientation)
      const wind = -windup * 0.45;
      const whip = sweepCurve * 1.15 * follow;
      setPelvisWorldYOffset(cache, -0.03 * Math.sin(p * Math.PI) + sqDropY);
      setCharBone(cache, 'pelvis', 0.14 * follow, -0.28 + whip * 0.58, bankTwist);
      setCharBone(cache, 'spine_01', 0.08, wind * 0.3 + whip * 0.26, 0);
      setCharBone(cache, 'spine_02', 0.08, wind * 0.3 + whip * 0.28, 0);
      setCharBone(cache, 'spine_03', 0.06, wind * 0.35 + whip * 0.34, 0);
      setCharBone(cache, 'neck_01', -0.08, -whip * 0.35, 0);
      setCharBone(cache, 'head', -0.06, -whip * 0.25, 0);

      setCharBone(cache, 'clavicle_r', 0, -0.35 + sweepCurve * 0.72, -0.16);
      setCharBone(
        cache,
        'upperarm_r',
        0.30 - sweepCurve * 1.38,
        -0.45 + sweepCurve * 1.35,
        -0.46 - sweepCurve * 0.34,
      );
      setCharBone(cache, 'lowerarm_r', -0.95 + sweepCurve * 0.68, 0.25, -0.10);
      setCharBone(cache, 'hand_r', -0.22 + sweepCurve * 0.58, -0.28 + sweepCurve * 0.45, -0.12);
    }

    // Left arm & braced combat stance legs
    setCharBone(cache, 'clavicle_l', 0, 0.22 - sweepCurve * 0.36, -0.14);
    setCharBone(cache, 'upperarm_l', 0.45 + sweepCurve * 0.38, 0.22, -0.24);
    setCharBone(cache, 'lowerarm_l', -0.68, 0, 0);

    setCharBone(cache, 'thigh_l', -0.32 - sq * 0.24, 0.04, -0.13);
    setCharBone(cache, 'calf_l', 0.56 + sq * 0.45, 0, 0.09);
    setCharBone(cache, 'foot_l', -0.24 - sq * 0.20, 0, 0);

    setCharBone(cache, 'thigh_r', 0.24 - sq * 0.24, -0.04, 0.06);
    setCharBone(cache, 'calf_r', 0.34 + sq * 0.45, 0, -0.04);
    setCharBone(cache, 'foot_r', -0.26 - sq * 0.20, 0, 0);
    return;
  }

  if (anim === 'Idle') {
    const breath = Math.sin(time * 1.85);
    const slowSway = Math.sin(time * 0.92);
    const headTilt = Math.sin(time * 0.72);

    // Subtle gothic vertical breathing dip + 150ms landing squash compression
    setPelvisWorldYOffset(cache, -0.012 + breath * 0.020 + sqDropY);

    setCharBone(
      cache,
      'pelvis',
      0.03 + sq * 0.11,
      slowSway * 0.045,
      Math.cos(time * 0.92) * 0.018 + bankTwist,
    );
    setCharBone(cache, 'spine_01', 0.02 + breath * 0.026 + sq * 0.08, 0, 0);
    setCharBone(cache, 'spine_02', 0.025 + breath * 0.042 + sq * 0.07, 0, 0);
    setCharBone(cache, 'spine_03', 0.02 + breath * 0.052 + sq * 0.06, 0, 0);
    setCharBone(cache, 'neck_01', -0.025 - breath * 0.025, headTilt * 0.04, 0);
    setCharBone(cache, 'head', 0.035 + breath * 0.035, headTilt * 0.085, 0.04 + Math.sin(time * 0.6) * 0.032);

    // Narrow natural standing alignment + landing knee bend absorption
    setCharBone(cache, 'thigh_l', -0.06 - sq * 0.34, 0.04, -0.135);
    setCharBone(cache, 'calf_l', 0.10 + sq * 0.72, 0, 0.09);
    setCharBone(cache, 'foot_l', -0.04 - sq * 0.34, 0, 0);

    setCharBone(cache, 'thigh_r', 0.05 - sq * 0.32, -0.04, 0.065);
    setCharBone(cache, 'calf_r', 0.08 + sq * 0.70, 0, -0.045);
    setCharBone(cache, 'foot_r', -0.10 - sq * 0.34, 0, 0);

    // Relaxed left arm + poised low reverse-dagger guard on right
    setCharBone(cache, 'clavicle_l', 0, 0, -0.06 - breath * 0.032);
    setCharBone(cache, 'upperarm_l', 0.06 + breath * 0.035, 0.06, -0.15);
    setCharBone(cache, 'lowerarm_l', -0.24 - breath * 0.045, 0, 0);
    setCharBone(cache, 'hand_l', 0.05 * breath, 0, 0.08);

    applyReverseDaggerGuard(cache, breath * 0.035, slowSway * 0.04);
    return;
  }

  if (anim === 'Walk') {
    const w = time * 5.8;
    const s = Math.sin(w);
    const c = Math.cos(w);
    const stepBounce = -0.026 + Math.abs(Math.sin(w)) * 0.032;

    setPelvisWorldYOffset(cache, stepBounce + sqDropY);

    setCharBone(cache, 'pelvis', 0.08 + sq * 0.08, s * 0.11, c * 0.026 + bankTwist);
    setCharBone(cache, 'spine_01', 0.05 + sq * 0.05, -s * 0.08, 0);
    setCharBone(cache, 'spine_02', 0.05 + sq * 0.05, -s * 0.09, 0);
    setCharBone(cache, 'spine_03', 0.04 + sq * 0.04, -s * 0.10, 0);
    setCharBone(cache, 'neck_01', -0.04, s * 0.07, 0);
    setCharBone(cache, 'head', -0.05, s * 0.06, Math.cos(w * 0.5) * 0.018);

    const thighL = -s * 0.46 - sq * 0.24;
    const calfL = Math.max(0, c) * 0.64 + 0.14 + sq * 0.56;
    const thighR = s * 0.46 - sq * 0.24;
    const calfR = Math.max(0, -c) * 0.64 + 0.14 + sq * 0.56;

    setCharBone(cache, 'thigh_l', thighL, 0.02, -0.145);
    setCharBone(cache, 'calf_l', calfL, 0, 0.10);
    setCharBone(cache, 'foot_l', -thighL * 0.45 - calfL * 0.36 - sq * 0.25, 0, 0);

    setCharBone(cache, 'thigh_r', thighR, -0.02, 0.065);
    setCharBone(cache, 'calf_r', calfR, 0, -0.045);
    setCharBone(cache, 'foot_r', -thighR * 0.45 - calfR * 0.36 - sq * 0.25, 0, 0);

    setCharBone(cache, 'clavicle_l', 0, -s * 0.08, -0.06);
    setCharBone(cache, 'upperarm_l', s * 0.42 + 0.06, 0.05, -0.14);
    setCharBone(cache, 'lowerarm_l', -0.30 - Math.max(0, s) * 0.24, 0, 0);

    applyReverseDaggerGuard(cache, -s * 0.12, -s * 0.10);
    return;
  }

  if (anim === 'Run') {
    const r = time * 11.2;
    const s = Math.sin(r);
    const c = Math.cos(r);
    // Speed-proportional dynamic spine lean (~15–20° at top speed) + crisp synced footfall bounce
    const rawSpeed = Math.abs(vx);
    const speedFactor = rawSpeed > 0.25 ? THREE.MathUtils.clamp(rawSpeed / 5.31, 0.45, 1.0) : 1.0;
    const stepBounce = (-0.052 + Math.abs(s) * 0.068) * speedFactor;

    setPelvisWorldYOffset(cache, stepBounce + sqDropY);

    setCharBone(
      cache,
      'pelvis',
      0.16 * speedFactor + sq * 0.08,
      s * 0.16 * speedFactor,
      c * 0.036 * speedFactor + bankTwist,
    );
    // Spine lean total ~0.32 rad (≈18.5°) + natural torso counter-rotation
    setCharBone(cache, 'spine_01', 0.11 * speedFactor + sq * 0.06, -s * 0.12 * speedFactor, 0);
    setCharBone(cache, 'spine_02', 0.11 * speedFactor + sq * 0.05, -s * 0.14 * speedFactor, 0);
    setCharBone(cache, 'spine_03', 0.10 * speedFactor + sq * 0.04, -s * 0.16 * speedFactor, 0);
    setCharBone(cache, 'neck_01', -0.14 * speedFactor, s * 0.12 * speedFactor, 0);
    setCharBone(cache, 'head', -0.22 * speedFactor, s * 0.09 * speedFactor, 0);

    const thighL = (-s * 0.84 - 0.12) * speedFactor - sq * 0.22;
    const calfL = (Math.max(0, c) * 1.22 + 0.18) * speedFactor + sq * 0.52;
    const thighR = (s * 0.84 - 0.12) * speedFactor - sq * 0.22;
    const calfR = (Math.max(0, -c) * 1.22 + 0.18) * speedFactor + sq * 0.52;

    setCharBone(cache, 'thigh_l', thighL, 0.02, -0.14);
    setCharBone(cache, 'calf_l', calfL, 0, 0.10);
    setCharBone(cache, 'foot_l', -thighL * 0.35 - calfL * 0.32 + 0.10, 0, 0);

    setCharBone(cache, 'thigh_r', thighR, -0.02, 0.07);
    setCharBone(cache, 'calf_r', calfR, 0, -0.05);
    setCharBone(cache, 'foot_r', -thighR * 0.35 - calfR * 0.32 + 0.10, 0, 0);

    // Vigorous sprint counter-arm drive on left + tight low reverse-dagger guard on right
    setCharBone(cache, 'clavicle_l', 0, -s * 0.14 * speedFactor, -0.05);
    setCharBone(cache, 'upperarm_l', (s * 0.82 + 0.14) * speedFactor, 0.09, -0.13);
    setCharBone(cache, 'lowerarm_l', -1.16 - Math.max(0, -s) * 0.28, 0, 0);

    applyReverseDaggerGuard(cache, -s * 0.18 * speedFactor, -s * 0.14 * speedFactor);
    return;
  }

  if (anim === 'Jump') {
    // When vy ~ 0 in static preview override, sweep through Jump Up -> Apex -> Fall cycle
    const effVy = Math.abs(vy) > 0.05 ? vy : Math.cos(time * 2.5) * 10.5;
    // Distinct Jump Up (tuck=1 when vy > +0.5), Apex hover (tuck~0.5 when |vy| <= 0.5), Fall (tuck=0 when vy < -0.5)
    const tuck =
      effVy > 0.5
        ? THREE.MathUtils.clamp((effVy - 0.5) / 6.0, 0.55, 1.0)
        : effVy < -0.5
          ? THREE.MathUtils.clamp(0.45 + (effVy + 0.5) / 6.0, 0.0, 0.45)
          : THREE.MathUtils.lerp(0.45, 0.55, effVy + 0.5);

    const sway = Math.sin(time * 4.5) * 0.035;

    setPelvisWorldYOffset(cache, THREE.MathUtils.lerp(-0.02, 0.05, tuck));

    setCharBone(cache, 'pelvis', THREE.MathUtils.lerp(0.16, -0.07, tuck), 0.06, sway * 0.5 + bankTwist);
    setCharBone(cache, 'spine_01', THREE.MathUtils.lerp(0.08, -0.05, tuck), 0, 0);
    setCharBone(cache, 'spine_02', THREE.MathUtils.lerp(0.07, -0.04, tuck), 0, 0);
    setCharBone(cache, 'spine_03', THREE.MathUtils.lerp(0.06, -0.02, tuck), 0, 0);
    setCharBone(cache, 'neck_01', THREE.MathUtils.lerp(-0.10, 0.04, tuck), 0, 0);
    setCharBone(cache, 'head', THREE.MathUtils.lerp(0.12, -0.10, tuck), 0, 0);

    // Rising (tuck -> 1): front knee tucked sharply high, rear leg stretched backward!
    // Falling (tuck -> 0): legs extend downward with relaxed bent knees ready for landing impact!
    setCharBone(cache, 'thigh_l', THREE.MathUtils.lerp(-0.20, -0.96, tuck), 0.04, -0.13);
    setCharBone(cache, 'calf_l', THREE.MathUtils.lerp(0.38, 1.42, tuck), 0, 0.09);
    setCharBone(cache, 'foot_l', THREE.MathUtils.lerp(0.12, 0.36, tuck), 0, 0);

    setCharBone(cache, 'thigh_r', THREE.MathUtils.lerp(0.06, 0.46, tuck), -0.04, 0.06);
    setCharBone(cache, 'calf_r', THREE.MathUtils.lerp(0.28, 0.32, tuck), 0, -0.04);
    setCharBone(cache, 'foot_r', THREE.MathUtils.lerp(0.14, 0.50, tuck), 0, 0);

    // Arms: rising -> thrown slightly down & back for momentum; falling -> raised out/up for air resistance
    setCharBone(cache, 'clavicle_l', 0, 0, THREE.MathUtils.lerp(-0.18, -0.06, tuck));
    setCharBone(
      cache,
      'upperarm_l',
      THREE.MathUtils.lerp(-0.48, 0.48, tuck) + sway,
      0.12,
      THREE.MathUtils.lerp(-0.56, -0.16, tuck),
    );
    setCharBone(cache, 'lowerarm_l', THREE.MathUtils.lerp(-0.52, -0.28, tuck), 0, 0);

    applyReverseDaggerGuard(cache, THREE.MathUtils.lerp(-0.18, 0.14, tuck), 0, THREE.MathUtils.lerp(0.55, 0.0, tuck));
    return;
  }

  // 'Dash'
  const hover = Math.sin(time * 22.0) * 0.025;
  setPelvisWorldYOffset(cache, 0.02 + hover * 0.5);
  setCharBone(cache, 'pelvis', 0.34 + hover, -0.10, 0.02 + bankTwist);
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

  applyReverseDaggerGuard(cache, 0.36, -0.08);
}

/**
 * Triple-layered procedural skeletal motion for the 14 Scarf & Coat chains
 * (working in harmony with the real-time `onBeforeCompile` vertex wave shader).
 */
export function animateScarfAndCloth(
  cache: BaseBoneCache,
  anim: LocomotionAnim,
  time: number,
  windIntensity: number,
  vx: number,
  vy: number,
  slashProgress = 0,
): void {
  const speedRatio =
    anim === 'Dash'
      ? 1.9
      : anim === 'Slash'
        ? 1.55
        : anim === 'Run'
          ? Math.max(0.75, Math.abs(vx) / 5.31) * 1.3
          : anim === 'Jump'
            ? 1.0
            : anim === 'Walk'
              ? 0.65
              : Math.min(1.4, Math.abs(vx) / 5.31 + 0.3);

  const effWind = Math.max(0.32, windIntensity) * (0.52 + speedRatio * 0.9);
  const baseFreq = anim === 'Dash' ? 12.5 : anim === 'Run' ? 9.8 : anim === 'Walk' ? 6.0 : 2.9;
  const microFreq = baseFreq * 2.35;

  const effVy = anim === 'Jump' && Math.abs(vy) < 0.05 ? Math.cos(time * 2.5) * 10.5 : vy;
  // When falling (vy < 0), air pushes trailing fabric UP (+); when rising (vy > 0), air trails downward (-)
  const airUpLift = THREE.MathUtils.clamp(-effVy * 0.028, -0.28, 0.46);
  const slashImpulse = anim === 'Slash' ? Math.sin(slashProgress * Math.PI) * 0.24 : 0;
  const strideBob =
    anim === 'Run'
      ? Math.abs(Math.sin(time * 11.2)) * 0.09
      : anim === 'Walk'
        ? Math.abs(Math.sin(time * 5.8)) * 0.05
        : 0;

  for (let chain = 0; chain < 2; chain++) {
    const prefix = chain === 0 ? 'scarf_a' : 'scarf_b';
    const phaseShift = chain * 0.32;

    for (let i = 0; i <= 3; i++) {
      const k = (i + 1) / 4;
      const phase = time * baseFreq - i * 0.72 + phaseShift;
      const finePhase = time * microFreq - i * 1.15 + phaseShift * 1.7;

      const gravityHang = anim === 'Idle' ? -0.04 * k : anim === 'Walk' ? 0.04 * k : 0.14 * k;
      const sweepYaw =
        (anim === 'Dash' ? 0.28 : anim === 'Run' ? 0.18 : anim === 'Walk' ? 0.10 : 0.05) * k +
        slashImpulse * k +
        effWind * 0.055 * k +
        Math.sin(phase) * 0.095 * k * effWind +
        Math.sin(finePhase) * 0.032 * k * effWind;

      const liftRoll =
        gravityHang +
        airUpLift * 0.42 * k +
        strideBob * k * 0.65 +
        Math.cos(phase * 0.88) * 0.088 * k * effWind +
        Math.cos(finePhase * 1.12) * 0.036 * k * effWind;

      const flutterPitch =
        Math.sin(phase * 1.18) * 0.064 * k * effWind +
        Math.sin(finePhase * 1.37) * 0.028 * k * effWind;

      setCharBone(cache, `${prefix}${i}`, flutterPitch, sweepYaw, liftRoll);
    }
  }

  for (let i = 0; i <= 2; i++) {
    const k = i === 0 ? 0.34 : i === 1 ? 0.72 : 1.0;
    const phase = time * baseFreq - i * 0.82 + 0.4;
    const fine = time * microFreq - i * 1.25;

    const dragLift =
      (anim === 'Dash' ? 0.38 : anim === 'Run' ? 0.25 : anim === 'Walk' ? 0.10 : 0.02) * k +
      slashImpulse * 0.75 * k +
      airUpLift * 0.58 * k +
      strideBob * k;

    const pitchBack =
      dragLift +
      Math.sin(phase) * 0.065 * k * effWind +
      Math.sin(fine) * 0.026 * k * effWind;
    const yawSway = Math.cos(phase * 0.85) * 0.042 * k * effWind;
    const rollRipple = Math.sin(fine * 0.92) * 0.022 * k * effWind;

    setCharBone(cache, `coat_back_${i}`, pitchBack, yawSway, rollRipple);
  }

  const gaitClock = anim === 'Run' ? time * 11.2 : anim === 'Walk' ? time * 5.8 : time * 2.5;
  const strideSin = anim === 'Run' || anim === 'Walk' ? Math.sin(gaitClock) : 0;
  const baseSkirtBack =
    anim === 'Dash' ? 0.30 : anim === 'Run' ? 0.16 : anim === 'Walk' ? 0.07 : 0.02;

  const microRippleA = Math.sin(time * microFreq) * 0.022 * effWind;
  const microRippleB = Math.cos(time * microFreq * 1.15) * 0.022 * effWind;

  setCharBone(
    cache,
    'coat_skirt_l',
    baseSkirtBack + Math.max(0, -strideSin) * 0.18 + Math.max(0, airUpLift * 0.32) + microRippleA,
    0,
    -0.05 - Math.max(0, airUpLift * 0.22) - Math.abs(microRippleB),
  );
  setCharBone(
    cache,
    'coat_skirt_r',
    baseSkirtBack + Math.max(0, strideSin) * 0.18 + Math.max(0, airUpLift * 0.32) + microRippleB,
    0,
    0.05 + Math.max(0, airUpLift * 0.22) + Math.abs(microRippleA),
  );
  setCharBone(
    cache,
    'coat_front',
    -0.03 - strideBob * 0.6 - Math.max(0, airUpLift * 0.28) + microRippleA * 0.8,
    strideSin * 0.04,
    0,
  );
}
