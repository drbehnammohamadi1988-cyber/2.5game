import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';

export interface PlatformRect {
  id: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  depth: number;
  isWall?: boolean;
}

export const ARENA_MIN_X = -22;
export const ARENA_MAX_X = 22;

/**
 * Clean 2.5D Cistern traversal platform layout tuned strictly for locomotion testing
 * (runway, tap-jump low ledge, hold-jump upper bridge, stepped dash gap, vaulted gallery).
 */
export const CISTERN_PLATFORMS: PlatformRect[] = [
  { id: 'main-floor', minX: ARENA_MIN_X - 2, minY: -3.2, maxX: ARENA_MAX_X + 2, maxY: 0, depth: 3.4 },
  { id: 'left-wall', minX: ARENA_MIN_X - 3, minY: 0, maxX: ARENA_MIN_X, maxY: 16, depth: 4.5, isWall: true },
  { id: 'right-wall', minX: ARENA_MAX_X, minY: 0, maxX: ARENA_MAX_X + 3, maxY: 16, depth: 4.5, isWall: true },
  { id: 'low-step', minX: -10.5, minY: 0, maxX: -7.2, maxY: 1.45, depth: 2.0 },
  { id: 'mid-bridge', minX: -6.4, minY: 2.45, maxX: -3.2, maxY: 2.95, depth: 2.0 },
  { id: 'dash-launch', minX: 3.6, minY: 0, maxX: 6.2, maxY: 1.85, depth: 2.0 },
  { id: 'dash-landing', minX: 10.2, minY: 1.85, maxX: 15.8, maxY: 2.4, depth: 2.2 },
  { id: 'high-sanctuary', minX: 13.0, minY: 4.0, maxX: 18.6, maxY: 4.5, depth: 2.0 },
];

function applyPlatformSlateUVs(
  geometry: THREE.BoxGeometry,
  width: number,
  height: number,
  depth: number,
): void {
  const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;

  const tileWidth = 6.5;
  const uRepeatX = Math.max(0.5, width / tileWidth);
  const uRepeatZ = Math.max(0.35, depth / tileWidth);

  const frontTopV = 0.575;
  const frontBottomV = Math.max(0.04, frontTopV - Math.min(height, 3.2) * 0.165);

  for (let i = 0; i < uvAttr.count; i++) {
    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);

    const px = posAttr.getX(i);
    const py = posAttr.getY(i);
    const pz = posAttr.getZ(i);

    const ux = (px / width + 0.5) * uRepeatX;
    const uyNorm = py / height + 0.5;
    const uzNorm = pz / depth + 0.5;

    if (ny > 0.5) {
      uvAttr.setXY(i, ux, THREE.MathUtils.lerp(0.79, 0.59, uzNorm));
    } else if (nz > 0.5) {
      uvAttr.setXY(i, ux, THREE.MathUtils.lerp(frontBottomV, frontTopV, uyNorm));
    } else if (nz < -0.5) {
      uvAttr.setXY(i, ux, THREE.MathUtils.lerp(0.05, 0.50, uyNorm));
    } else if (Math.abs(nx) > 0.5) {
      const sideU = uzNorm * uRepeatZ;
      uvAttr.setXY(i, sideU, THREE.MathUtils.lerp(0.05, 0.52, uyNorm));
    } else {
      // Underside mapped across dark carved slate stone instead of single flat texel
      uvAttr.setXY(i, ux * 0.75, THREE.MathUtils.lerp(0.06, 0.36, uzNorm));
    }
  }
  uvAttr.needsUpdate = true;
}

function createMattePlatformGeo(p: PlatformRect): THREE.BoxGeometry {
  const w = p.maxX - p.minX;
  const h = p.maxY - p.minY;
  const geo = new THREE.BoxGeometry(w, h, p.depth);
  if (!p.isWall) {
    applyPlatformSlateUVs(geo, w, h, p.depth);
  }
  return geo;
}

function CisternInkRain() {
  const count = 130;
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const drops = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        x: -22 + ((i * 73) % 440) / 10,
        y: ((i * 29) % 140) / 10,
        z: -5.5 + ((i * 19) % 85) / 10,
        speed: 4.5 + ((i * 17) % 30) / 10,
        len: 0.35 + ((i * 11) % 25) / 50,
      })),
    [],
  );

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dt = Math.min(delta, 0.05);
    for (let i = 0; i < count; i++) {
      const d = drops[i];
      d.y -= d.speed * dt;
      if (d.y < -0.4) d.y = 13.5;
      dummy.position.set(d.x, d.y, d.z);
      dummy.scale.set(0.012, d.len, 0.012);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color="#0b0f16" transparent opacity={0.42} />
    </instancedMesh>
  );
}

export function CisternEnvironment() {
  const [bgVaultsRaw, wallErasureRaw, platformSlateRaw] = useTexture([
    './textures/bg_vaults.png',
    './textures/wall_erasure.png',
    './textures/platform_slate.png',
  ]);

  const { bgMat, midBgMat, platformMat, wallMat, columnMat, platformGeos } = useMemo(() => {
    const configure = (tex: THREE.Texture, rx: number, ry: number, wrapT: THREE.Wrapping) => {
      const t = tex.clone();
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = wrapT;
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
      return t;
    };

    const farTex = configure(bgVaultsRaw, 3.4, 1, THREE.ClampToEdgeWrapping);
    const midTex = configure(bgVaultsRaw, 2.8, 1, THREE.ClampToEdgeWrapping);
    midTex.offset.set(0.24, 0);

    const slateTex = configure(platformSlateRaw, 1, 1, THREE.ClampToEdgeWrapping);
    const wallTex = configure(wallErasureRaw, 1.4, 1.2, THREE.RepeatWrapping);
    const colTex = configure(wallErasureRaw, 0.25, 1.4, THREE.RepeatWrapping);

    // Non-glare matte stone & slate finishes (eliminates harsh specular shine)
    const pMat = new THREE.MeshStandardMaterial({
      map: slateTex,
      bumpMap: slateTex,
      bumpScale: 0.018,
      roughness: 0.89,
      metalness: 0.03,
      envMapIntensity: 0.14,
      fog: true,
    });

    const wMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      bumpMap: wallTex,
      bumpScale: 0.025,
      roughness: 0.94,
      metalness: 0.01,
      envMapIntensity: 0.08,
      fog: true,
    });

    const cMat = new THREE.MeshStandardMaterial({
      map: colTex,
      bumpMap: colTex,
      bumpScale: 0.025,
      roughness: 0.93,
      metalness: 0.02,
      envMapIntensity: 0.08,
      fog: true,
    });

    const bMat = new THREE.MeshBasicMaterial({
      map: farTex,
      color: '#b8cadb',
      fog: true,
    });

    const mbMat = new THREE.MeshBasicMaterial({
      map: midTex,
      color: '#7a90a6',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      fog: true,
    });

    const geos = CISTERN_PLATFORMS.map(createMattePlatformGeo);

    return {
      bgMat: bMat,
      midBgMat: mbMat,
      platformMat: pMat,
      wallMat: wMat,
      columnMat: cMat,
      platformGeos: geos,
    };
  }, [bgVaultsRaw, wallErasureRaw, platformSlateRaw]);

  useEffect(() => {
    return () => {
      bgMat.dispose();
      midBgMat.dispose();
      platformMat.dispose();
      wallMat.dispose();
      columnMat.dispose();
      for (const g of platformGeos) g.dispose();
    };
  }, [bgMat, midBgMat, platformMat, wallMat, columnMat, platformGeos]);

  const wallSegments = [
    { x: -13.5, y: 2.2, w: 5.2, h: 6.2, z: -4.2 },
    { x: -3.2, y: 2.0, w: 4.8, h: 6.0, z: -4.1 },
    { x: 6.8, y: 2.2, w: 5.0, h: 6.2, z: -4.4 },
    { x: 16.5, y: 2.5, w: 5.4, h: 6.6, z: -4.0 },
  ];

  const pillarXs = [-16.5, -8.5, 0.2, 5.8, 11.4, 18.8];
  const lanternPositions: [number, number, number][] = [
    [-11.5, 3.8, -1.6],
    [-3.8, 4.4, -1.6],
    [3.5, 3.9, -1.6],
    [11.8, 4.6, -1.6],
  ];

  return (
    <group>
      {/* Far parallax vaulted gothic cistern arches (bg_vaults.png) */}
      <mesh position={[1.5, 10.2, -16]} material={bgMat}>
        <planeGeometry args={[108, 30]} />
      </mesh>
      <mesh position={[1.0, 8.6, -10.5]} material={midBgMat}>
        <planeGeometry args={[92, 23]} />
      </mesh>

      {/* Midground matte inscribed erasure walls & columns (wall_erasure.png) */}
      {wallSegments.map((seg, i) => (
        <mesh key={`wall-${i}`} position={[seg.x, seg.y, seg.z]} material={wallMat} receiveShadow>
          <boxGeometry args={[seg.w, seg.h, 0.85]} />
        </mesh>
      ))}
      {pillarXs.map((px, i) => (
        <mesh
          key={`pillar-${px}`}
          position={[px, 6.2, i % 2 === 0 ? -4.8 : -3.5]}
          material={columnMat}
        >
          <boxGeometry args={[1.1, 15.5, 1.15]} />
        </mesh>
      ))}

      {/* Forged iron chained amber lanterns (anchored up to ceiling arches) */}
      {lanternPositions.map(([lx, ly, lz], i) => (
        <group key={`lantern-${i}`} position={[lx, ly, lz]}>
          {/* Iron suspension chain */}
          <mesh position={[0, 4.5, 0]}>
            <cylinderGeometry args={[0.016, 0.016, 8.8, 6]} />
            <meshStandardMaterial color="#181e26" roughness={0.85} metalness={0.3} />
          </mesh>
          {/* Lantern iron cap & base */}
          <mesh position={[0, 0.14, 0]}>
            <coneGeometry args={[0.14, 0.14, 6]} />
            <meshStandardMaterial color="#161b22" roughness={0.8} metalness={0.35} />
          </mesh>
          <mesh position={[0, -0.13, 0]}>
            <cylinderGeometry args={[0.09, 0.04, 0.07, 6]} />
            <meshStandardMaterial color="#161b22" roughness={0.8} metalness={0.35} />
          </mesh>
          {/* Warm muffled ember core */}
          <mesh>
            <cylinderGeometry args={[0.085, 0.06, 0.2, 6]} />
            <meshBasicMaterial color="#e0aa4a" />
          </mesh>
          <pointLight color="#ebb25a" intensity={2.3} distance={8.8} decay={2} />
        </group>
      ))}

      {/* Playable 2.5D Cistern platforms (platform_slate.png + matte non-glare finish) */}
      <RigidBody type="fixed" colliders={false}>
        {CISTERN_PLATFORMS.map((p, idx) => {
          const w = p.maxX - p.minX;
          const h = p.maxY - p.minY;
          const cx = (p.minX + p.maxX) * 0.5;
          const cy = (p.minY + p.maxY) * 0.5;
          return (
            <group key={p.id} position={[cx, cy, 0]}>
              <CuboidCollider args={[w * 0.5, h * 0.5, p.depth * 0.5]} />
              <mesh
                geometry={platformGeos[idx]}
                material={p.isWall ? wallMat : platformMat}
                receiveShadow
                castShadow={!p.isWall}
              />
            </group>
          );
        })}
      </RigidBody>

      {/* Atmospheric subterranean backdrop abyss strictly below ground slab (y <= -0.5) */}
      <mesh position={[0, -8.8, 1.55]}>
        <planeGeometry args={[86, 17]} />
        <meshBasicMaterial color="#0b1017" />
      </mesh>
      <mesh position={[0, -5.8, -2.5]}>
        <planeGeometry args={[92, 10]} />
        <meshBasicMaterial color="#0e141d" />
      </mesh>

      <CisternInkRain />
    </group>
  );
}
