import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { CapsuleCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import {
  animateCloakBones,
  applyCharacterPose,
  buildBaseBoneCache,
  enhanceBaseMaterials,
  enhanceCloakMaterials,
  enhanceStylusMaterials,
  measureAssetDiagnostics,
  mountCloakToSpine,
  mountStylusToRightHand,
  type BaseBoneCache,
  type CloakBoneCache,
} from '../rig/remnantRig';
import { useGameStore } from '../store/useGameStore';

const MODEL_PATHS = {
  base: './models/remnant_base.glb',
  cloak: './models/remnant_cloak.glb',
  stylus: './models/remnant_stylus.glb',
} as const;

useGLTF.preload(MODEL_PATHS.base);
useGLTF.preload(MODEL_PATHS.cloak);
useGLTF.preload(MODEL_PATHS.stylus);

const INK_DRIP_COUNT = 56;

interface InkParticle {
  x: number;
  y: number;
  z: number;
  speed: number;
  phase: number;
  scale: number;
}

export function RemnantCharacter() {
  const baseGltf = useGLTF(MODEL_PATHS.base);
  const cloakGltf = useGLTF(MODEL_PATHS.cloak);
  const stylusGltf = useGLTF(MODEL_PATHS.stylus);

  const setBox3Report = useGameStore((s) => s.setBox3Report);
  const rigidBodyRef = useRef<RapierRigidBody>(null);
  const visualGroupRef = useRef<THREE.Group>(null);
  const slashArcRef = useRef<THREE.Mesh>(null);
  const inkMeshRef = useRef<THREE.InstancedMesh>(null);

  const timeRef = useRef(0);
  const slashTimerRef = useRef(0);
  const lastSlashIdRef = useRef(-1);

  // Assemble base rig, collar-centered cloak rig, and palm-gripped stylus
  const assembled = useMemo(() => {
    const baseScene = baseGltf.scene;
    const cloakScene = cloakGltf.scene;
    const stylusScene = stylusGltf.scene;

    enhanceBaseMaterials(baseScene);
    enhanceCloakMaterials(cloakScene);
    enhanceStylusMaterials(stylusScene);

    const diagnostics = measureAssetDiagnostics(baseScene, cloakScene, stylusScene);
    const baseCache: BaseBoneCache = buildBaseBoneCache(baseScene);
    const cloakCache: CloakBoneCache = mountCloakToSpine(
      baseCache,
      cloakScene,
      diagnostics.cloakScale,
    );
    const gripMount = mountStylusToRightHand(
      baseCache,
      stylusScene,
      diagnostics.stylusScale,
    );

    return {
      baseScene,
      baseCache,
      cloakCache,
      gripMount,
      diagnostics,
    };
  }, [baseGltf.scene, cloakGltf.scene, stylusGltf.scene]);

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
      baseScale: assembled.baseCache.baseScale,
      basePos: assembled.baseScene.position.toArray(),
      sample: () => {
        assembled.baseScene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(assembled.baseScene, true);
        return {
          worldBoxMin: box.min.toArray().map((n) => Number(n.toFixed(3))),
          worldBoxMax: box.max.toArray().map((n) => Number(n.toFixed(3))),
          foot_l: getPos('foot_l'),
          pelvis: getPos('pelvis'),
          spine_03: getPos('spine_03'),
          head: getPos('head'),
          hand_r: getPos('hand_r'),
          middle_02_r: getPos('middle_02_r'),
          thumb_02_r: getPos('thumb_02_r'),
        };
      },
    };
  }, [assembled, setBox3Report]);

  // Law 2 upward-dripping ink droplets (fine ambient ink motes clear of close-up lenses)
  const inkParticles = useMemo<InkParticle[]>(() => {
    const arr: InkParticle[] = [];
    for (let i = 0; i < INK_DRIP_COUNT; i++) {
      const theta = (i / INK_DRIP_COUNT) * Math.PI * 2 * 3.7;
      const radius = 0.28 + ((i * 37) % 100) / 100 * 0.42;
      arr.push({
        x: Math.cos(theta) * radius,
        y: 0.12 + ((i * 19) % 100) / 100 * 1.75,
        z: Math.sin(theta) * radius * 0.65 - 0.08,
        speed: 0.22 + ((i * 29) % 100) / 100 * 0.34,
        phase: i * 0.73,
        scale: 0.0026 + ((i * 13) % 100) / 100 * 0.0038,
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
            // Razor-thin gothic ink & luminous gold slash edge crescent
            float edgeProfile = smoothstep(0.32, 0.84, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
            float taper = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
            vec3 ink = vec3(0.03, 0.03, 0.05);
            vec3 gold = vec3(0.98, 0.82, 0.40);
            float goldMix = smoothstep(0.62, 0.94, vUv.y) * smoothstep(0.20, 0.85, vUv.x);
            vec3 col = mix(ink, gold, goldMix);
            float alpha = edgeProfile * taper * uOpacity;
            if (alpha < 0.03) discard;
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

    // Advance rhythmic slash timer
    if (slashTriggerId !== lastSlashIdRef.current) {
      lastSlashIdRef.current = slashTriggerId;
      slashTimerRef.current = 0;
    }

    let slashProgress = 0;
    if (animState === 'Slash') {
      slashTimerRef.current += dt;
      const cycle = 0.72;
      slashProgress = (slashTimerRef.current % cycle) / cycle;
    } else {
      slashTimerRef.current = 0;
    }

    // Apply procedural character pose + inward right-hand finger curl
    applyCharacterPose(assembled.baseCache, animState, t, slashProgress, slashDirection);

    // Apply hierarchical collar-stable cloak wind/locomotion animation
    animateCloakBones(assembled.cloakCache, animState, t, windIntensity, slashProgress);

    // Update Rapier 2.5D Z-locked controller hover / weightless float
    const levHover = levitationEnabled
      ? (animState === 'Dash' ? 0.12 : 0.06) + Math.sin(t * 2.4) * 0.028
      : 0.0;

    if (rigidBodyRef.current) {
      rigidBodyRef.current.setTranslation({ x: 0, y: levHover, z: 0 }, true);
      rigidBodyRef.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }

    // Calligraphic slash crescent VFX during active strike window (sweeps strictly in front +Z arc)
    if (slashArcRef.current) {
      const activeWindow =
        animState === 'Slash' && slashProgress >= 0.16 && slashProgress <= 0.68;
      if (activeWindow) {
        const localP = (slashProgress - 0.16) / 0.52;
        slashShaderMat.uniforms.uOpacity.value = Math.sin(localP * Math.PI) * 0.95;
        slashArcRef.current.visible = true;

        if (slashDirection === 'Up' || slashDirection === 'Down') {
          const sign = slashDirection === 'Up' ? 1 : -1;
          slashArcRef.current.position.set(-0.08, 1.12, 0.24);
          slashArcRef.current.rotation.set(0.18, 0.08, (sign > 0 ? 0.3 : -2.2) + sign * localP * 1.1);
        } else {
          // Near-horizontal tilted plane with y = sin(theta) > 0 projecting forward (+Z)
          const dirSign = slashDirection === 'Left' ? -1 : 1;
          slashArcRef.current.position.set(0.0, 1.06, 0.12);
          slashArcRef.current.rotation.set(
            Math.PI * 0.42,
            0.16 * dirSign,
            dirSign * (localP - 0.5) * 0.85,
          );
        }
        const s = 0.86 + localP * 0.18;
        slashArcRef.current.scale.set(s, s, s);
      } else {
        slashArcRef.current.visible = false;
      }
    }

    // Law 2 upward-dripping ink particles
    if (inkMeshRef.current) {
      inkMeshRef.current.visible = levitationEnabled;
      if (levitationEnabled) {
        const windDrift = (windIntensity - 0.4) * 0.04;
        for (let i = 0; i < INK_DRIP_COUNT; i++) {
          const p = inkParticles[i];
          const rise = ((p.y + t * p.speed) % 1.95) + 0.08;
          const swayX = Math.sin(t * 1.6 + p.phase) * 0.03 + windDrift * rise * 0.22;
          const swayZ = Math.cos(t * 1.4 + p.phase) * 0.03 - Math.abs(windDrift) * rise * 0.35;
          const fade = Math.sin(THREE.MathUtils.clamp((rise - 0.08) / 1.95, 0, 1) * Math.PI);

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
          <group position={[0, assembled.baseCache.groundOffsetY, 0]}>
            <primitive object={assembled.baseScene} />
          </group>

          {/* Tapered calligraphic ink & gold blade slash crescent */}
          <mesh ref={slashArcRef} visible={false} material={slashShaderMat}>
            <ringGeometry args={[0.50, 0.62, 48, 1, 0.15, Math.PI * 0.82]} />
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
