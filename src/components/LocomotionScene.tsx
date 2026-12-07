import { Suspense, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Lightformer, PerspectiveCamera } from '@react-three/drei';
import { Physics } from '@react-three/rapier';
import * as THREE from 'three';
import { useGameStore } from '../store/useGameStore';
import { CisternEnvironment } from './CisternEnvironment';
import { LocomotionPlayer } from './LocomotionPlayer';

export function LocomotionScene() {
  const dragRef = useRef<{ active: boolean; x: number; y: number; yaw: number; pitch: number }>({
    active: false,
    x: 0,
    y: 0,
    yaw: 0,
    pitch: 0,
  });

  const pinchDistRef = useRef<number | null>(null);

  return (
    <div
      className="h-full w-full"
      onWheel={(e) => {
        const adjust = useGameStore.getState().adjustCameraZoom;
        adjust(Math.sign(e.deltaY) * 0.65);
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' || e.isPrimary) {
          const st = useGameStore.getState();
          dragRef.current = {
            active: true,
            x: e.clientX,
            y: e.clientY,
            yaw: st.cameraYawPeek,
            pitch: st.cameraPitchPeek,
          };
        }
      }}
      onPointerMove={(e) => {
        if (!dragRef.current.active) return;
        const dx = e.clientX - dragRef.current.x;
        const dy = e.clientY - dragRef.current.y;
        useGameStore
          .getState()
          .setCameraPeek(dragRef.current.yaw - dx * 0.0045, dragRef.current.pitch + dy * 0.003);
      }}
      onPointerUp={() => {
        dragRef.current.active = false;
      }}
      onPointerCancel={() => {
        dragRef.current.active = false;
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 2) {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          if (pinchDistRef.current !== null) {
            useGameStore.getState().adjustCameraZoom((pinchDistRef.current - dist) * 0.03);
          }
          pinchDistRef.current = dist;
        }
      }}
      onTouchEnd={() => {
        pinchDistRef.current = null;
      }}
    >
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{
          antialias: true,
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.02,
        }}
        className="h-full w-full"
      >
        <color attach="background" args={['#141c24']} />
        <fogExp2 attach="fog" args={['#141c24', 0.028]} />

        <PerspectiveCamera makeDefault position={[-2.0, 2.38, 7.4]} fov={42} near={0.08} far={90} />

        {/* Balanced soft moonlight & shadow fill without glare hotspots */}
        <hemisphereLight args={['#b2cce6', '#283645', 1.32]} />
        <directionalLight
          position={[-4, 14, 14]}
          intensity={1.05}
          color="#dce9f5"
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-bias={-0.0005}
        />
        <directionalLight position={[6, 4, 12]} intensity={0.48} color="#92aec9" />
        <directionalLight position={[8, 7, -8]} intensity={0.72} color="#b7d2eb" />

        {/* Low-glare procedural studio fill keeping stone surfaces strictly matte */}
        <Environment resolution={64} frames={1}>
          <Lightformer
            form="rect"
            intensity={0.75}
            color="#a9c3dd"
            scale={[8, 4, 1]}
            position={[2, 6, 4]}
            target={[0, 1, 0]}
          />
          <Lightformer
            form="rect"
            intensity={0.55}
            color="#e7be72"
            scale={[5, 4, 1]}
            position={[-4, 3, -3]}
            target={[0, 1, 0]}
          />
        </Environment>

        <Physics gravity={[0, -9.81, 0]}>
          <Suspense fallback={null}>
            <CisternEnvironment />
            <LocomotionPlayer />
          </Suspense>
        </Physics>
      </Canvas>
    </div>
  );
}
