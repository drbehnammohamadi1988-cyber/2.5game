import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { CapsuleCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import {
  PhysicsWorld,
  createPlayerPhysicsState,
  type PlayerPhysicsState,
} from '../PhysicsWorld';
import {
  AIR_ACCEL,
  AIR_DECEL,
  BASE_GRAVITY,
  DASH_COOLDOWN,
  DASH_DURATION,
  DASH_SPEED,
  FALL_GRAVITY_MULTIPLIER,
  FIXED_TIMESTEP,
  GROUND_ACCEL,
  GROUND_DECEL,
  JUMP_CUT_MULTIPLIER,
  JUMP_VELOCITY,
  MAX_FALL_SPEED,
  MAX_FRAME_DELTA,
  MAX_RUN_SPEED,
  SLASH_COOLDOWN,
} from '../constants';
import { locomotionInput, hasDirectionalOrActionInput } from '../input/locomotionInput';
import {
  animateScarfAndCloth,
  applyLocomotionPose,
  buildBaseBoneCache,
  enhanceCharacterMaterials,
  enhanceStylusMaterials,
  mountStylusToRightHand,
  type BaseBoneCache,
} from '../rig/remnantRig';
import { useGameStore, type LocomotionAnim, type SlashDirection } from '../store/useGameStore';
import { CISTERN_PLATFORMS } from './CisternEnvironment';

const MODEL_PATH = './models/remnant_character.glb';
const STYLUS_PATH = './models/remnant_stylus.glb';
const WALK_SPEED = 2.55;
const SLASH_DURATION = 0.26;
const LAND_SQUASH_DURATION = 0.15;
const AFTERIMAGE_COUNT = 6;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _targetFacingQ = new THREE.Quaternion();

useGLTF.preload(MODEL_PATH);
useGLTF.preload(STYLUS_PATH);

interface DashEcho {
  active: boolean;
  x: number;
  y: number;
  facing: number;
  age: number;
}

export function LocomotionPlayer() {
  const charGltf = useGLTF(MODEL_PATH);
  const stylusGltf = useGLTF(STYLUS_PATH);
  const { camera } = useThree();

  const setDiagnostics = useGameStore((s) => s.setDiagnostics);
  const rigidBodyRef = useRef<RapierRigidBody>(null);
  const bankGroupRef = useRef<THREE.Group>(null);
  const facingGroupRef = useRef<THREE.Group>(null);
  const rimLightRef = useRef<THREE.PointLight>(null);
  const slashArcRef = useRef<THREE.Mesh>(null);
  const afterimageRef = useRef<THREE.InstancedMesh>(null);
  const landingDustRef = useRef<THREE.Mesh>(null);

  const timeRef = useRef(0);
  const accumRef = useRef(0);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  // Build swept-AABB 120Hz PhysicsWorld aligned identically to CisternEnvironment platforms
  const physicsWorld = useMemo(() => {
    const pw = new PhysicsWorld();
    for (const p of CISTERN_PLATFORMS) {
      pw.addRect(p.id, p.minX, p.minY, p.maxX, p.maxY, p.id);
    }
    return pw;
  }, []);

  const physStateRef = useRef<PlayerPhysicsState>(createPlayerPhysicsState(-2.0, 0.0));
  const sim = useRef({
    facing: 1 as 1 | -1,
    yawAngle: Math.PI * 0.43,
    facingQuat: new THREE.Quaternion().setFromAxisAngle(Y_AXIS, Math.PI * 0.43),
    turnBank: 0,
    dashTimer: 0,
    dashCooldownTimer: 0,
    dashSpawnTimer: 0,
    slashTimer: 0,
    slashCooldownTimer: 0,
    slashDir: 'Right' as SlashDirection,
    previewSlashClock: 0,
    lastSlashTriggerId: -1,
    landTimer: 0,
    landStrength: 0,
    dustTimer: 0,
    dustPos: new THREE.Vector3(-2.0, 0, 0),
    camX: -2.0,
    camY: 1.35,
    camZoom: 7.4,
    camYaw: 0,
    camPitch: 0,
  });

  const echoes = useMemo<DashEcho[]>(
    () =>
      Array.from({ length: AFTERIMAGE_COUNT }, () => ({
        active: false,
        x: 0,
        y: 0,
        facing: 1,
        age: 1,
      })),
    [],
  );

  // Assemble base Remnant rig & live GLSL cloth shader
  const assembled = useMemo(() => {
    const baseScene = charGltf.scene;
    const stylusScene = stylusGltf.scene;
    const clothUniforms = enhanceCharacterMaterials(baseScene);
    enhanceStylusMaterials(stylusScene);

    const baseCache: BaseBoneCache = buildBaseBoneCache(baseScene);

    return { baseScene, stylusScene, baseCache, clothUniforms };
  }, [charGltf.scene, stylusGltf.scene]);

  const gripMountRef = useRef<THREE.Group | null>(null);

  // Glowing ink + molten gold calligraphic slash trail arc shader
  const slashShaderMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uOpacity: { value: 0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            float tipTaper = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159);
            float halfBand = 0.08 + 0.40 * pow(tipTaper, 0.65);
            float distFromCenter = abs(vUv.y - 0.5);
            float bladeMask = 1.0 - smoothstep(halfBand * 0.55, halfBand, distFromCenter);
            float along = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.52, vUv.x);

            float goldRim = smoothstep(halfBand * 0.35, halfBand * 0.92, vUv.y - 0.5 + 0.5)
                          * smoothstep(0.54, 0.92, vUv.y)
                          * bladeMask * along;
            vec3 inkCol = vec3(0.02, 0.025, 0.04);
            vec3 goldCol = vec3(0.96, 0.78, 0.32);
            vec3 col = mix(inkCol, goldCol, clamp(goldRim * 1.15, 0.0, 1.0));
            float alpha = clamp(bladeMask * along * (0.72 + goldRim * 0.45) * uOpacity, 0.0, 1.0);
            if (alpha < 0.015) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      slashShaderMat.dispose();
    };
  }, [slashShaderMat]);

  useEffect(() => {
    const gripMount = mountStylusToRightHand(assembled.baseCache, assembled.stylusScene);
    gripMountRef.current = gripMount;

    setDiagnostics({
      baseSize: assembled.baseCache.baseSize,
      jointsCount: assembled.baseCache.bones.size,
      hasStylus: Boolean(gripMount),
    });

    const getPos = (name: string) => {
      const obj = assembled.baseCache.bones.get(name);
      if (!obj) return null;
      const v = new THREE.Vector3();
      obj.getWorldPosition(v);
      return [Number(v.x.toFixed(3)), Number(v.y.toFixed(3)), Number(v.z.toFixed(3))];
    };

    const getStylusPos = () => {
      const gm = gripMountRef.current;
      if (!gm) return null;
      const v = new THREE.Vector3();
      gm.getWorldPosition(v);
      return [Number(v.x.toFixed(3)), Number(v.y.toFixed(3)), Number(v.z.toFixed(3))];
    };

    const w = window as unknown as Record<string, unknown>;
    w.__LACUNA_DEBUG__ = {
      joints: assembled.baseCache.bones.size,
      baseSize: assembled.baseCache.baseSize,
      sample: () => {
        assembled.baseScene.updateMatrixWorld(true);
        const s = sim.current;
        const p = physStateRef.current;
        return {
          sim: {
            x: Number(p.x.toFixed(3)),
            y: Number(p.y.toFixed(3)),
            vx: Number(p.vx.toFixed(3)),
            vy: Number(p.vy.toFixed(3)),
            grounded: p.isGrounded,
            facing: s.facing,
            yawDeg: Number(THREE.MathUtils.radToDeg(s.yawAngle).toFixed(1)),
            turnBank: Number(s.turnBank.toFixed(3)),
            landTimer: Number(s.landTimer.toFixed(3)),
            slashTimer: Number(s.slashTimer.toFixed(3)),
            slashDir: s.slashDir,
            activeAnim: useGameStore.getState().activeAnim,
            camZoom: Number(s.camZoom.toFixed(2)),
          },
          pelvis: getPos('pelvis'),
          head: getPos('head'),
          foot_l: getPos('foot_l'),
          foot_r: getPos('foot_r'),
          hand_r: getPos('hand_r'),
          middle_02_r: getPos('middle_02_r'),
          thumb_02_r: getPos('thumb_02_r'),
          stylusPos: getStylusPos(),
          scarf_a2: getPos('scarf_a2'),
          scarf_b3: getPos('scarf_b3'),
          coat_back_1: getPos('coat_back_1'),
          coat_back_2: getPos('coat_back_2'),
        };
      },
    };

    return () => {
      if (gripMount.parent) gripMount.parent.remove(gripMount);
      gripMountRef.current = null;
    };
  }, [assembled, setDiagnostics]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, MAX_FRAME_DELTA);
    timeRef.current += dt;
    const t = timeRef.current;

    const store = useGameStore.getState();
    const s = sim.current;
    const p = physStateRef.current;

    // Auto-resume live 2.5D play when movement/action keys are pressed
    if (store.locomotionMode !== 'Auto' && hasDirectionalOrActionInput()) {
      store.setLocomotionMode('Auto');
    }

    // 1. Fixed 120Hz kinematic simulation step in Auto play mode
    if (store.locomotionMode === 'Auto') {
      accumRef.current += dt;
      while (accumRef.current >= FIXED_TIMESTEP) {
        accumRef.current -= FIXED_TIMESTEP;
        const step = FIXED_TIMESTEP;

        const moveDir = (locomotionInput.right ? 1 : 0) - (locomotionInput.left ? 1 : 0);
        if (moveDir !== 0 && s.dashTimer <= 0) {
          s.facing = moveDir > 0 ? 1 : -1;
        }

        // 4-Directional Slash trigger (J / Z / Touch)
        if (s.slashCooldownTimer > 0) {
          s.slashCooldownTimer = Math.max(0, s.slashCooldownTimer - step);
        }
        if (s.slashTimer > 0) {
          s.slashTimer = Math.max(0, s.slashTimer - step);
        }
        if (locomotionInput.attackQueued) {
          locomotionInput.attackQueued = false;
          if (s.slashCooldownTimer <= 0) {
            s.slashTimer = SLASH_DURATION;
            s.slashCooldownTimer = SLASH_COOLDOWN;
            if (locomotionInput.up) {
              s.slashDir = 'Up';
            } else if (locomotionInput.down) {
              s.slashDir = 'Down';
            } else {
              s.slashDir = s.facing > 0 ? 'Right' : 'Left';
            }
          }
        }

        // Dash trigger
        if (s.dashCooldownTimer > 0) s.dashCooldownTimer = Math.max(0, s.dashCooldownTimer - step);
        if (locomotionInput.dashQueued) {
          locomotionInput.dashQueued = false;
          if (s.dashCooldownTimer <= 0 && s.dashTimer <= 0) {
            s.dashTimer = DASH_DURATION;
            s.dashCooldownTimer = DASH_COOLDOWN;
            p.vy = 0;
            p.vx = s.facing * DASH_SPEED;
          }
        }

        const jumpJustPressed = locomotionInput.jumpQueued;
        locomotionInput.jumpQueued = false;
        physicsWorld.updateJumpTimers(p, step, jumpJustPressed);

        if (locomotionInput.jumpReleased) {
          locomotionInput.jumpReleased = false;
          if (p.vy > 0 && s.dashTimer <= 0) {
            p.vy *= JUMP_CUT_MULTIPLIER;
          }
        }

        const preStepVy = p.vy;

        if (s.dashTimer > 0) {
          s.dashTimer = Math.max(0, s.dashTimer - step);
          p.vx = s.facing * DASH_SPEED;
          p.vy = 0;

          s.dashSpawnTimer -= step;
          if (s.dashSpawnTimer <= 0) {
            s.dashSpawnTimer = 0.032;
            const slot = echoes.find((e) => !e.active) ?? echoes[0];
            slot.active = true;
            slot.x = p.x;
            slot.y = p.y;
            slot.facing = s.facing;
            slot.age = 0;
          }
        } else {
          const maxSpd =
            store.gaitMode === 'Walk' || locomotionInput.walkHold ? WALK_SPEED : MAX_RUN_SPEED;
          const targetVx = moveDir * maxSpd;
          const accel = p.isGrounded
            ? moveDir !== 0
              ? GROUND_ACCEL
              : GROUND_DECEL
            : moveDir !== 0
              ? AIR_ACCEL
              : AIR_DECEL;
          const dv = targetVx - p.vx;
          const maxDelta = accel * step;
          if (Math.abs(dv) <= maxDelta) p.vx = targetVx;
          else p.vx += Math.sign(dv) * maxDelta;

          if (physicsWorld.canConsumeJump(p)) {
            physicsWorld.consumeJump(p);
            p.vy = JUMP_VELOCITY;
          }

          const gMult = p.vy < 0 ? FALL_GRAVITY_MULTIPLIER : 1.0;
          p.vy = Math.max(MAX_FALL_SPEED, p.vy - BASE_GRAVITY * gMult * step);
        }

        physicsWorld.moveAndCollide(p, p.vx * step, p.vy * step);

        if (p.hitWallLeft || p.hitWallRight) p.vx = 0;
        if (p.hitCeiling && p.vy > 0) p.vy = 0;
        if (p.isGrounded && p.vy <= 0) {
          p.vy = 0;
          if (!p.wasGrounded) {
            // Trigger 150ms spring impact squash scaled to landing speed
            s.landTimer = LAND_SQUASH_DURATION;
            s.landStrength = THREE.MathUtils.clamp(Math.abs(preStepVy) / 13.0, 0.48, 1.0);
            s.dustTimer = 0.24;
            s.dustPos.set(p.x, p.y + 0.02, 0.12);
          }
        }
      }
    } else {
      // Static-position preview override (inspect Run lean, Jump/Fall, Dash, or 4-dir Slash in place)
      p.vx =
        store.locomotionMode === 'Dash'
          ? DASH_SPEED * s.facing
          : store.locomotionMode === 'Run'
            ? MAX_RUN_SPEED * s.facing
            : store.locomotionMode === 'Walk'
              ? WALK_SPEED * s.facing
              : 0;
      p.vy = 0;
      s.dashTimer = store.locomotionMode === 'Dash' ? 0.1 : 0;

      if (store.locomotionMode === 'Slash') {
        if (store.slashTriggerId !== s.lastSlashTriggerId) {
          s.lastSlashTriggerId = store.slashTriggerId;
          s.previewSlashClock = 0;
        }
        s.previewSlashClock += dt;
        const cycle = 0.56;
        s.slashDir = store.slashDirection;
        if (s.slashDir === 'Left') s.facing = -1;
        else if (s.slashDir === 'Right') s.facing = 1;
        s.slashTimer = SLASH_DURATION * (1 - ((s.previewSlashClock % cycle) / cycle));
      } else {
        s.slashTimer = 0;
      }
    }

    // Advance 150ms landing squash recovery curve
    let landSquash = 0;
    if (s.landTimer > 0) {
      s.landTimer = Math.max(0, s.landTimer - dt);
      const u = 1 - s.landTimer / LAND_SQUASH_DURATION;
      landSquash = Math.sin(u * Math.PI) * s.landStrength;
    }

    // Determine resolved animation state
    let resolvedAnim: LocomotionAnim;
    let slashProgress = 0;
    if (store.locomotionMode !== 'Auto') {
      resolvedAnim = store.locomotionMode;
      if (resolvedAnim === 'Slash') {
        slashProgress = THREE.MathUtils.clamp(1 - s.slashTimer / SLASH_DURATION, 0, 1);
      }
    } else if (s.slashTimer > 0) {
      resolvedAnim = 'Slash';
      slashProgress = THREE.MathUtils.clamp(1 - s.slashTimer / SLASH_DURATION, 0, 1);
    } else if (s.dashTimer > 0) {
      resolvedAnim = 'Dash';
    } else if (!p.isGrounded) {
      resolvedAnim = 'Jump';
    } else if (Math.abs(p.vx) > 3.35) {
      resolvedAnim = 'Run';
    } else if (Math.abs(p.vx) > 0.22) {
      resolvedAnim = 'Walk';
    } else {
      resolvedAnim = 'Idle';
    }

    if (store.activeAnim !== resolvedAnim) {
      store.setActiveAnim(resolvedAnim);
    }

    // 2. Smooth damped turning (~100ms quaternion slerp + banking roll tilt into the turn)
    const targetYaw = s.facing * Math.PI * 0.43;
    const yawError = targetYaw - s.yawAngle;
    const turnAlpha = 1 - Math.exp(-dt * 21.5);
    s.yawAngle += yawError * turnAlpha;
    _targetFacingQ.setFromAxisAngle(Y_AXIS, targetYaw);
    s.facingQuat.slerp(_targetFacingQ, turnAlpha);

    // Banking roll tilt peaks mid-turn and eases smoothly upright as yaw settles
    const desiredBank = THREE.MathUtils.clamp(-yawError * 0.11, -0.22, 0.22);
    s.turnBank = THREE.MathUtils.lerp(s.turnBank, desiredBank, 1 - Math.exp(-dt * 20));

    if (facingGroupRef.current) {
      facingGroupRef.current.quaternion.copy(s.facingQuat);
    }
    if (bankGroupRef.current) {
      bankGroupRef.current.rotation.z = s.turnBank;
    }
    if (rimLightRef.current) {
      rimLightRef.current.position.set(-0.95 * s.facing, 1.85, -1.05);
    }

    // 3. Apply procedural skeletal animation + 14-bone cloth motion + GLSL vertex wave shader uniforms
    applyLocomotionPose(
      assembled.baseCache,
      resolvedAnim,
      t,
      p.vx,
      p.vy,
      landSquash,
      slashProgress,
      s.slashDir,
      s.turnBank,
    );
    animateScarfAndCloth(
      assembled.baseCache,
      resolvedAnim,
      t,
      store.windIntensity,
      p.vx,
      p.vy,
      slashProgress,
    );

    const effVyForCloth =
      resolvedAnim === 'Jump' && store.locomotionMode === 'Jump'
        ? Math.cos(t * 2.5) * 10.5
        : p.vy;
    assembled.clothUniforms.uTime.value = t;
    assembled.clothUniforms.uSpeedX.value = Math.abs(p.vx);
    assembled.clothUniforms.uVelY.value = effVyForCloth;
    assembled.clothUniforms.uWind.value = store.windIntensity;

    // 4. Sync Rapier RigidBody locked on Z = 0
    if (rigidBodyRef.current) {
      rigidBodyRef.current.setTranslation({ x: p.x, y: p.y, z: 0 }, true);
      rigidBodyRef.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }

    // 5. Glowing calligraphic ink/gold Slash Trail Arc synced to 4-directional swing
    if (slashArcRef.current) {
      const activeArc = resolvedAnim === 'Slash' && slashProgress >= 0.14 && slashProgress <= 0.72;
      if (activeArc) {
        const localP = (slashProgress - 0.14) / 0.58;
        slashShaderMat.uniforms.uOpacity.value = Math.sin(localP * Math.PI) * 0.96;
        slashArcRef.current.visible = true;

        if (s.slashDir === 'Up' || s.slashDir === 'Down') {
          const isUp = s.slashDir === 'Up';
          slashArcRef.current.position.set(s.facing * 0.22, isUp ? 1.44 : 0.44, 0.30);
          slashArcRef.current.rotation.set(
            0.16,
            s.facing * 0.16,
            (isUp ? 0.32 : -2.35) + (isUp ? 1 : -1) * s.facing * localP * 1.15,
          );
        } else {
          // Sharp calligraphic slash plane at chest/hand height clear of head mask
          const dirSign = s.slashDir === 'Left' ? -1 : 1;
          slashArcRef.current.position.set(dirSign * 0.42, 0.88, 0.26);
          slashArcRef.current.rotation.set(
            Math.PI * 0.34,
            0.14 * dirSign,
            dirSign * ((localP - 0.5) * 0.85 - 0.42),
          );
        }
        const arcScale = 0.94 + localP * 0.18;
        slashArcRef.current.scale.set(arcScale, arcScale, arcScale);
      } else {
        slashArcRef.current.visible = false;
      }
    }

    // 6. Interactive 2.5D follow & zoom camera
    s.camZoom = THREE.MathUtils.lerp(s.camZoom, store.cameraZoom, 1 - Math.exp(-dt * 10));
    s.camYaw = THREE.MathUtils.lerp(s.camYaw, store.cameraYawPeek, 1 - Math.exp(-dt * 10));
    s.camPitch = THREE.MathUtils.lerp(s.camPitch, store.cameraPitchPeek, 1 - Math.exp(-dt * 10));

    const closeT = THREE.MathUtils.clamp((7.4 - s.camZoom) / (7.4 - 2.6), 0, 1);
    const previewJumpLift =
      store.locomotionMode === 'Jump' ? Math.max(0, Math.sin(t * 2.5)) * 0.55 : 0;

    const lookAhead =
      store.locomotionMode === 'Auto' ? s.facing * THREE.MathUtils.lerp(1.25, 0.12, closeT) : 0;
    const goalX = p.x + lookAhead;
    const goalY = p.y + previewJumpLift + THREE.MathUtils.lerp(1.42, 1.02, closeT);

    s.camX = THREE.MathUtils.lerp(s.camX, goalX, 1 - Math.exp(-dt * 8.5));
    s.camY = THREE.MathUtils.lerp(s.camY, goalY, 1 - Math.exp(-dt * 7.2));

    const pitchAngle = THREE.MathUtils.lerp(0.14, 0.05, closeT) + s.camPitch;
    const horizDist = s.camZoom * Math.cos(pitchAngle);
    const vertOffset = s.camZoom * Math.sin(pitchAngle);

    camera.position.set(
      s.camX + horizDist * Math.sin(s.camYaw),
      s.camY + vertOffset,
      horizDist * Math.cos(s.camYaw),
    );
    camera.lookAt(s.camX, s.camY, 0);

    // 7. Dash afterimage echoes
    if (afterimageRef.current) {
      for (let i = 0; i < AFTERIMAGE_COUNT; i++) {
        const e = echoes[i];
        if (e.active) {
          e.age += dt;
          if (e.age > 0.24) e.active = false;
        }
        if (e.active) {
          const alpha = 1 - e.age / 0.24;
          dummy.position.set(e.x, e.y + 0.86, -0.05);
          dummy.rotation.set(0, e.facing * Math.PI * 0.43, 0);
          dummy.scale.set(0.32 * alpha, 0.78 * alpha, 0.22 * alpha);
        } else {
          dummy.position.set(0, -50, 0);
          dummy.scale.set(0.001, 0.001, 0.001);
        }
        dummy.updateMatrix();
        afterimageRef.current.setMatrixAt(i, dummy.matrix);
      }
      afterimageRef.current.instanceMatrix.needsUpdate = true;
    }

    // 8. Landing dust ring
    if (landingDustRef.current) {
      const mat = landingDustRef.current.material as THREE.MeshBasicMaterial;
      if (s.dustTimer > 0) {
        s.dustTimer = Math.max(0, s.dustTimer - dt);
        const dp = 1 - s.dustTimer / 0.24;
        landingDustRef.current.visible = true;
        landingDustRef.current.position.copy(s.dustPos);
        const sc = 0.45 + dp * 0.85;
        landingDustRef.current.scale.set(sc, sc * 0.45, sc);
        mat.opacity = (1 - dp) * 0.45;
      } else {
        landingDustRef.current.visible = false;
      }
    }
  });

  return (
    <>
      <RigidBody
        ref={rigidBodyRef}
        type="kinematicPosition"
        enabledTranslations={[true, true, false]}
        lockRotations
        colliders={false}
        position={[-2.0, 0, 0]}
      >
        <CapsuleCollider args={[0.48, 0.30]} position={[0, 0.86, 0]} />
        {/* Delicate silhouette rim light on character only (zero background wash) */}
        <pointLight
          ref={rimLightRef}
          position={[-0.95, 1.85, -1.05]}
          color="#9fc4ea"
          intensity={2.4}
          distance={4.2}
          decay={2}
        />
        <group ref={bankGroupRef}>
          <group ref={facingGroupRef}>
            <group
              position={[
                assembled.baseCache.centerOffsetX,
                assembled.baseCache.groundOffsetY,
                assembled.baseCache.centerOffsetZ,
              ]}
            >
              <primitive object={assembled.baseScene} />
            </group>
          </group>

          {/* Tapered glowing ink & molten gold 4-directional slash trail crescent */}
          <mesh ref={slashArcRef} visible={false} material={slashShaderMat}>
            <ringGeometry args={[0.40, 0.72, 48, 1, -0.25, Math.PI * 0.95]} />
          </mesh>
        </group>
      </RigidBody>

      {/* Dash ink silhouette trail */}
      <instancedMesh ref={afterimageRef} args={[undefined, undefined, AFTERIMAGE_COUNT]}>
        <capsuleGeometry args={[0.5, 1.0, 4, 8]} />
        <meshBasicMaterial color="#090c12" transparent opacity={0.42} depthWrite={false} />
      </instancedMesh>

      {/* Ground landing slate dust ring */}
      <mesh ref={landingDustRef} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.32, 0.58, 24]} />
        <meshBasicMaterial color="#9aa7b5" transparent opacity={0} side={THREE.DoubleSide} />
      </mesh>
    </>
  );
}
