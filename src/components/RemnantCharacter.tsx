import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { CapsuleCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import {
  animateSeparatedCloakBones,
  applyCharacterPose,
  buildBaseBoneCache,
  enhanceCharacterMaterials,
  enhanceSpearMaterials,
  measureCharacterDiagnostics,
  mountSpearToRightHand,
  type BaseBoneCache,
  type SpearRigMount,
} from '../rig/remnantRig';
import { useGameStore } from '../store/useGameStore';

const DRACO_PATH = './draco/';
const MODEL_PATHS = {
  character: './models/remnant_character.glb',
  spear: './models/remnant_spear.glb',
} as const;

useGLTF.preload(MODEL_PATHS.character, DRACO_PATH);
useGLTF.preload(MODEL_PATHS.spear, DRACO_PATH);

const INK_DRIP_COUNT = 52;

interface InkParticle {
  x: number;
  y: number;
  z: number;
  speed: number;
  phase: number;
  scale: number;
}

export function RemnantCharacter() {
  const charGltf = useGLTF(MODEL_PATHS.character, DRACO_PATH);
  const spearGltf = useGLTF(MODEL_PATHS.spear, DRACO_PATH);

  const setBox3Report = useGameStore((s) => s.setBox3Report);
  const rigidBodyRef = useRef<RapierRigidBody>(null);
  const visualGroupRef = useRef<THREE.Group>(null);
  const slashArcRef = useRef<THREE.Mesh>(null);
  const heavyImpactRef = useRef<THREE.Mesh>(null);
  const inkMeshRef = useRef<THREE.InstancedMesh>(null);

  const timeRef = useRef(0);
  const slashTimerRef = useRef(0);
  const lastSlashIdRef = useRef(-1);

  const assembled = useMemo(() => {
    const baseScene = charGltf.scene;
    const spearScene = spearGltf.scene;

    enhanceCharacterMaterials(baseScene);
    enhanceSpearMaterials(spearScene);

    const baseCache: BaseBoneCache = buildBaseBoneCache(baseScene);
    const diagnostics = measureCharacterDiagnostics(
      baseScene,
      spearScene,
      baseCache.bones.size,
    );
    const spearMount: SpearRigMount = mountSpearToRightHand(
      baseCache,
      spearScene,
      diagnostics.spearScale,
    );

    return {
      baseScene,
      baseCache,
      spearMount,
      diagnostics,
    };
  }, [charGltf.scene, spearGltf.scene]);

  useEffect(() => {
    setBox3Report(assembled.diagnostics);
    const getPos = (name: string) => {
      const obj = assembled.baseCache.bones.get(name);
      if (!obj) return null;
      const v = new THREE.Vector3();
      obj.getWorldPosition(v);
      return [Number(v.x.toFixed(3)), Number(v.y.toFixed(3)), Number(v.z.toFixed(3))];
    };
    const w = window as unknown as Record<string, unknown>;
    w.__LACUNA_DEBUG__ = {
      diagnostics: assembled.diagnostics,
      sample: () => {
        assembled.baseScene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(assembled.baseScene, true);
        const target = new THREE.Vector3();
        assembled.spearMount.leftHandTarget.getWorldPosition(target);
        return {
          worldBoxMin: box.min.toArray().map((n) => Number(n.toFixed(3))),
          worldBoxMax: box.max.toArray().map((n) => Number(n.toFixed(3))),
          foot_l: getPos('foot_l'),
          foot_r: getPos('foot_r'),
          pelvis: getPos('pelvis'),
          head: getPos('head'),
          hand_r: getPos('hand_r'),
          hand_l: getPos('hand_l'),
          spearLeftTarget: [Number(target.x.toFixed(3)), Number(target.y.toFixed(3)), Number(target.z.toFixed(3))],
          cloak_wing_2: getPos('cloak_wing_2'),
          cloak_back_1: getPos('cloak_back_1'),
        };
      },
    };
  }, [assembled, setBox3Report]);

  const inkParticles = useMemo<InkParticle[]>(() => {
    const arr: InkParticle[] = [];
    for (let i = 0; i < INK_DRIP_COUNT; i++) {
      const theta = (i / INK_DRIP_COUNT) * Math.PI * 2 * 3.7;
      const radius = 0.28 + ((i * 37) % 100) / 100 * 0.48;
      arr.push({
        x: Math.cos(theta) * radius,
        y: 0.14 + ((i * 19) % 100) / 100 * 1.72,
        z: Math.sin(theta) * radius * 0.65 - 0.08,
        speed: 0.22 + ((i * 29) % 100) / 100 * 0.34,
        phase: i * 0.73,
        scale: 0.0024 + ((i * 13) % 100) / 100 * 0.0034,
      });
    }
    return arr;
  }, []);

  const slashShaderMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uOpacity: { value: 0 },
          uHeavy: { value: 0 },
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
          uniform float uHeavy;
          varying vec2 vUv;
          void main() {
            float edgeProfile = smoothstep(0.24, 0.86, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
            float taper = smoothstep(0.0, 0.20, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
            vec3 ink = vec3(0.03, 0.03, 0.06);
            vec3 gold = mix(vec3(0.96, 0.80, 0.38), vec3(1.0, 0.92, 0.54), uHeavy);
            float goldMix = smoothstep(0.45, 0.92, vUv.y) * smoothstep(0.15, 0.88, vUv.x);
            vec3 col = mix(ink, gold, goldMix);
            float alpha = edgeProfile * taper * uOpacity;
            if (alpha < 0.025) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    [],
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    timeRef.current += dt;
    const t = timeRef.current;

    const { animState, windIntensity, levitationEnabled, slashDirection, slashTriggerId } =
      useGameStore.getState();

    if (slashTriggerId !== lastSlashIdRef.current) {
      lastSlashIdRef.current = slashTriggerId;
      slashTimerRef.current = 0;
    }

    const isHeavy = animState === 'Heavy 2H';
    const isLightSlash = animState === 'Slash';
    let slashProgress = 0;

    if (isHeavy || isLightSlash) {
      slashTimerRef.current += dt;
      const cycle = isHeavy ? 1.18 : 0.72;
      slashProgress = (slashTimerRef.current % cycle) / cycle;
    } else {
      slashTimerRef.current = 0;
    }

    // Apply procedural character animation + Two-Handed analytical Spear IK
    applyCharacterPose(
      assembled.baseCache,
      assembled.spearMount,
      animState,
      t,
      slashProgress,
      slashDirection,
    );

    // Apply multi-bone fluid wave across separated cloak wing, back mantle & skirt
    animateSeparatedCloakBones(assembled.baseCache, animState, t, windIntensity, slashProgress);

    // Rapier Z-locked vertical levitation float
    const levHover = levitationEnabled
      ? (animState === 'Dash' ? 0.12 : 0.05) + Math.sin(t * 2.4) * 0.026
      : 0.0;

    if (rigidBodyRef.current) {
      rigidBodyRef.current.setTranslation({ x: 0, y: levHover, z: 0 }, true);
      rigidBodyRef.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }

    // Calligraphic Slash & Heavy Two-Handed Cleave Arc VFX (always strictly in front +Z!)
    if (slashArcRef.current) {
      const winStart = isHeavy ? 0.30 : 0.16;
      const winEnd = isHeavy ? 0.74 : 0.68;
      const activeWindow = (isHeavy || isLightSlash) && slashProgress >= winStart && slashProgress <= winEnd;

      if (activeWindow) {
        const localP = (slashProgress - winStart) / (winEnd - winStart);
        slashShaderMat.uniforms.uOpacity.value = Math.sin(localP * Math.PI) * (isHeavy ? 1.0 : 0.92);
        slashShaderMat.uniforms.uHeavy.value = isHeavy ? 1.0 : 0.0;
        slashArcRef.current.visible = true;

        if (isHeavy) {
          // Sweep purely forward (+Z >= +0.34) across chest/spear front arc
          slashArcRef.current.position.set(0.0, 1.06, 0.34);
          slashArcRef.current.rotation.set(Math.PI * 0.44, 0.18, (localP - 0.5) * 0.95);
          const sc = 1.08 + localP * 0.22;
          slashArcRef.current.scale.set(sc, sc, sc);
        } else if (slashDirection === 'Up' || slashDirection === 'Down') {
          const sign = slashDirection === 'Up' ? 1 : -1;
          slashArcRef.current.position.set(-0.08, 1.12, 0.28);
          slashArcRef.current.rotation.set(0.18, 0.08, (sign > 0 ? 0.3 : -2.2) + sign * localP * 1.1);
          const s = 0.86 + localP * 0.18;
          slashArcRef.current.scale.set(s, s, s);
        } else {
          const dirSign = slashDirection === 'Left' ? -1 : 1;
          slashArcRef.current.position.set(0.0, 1.06, 0.28);
          slashArcRef.current.rotation.set(Math.PI * 0.44, 0.14 * dirSign, dirSign * (localP - 0.5) * 0.8);
          const s = 0.88 + localP * 0.18;
          slashArcRef.current.scale.set(s, s, s);
        }
      } else {
        slashArcRef.current.visible = false;
      }
    }

    // Ground ink shockwave ring during Heavy 2H impact (0.44..0.82)
    if (heavyImpactRef.current) {
      const mat = heavyImpactRef.current.material as THREE.MeshBasicMaterial;
      if (isHeavy && slashProgress >= 0.42 && slashProgress <= 0.84) {
        const ip = (slashProgress - 0.42) / 0.42;
        heavyImpactRef.current.visible = true;
        mat.opacity = (1 - ip) * 0.58;
        const r = 0.45 + ip * 1.35;
        heavyImpactRef.current.scale.set(r, r, r);
      } else {
        heavyImpactRef.current.visible = false;
      }
    }

    // Second-Law upward-dripping ink droplets
    if (inkMeshRef.current) {
      inkMeshRef.current.visible = levitationEnabled;
      if (levitationEnabled) {
        const windDrift = (windIntensity - 0.4) * 0.05;
        for (let i = 0; i < INK_DRIP_COUNT; i++) {
          const p = inkParticles[i];
          const rise = ((p.y + t * p.speed) % 1.92) + 0.08;
          const swayX = Math.sin(t * 1.6 + p.phase) * 0.03 + windDrift * rise * 0.25;
          const swayZ = Math.cos(t * 1.4 + p.phase) * 0.03 - Math.abs(windDrift) * rise * 0.35;
          const fade = Math.sin(THREE.MathUtils.clamp((rise - 0.08) / 1.92, 0, 1) * Math.PI);

          dummy.position.set(p.x + swayX, rise + levHover, p.z + swayZ);
          const sc = p.scale * (0.45 + fade * 0.85);
          dummy.scale.set(sc * 0.8, sc * 2.1, sc * 0.8);
          dummy.updateMatrix();
          inkMeshRef.current.setMatrixAt(i, dummy.matrix);
        }
        inkMeshRef.current.instanceMatrix.needsUpdate = true;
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
        position={[0, 0, 0]}
      >
        <CapsuleCollider args={[0.48, 0.30]} position={[0, 0.86, 0]} />
        <group ref={visualGroupRef} name="RemnantRoot">
          <group
            position={[
              assembled.baseCache.centerOffsetX,
              assembled.baseCache.groundOffsetY,
              assembled.baseCache.centerOffsetZ,
            ]}
          >
            <primitive object={assembled.baseScene} />
          </group>

          {/* Tapered calligraphic ink & gold blade slash crescent */}
          <mesh ref={slashArcRef} visible={false} material={slashShaderMat} renderOrder={12}>
            <ringGeometry args={[0.56, 0.72, 56, 1, 0.26, Math.PI * 0.74]} />
          </mesh>

          {/* Heavy 2H impact floor ripple */}
          <mesh
            ref={heavyImpactRef}
            visible={false}
            position={[0.0, 0.02, 0.25]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[0.82, 0.96, 48]} />
            <meshBasicMaterial color="#e5b84b" transparent opacity={0} side={THREE.DoubleSide} />
          </mesh>
        </group>
      </RigidBody>

      {/* Law 2 upward-dripping matte ink droplets */}
      <instancedMesh ref={inkMeshRef} args={[undefined, undefined, INK_DRIP_COUNT]}>
        <sphereGeometry args={[1, 8, 8]} />
        <meshBasicMaterial color="#050608" transparent opacity={0.68} />
      </instancedMesh>
    </>
  );
}
