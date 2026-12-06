import { Suspense, useEffect, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  Environment,
  Lightformer,
  OrbitControls,
  PerspectiveCamera,
} from '@react-three/drei';
import { CuboidCollider, Physics, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { CAMERA_PRESETS, useGameStore } from '../store/useGameStore';
import { RemnantCharacter } from './RemnantCharacter';

const _goalPos = new THREE.Vector3();
const _goalTarget = new THREE.Vector3();

function CameraRig() {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const isTransitioningRef = useRef(true);
  const lastRequestVersionRef = useRef(0);

  const cameraPreset = useGameStore((s) => s.cameraPreset);
  const cameraRequestVersion = useGameStore((s) => s.cameraRequestVersion);

  useEffect(() => {
    if (cameraRequestVersion !== lastRequestVersionRef.current) {
      lastRequestVersionRef.current = cameraRequestVersion;
      isTransitioningRef.current = true;
    }
  }, [cameraRequestVersion]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    if (isTransitioningRef.current) {
      const cfg = CAMERA_PRESETS[cameraPreset];
      _goalPos.set(...cfg.position);
      _goalTarget.set(...cfg.target);

      const alpha = 1 - Math.exp(-Math.min(delta, 0.05) * 18.0);
      camera.position.lerp(_goalPos, alpha);
      controls.target.lerp(_goalTarget, alpha);

      if (camera instanceof THREE.PerspectiveCamera && Math.abs(camera.fov - cfg.fov) > 0.05) {
        camera.fov = THREE.MathUtils.lerp(camera.fov, cfg.fov, alpha);
        camera.updateProjectionMatrix();
      }

      controls.update();

      if (
        camera.position.distanceTo(_goalPos) < 0.008 &&
        controls.target.distanceTo(_goalTarget) < 0.008
      ) {
        camera.position.copy(_goalPos);
        controls.target.copy(_goalTarget);
        controls.update();
        isTransitioningRef.current = false;
      }
    } else {
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={0.35}
      maxDistance={6.2}
      maxPolarAngle={Math.PI * 0.56}
      onStart={() => {
        isTransitioningRef.current = false;
      }}
    />
  );
}

function GothicPlinth() {
  return (
    <RigidBody type="fixed" colliders={false} position={[0, 0, 0]}>
      <CuboidCollider args={[6, 0.25, 3]} position={[0, -0.25, 0]} />
      <group position={[0, 0, 0]}>
        {/* Main wet slate sanctuary plinth */}
        <mesh position={[0, -0.075, 0]} receiveShadow>
          <cylinderGeometry args={[1.55, 1.72, 0.15, 48]} />
          <meshStandardMaterial color="#121820" roughness={0.62} metalness={0.14} envMapIntensity={0.45} />
        </mesh>
        {/* Inner golden filigree inlay ring */}
        <mesh position={[0, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.92, 0.945, 64]} />
          <meshBasicMaterial color="#e5b84b" transparent opacity={0.42} />
        </mesh>
        <mesh position={[0, 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.38, 1.40, 64]} />
          <meshBasicMaterial color="#4e6e94" transparent opacity={0.32} />
        </mesh>
        {/* Distant matte cistern ground plane fading seamlessly into #1c2733 fog */}
        <mesh position={[0, -0.16, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[28, 28]} />
          <meshStandardMaterial color="#161f2b" roughness={0.96} metalness={0.0} envMapIntensity={0.15} />
        </mesh>
      </group>
    </RigidBody>
  );
}

export function CisternScene() {
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      gl={{
        antialias: true,
        preserveDrawingBuffer: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.22,
      }}
      className="h-full w-full"
    >
      <color attach="background" args={['#1c2733']} />
      <fogExp2 attach="fog" args={['#1c2733', 0.048]} />

      <PerspectiveCamera makeDefault position={[0.68, 1.28, 2.68]} fov={42} near={0.05} far={60} />
      <CameraRig />

      {/* Atmospheric gothic cistern lighting */}
      <ambientLight intensity={0.72} color="#8fa8c8" />
      <hemisphereLight args={['#a9c4e2', '#171d26', 0.85]} />

      {/* Cool moonlight key illuminating porcelain mask & front silhouette */}
      <directionalLight
        position={[2.4, 3.8, 3.2]}
        intensity={2.45}
        color="#e4edf8"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0004}
      />

      {/* Warm golden lantern rim highlighting kintsugi crack, bronze brooch, and cape folds */}
      <directionalLight position={[-2.6, 2.5, -2.4]} intensity={1.9} color="#f3c067" />

      {/* Gentle under/side fill so ink folds & grip finger details stay readable */}
      <pointLight position={[-1.4, 0.9, 1.3]} intensity={1.1} distance={6} color="#9db8d6" />

      {/* Self-contained procedural environment reflection rig (zero external HDR fetch) */}
      <Environment resolution={128} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.2}
          color="#b9d1ee"
          scale={[6, 4, 1]}
          position={[3, 4, 3]}
          target={[0, 1, 0]}
        />
        <Lightformer
          form="rect"
          intensity={2.6}
          color="#f3c368"
          scale={[4, 5, 1]}
          position={[-3, 2, -2]}
          target={[0, 1, 0]}
        />
        <Lightformer
          form="ring"
          intensity={0.9}
          color="#5d7ca1"
          scale={5}
          position={[0, 5, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        />
      </Environment>

      <Physics gravity={[0, -9.81, 0]}>
        <GothicPlinth />
        <Suspense fallback={null}>
          <RemnantCharacter />
        </Suspense>
      </Physics>
    </Canvas>
  );
}
