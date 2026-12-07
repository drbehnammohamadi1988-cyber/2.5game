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
} from '../constants';
import { locomotionInput, hasDirectionalOrActionInput } from '../input/locomotionInput';
import {
  animateScarfAndCloth,
  applyLocomotionPose,
  buildBaseBoneCache,
  enhanceCharacterMaterials,
  type BaseBoneCache,
} from '../rig/remnantRig';
import { useGameStore, type LocomotionAnim } from '../store/useGameStore';
import { CISTERN_PLATFORMS } from './CisternEnvironment';

const MODEL_PATH = './models/remnant_character.glb';
const WALK_SPEED = 2.55;
const AFTERIMAGE_COUNT = 6;

useGLTF.preload(MODEL_PATH);

interface DashEcho {
  active: boolean;
  x: number;
  y: number;
  facing: number;
  age: number;
}

export function LocomotionPlayer() {
  const charGltf = useGLTF(MODEL_PATH);
  const { camera } = useThree();

  const setDiagnostics = useGameStore((s) => s.setDiagnostics);
  const rigidBodyRef = useRef<RapierRigidBody>(null);
  const facingGroupRef = useRef<THREE.Group>(null);
  const rimLightRef = useRef<THREE.PointLight>(null);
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

  // Kinematic player state (locked at Z = 0)
  const physStateRef = useRef<PlayerPhysicsState>(createPlayerPhysicsState(-2.0, 0.0));
  const sim = useRef({
    facing: 1 as 1 | -1,
    yawAngle: Math.PI * 0.44,
    dashTimer: 0,
    dashCooldownTimer: 0,
    dashSpawnTimer: 0,
    landSquash: 0,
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

  const assembled = useMemo(() => {
    const baseScene = charGltf.scene;
    enhanceCharacterMaterials(baseScene);
    const baseCache: BaseBoneCache = buildBaseBoneCache(baseScene);
    return { baseScene, baseCache };
  }, [charGltf.scene]);

  useEffect(() => {
    setDiagnostics({
      baseSize: assembled.baseCache.baseSize,
      jointsCount: assembled.baseCache.bones.size,
    });

    const getPos = (name: string) => {
      const obj = assembled.baseCache.bones.get(name);
      if (!obj) return null;
      const v = new THREE.Vector3();
      obj.getWorldPosition(v);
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
            activeAnim: useGameStore.getState().activeAnim,
            camZoom: Number(s.camZoom.toFixed(2)),
          },
          pelvis: getPos('pelvis'),
          head: getPos('head'),
          foot_l: getPos('foot_l'),
          foot_r: getPos('foot_r'),
          scarf_a2: getPos('scarf_a2'),
          scarf_b3: getPos('scarf_b3'),
          coat_back_1: getPos('coat_back_1'),
          coat_back_2: getPos('coat_back_2'),
        };
      },
    };
  }, [assembled, setDiagnostics]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, MAX_FRAME_DELTA);
    timeRef.current += dt;
    const t = timeRef.current;

    const store = useGameStore.getState();
    const s = sim.current;
    const p = physStateRef.current;

    // Auto-resume live 2.5D control when player presses movement/jump/dash keys
    if (store.locomotionMode !== 'Auto' && hasDirectionalOrActionInput()) {
      store.setLocomotionMode('Auto');
    }

    // 1. Run fixed 120Hz kinematic simulation step in Auto play mode
    if (store.locomotionMode === 'Auto') {
      accumRef.current += dt;
      while (accumRef.current >= FIXED_TIMESTEP) {
        accumRef.current -= FIXED_TIMESTEP;
        const step = FIXED_TIMESTEP;

        const moveDir = (locomotionInput.right ? 1 : 0) - (locomotionInput.left ? 1 : 0);
        if (moveDir !== 0 && s.dashTimer <= 0) {
          s.facing = moveDir > 0 ? 1 : -1;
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

        if (s.dashTimer > 0) {
          s.dashTimer = Math.max(0, s.dashTimer - step);
          p.vx = s.facing * DASH_SPEED;
          p.vy = 0;

          // Spawn ink dash echo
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
          // Horizontal acceleration & walk/run target speed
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

          // Jump execution
          if (physicsWorld.canConsumeJump(p)) {
            physicsWorld.consumeJump(p);
            p.vy = JUMP_VELOCITY;
          }

          // Gravity & fall multiplier
          const gMult = p.vy < 0 ? FALL_GRAVITY_MULTIPLIER : 1.0;
          p.vy = Math.max(MAX_FALL_SPEED, p.vy - BASE_GRAVITY * gMult * step);
        }

        physicsWorld.moveAndCollide(p, p.vx * step, p.vy * step);

        if (p.hitWallLeft || p.hitWallRight) p.vx = 0;
        if (p.hitCeiling && p.vy > 0) p.vy = 0;
        if (p.isGrounded && p.vy <= 0) {
          p.vy = 0;
          if (!p.wasGrounded) {
            s.landSquash = 1.0;
            s.dustTimer = 0.24;
            s.dustPos.set(p.x, p.y + 0.02, 0.12);
          }
        }
      }
    } else {
      // Static-position preview override (cleanly centered where standing, e.g. Walk/Run/Jump/Dash!)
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
    }

    s.landSquash = Math.max(0, s.landSquash - dt * 6.5);

    // Determine exact animation state
    let resolvedAnim: LocomotionAnim;
    if (store.locomotionMode !== 'Auto') {
      resolvedAnim = store.locomotionMode;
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

    // Forward-facing 3/4 turn through +Z so mask & torso always pivot gracefully toward viewer
    const targetYaw = s.facing * Math.PI * 0.43;
    s.yawAngle = THREE.MathUtils.lerp(s.yawAngle, targetYaw, 1 - Math.exp(-dt * 15));
    if (facingGroupRef.current) {
      facingGroupRef.current.rotation.y = s.yawAngle;
    }
    if (rimLightRef.current) {
      rimLightRef.current.position.set(-0.95 * s.facing, 1.85, -1.05);
    }

    // Apply pure locomotion bone animation + fine 14-bone scarf & cloth micro-motion
    applyLocomotionPose(
      assembled.baseCache,
      resolvedAnim,
      t,
      p.vx,
      p.vy,
      s.landSquash,
    );
    animateScarfAndCloth(
      assembled.baseCache,
      resolvedAnim,
      t,
      store.windIntensity,
      p.vx,
      p.vy,
    );

    // Sync Z-locked Rapier RigidBody
    if (rigidBodyRef.current) {
      rigidBodyRef.current.setTranslation({ x: p.x, y: p.y, z: 0 }, true);
      rigidBodyRef.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }

    // Update interactive 2.5D follow & zoom camera (moves smoothly back/forth along zoomed arc!)
    s.camZoom = THREE.MathUtils.lerp(s.camZoom, store.cameraZoom, 1 - Math.exp(-dt * 10));
    s.camYaw = THREE.MathUtils.lerp(s.camYaw, store.cameraYawPeek, 1 - Math.exp(-dt * 10));
    s.camPitch = THREE.MathUtils.lerp(s.camPitch, store.cameraPitchPeek, 1 - Math.exp(-dt * 10));

    const closeT = THREE.MathUtils.clamp((7.4 - s.camZoom) / (7.4 - 2.6), 0, 1);
    const previewJumpLift =
      store.locomotionMode === 'Jump' ? Math.max(0, Math.sin(t * 2.8)) * 0.55 : 0;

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

    // Update Dash Afterimages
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

    // Update soft landing dust ring
    if (landingDustRef.current) {
      const mat = landingDustRef.current.material as THREE.MeshBasicMaterial;
      if (s.dustTimer > 0) {
        s.dustTimer = Math.max(0, s.dustTimer - dt);
        const p = 1 - s.dustTimer / 0.24;
        landingDustRef.current.visible = true;
        landingDustRef.current.position.copy(s.dustPos);
        const sc = 0.45 + p * 0.85;
        landingDustRef.current.scale.set(sc, sc * 0.45, sc);
        mat.opacity = (1 - p) * 0.45;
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
      </RigidBody>

      {/* Subtle Dash dark-ink silhouette trail */}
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
